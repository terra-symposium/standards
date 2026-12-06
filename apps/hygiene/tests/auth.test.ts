/**
 * apps/hygiene/tests/auth.test.ts
 * Checks dashboard session cookies and authentication helpers.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { canReadRepo, cookieSecurityAttr, createSession, equalSecret, removeSession, session, sessionCookie } from '../src/lib/server/auth.js';

type EnvironmentValues = Record<string, string | undefined>;

async function withEnvironment<T>(values: EnvironmentValues, run: () => Promise<T>): Promise<T> {
	const previous = new Map(Object.keys(values).map((key) => [key, process.env[key]]));
	for (const [key, value] of Object.entries(values)) {
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
	try {
		return await run();
	} finally {
		for (const [key, value] of previous) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	}
}

function neonResponse(fields: Array<{ name: string; dataTypeID: number }> = [], rows: unknown[][] = []): Response {
	return new Response(JSON.stringify({ fields, rows }), { headers: { 'content-type': 'application/json' } });
}

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

// COOKIE SECURITY BY ORIGIN
// @terra-test-id hygiene.auth.cookie-security-loopback
test('local loopback sign-in cookies work over the HTTP development server', () => {
	assert.equal(cookieSecurityAttr('http://127.0.0.1:8888'), '');
	assert.equal(cookieSecurityAttr('http://[::1]:8888'), '');
	assert.equal(sessionCookie('token', 60, 'http://127.0.0.1:8888').includes('; Secure'), false);
});
// @terra-test-id hygiene.auth.cookie-security-hosted
test('hosted and non-loopback origins always use secure cookies', () => {
	assert.equal(cookieSecurityAttr('https://standards-hygiene.netlify.app'), '; Secure');
	assert.equal(cookieSecurityAttr('http://192.168.1.5:8888'), '; Secure');
	assert.equal(sessionCookie('token', 60, 'https://standards-hygiene.netlify.app').includes('; Secure'), true);
});

// @terra-test-id hygiene.auth.cookie-defaults
test('cookie defaults are secure and malformed configured origins fail clearly', () => {
	assert.equal(cookieSecurityAttr(''), '; Secure');
	assert.throws(() => cookieSecurityAttr('localhost'), TypeError);
	assert.equal(sessionCookie('', 0, 'https://standards-hygiene.netlify.app'), 'terra_hygiene_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0');
});
// @terra-test-id hygiene.auth.equal-secret
test('secret comparison handles empty, unequal-length, and multibyte values', () => {
	assert.equal(equalSecret('', ''), true);
	assert.equal(equalSecret('same', 'same'), true);
	assert.equal(equalSecret('same', 'sam'), false);
	assert.equal(equalSecret('é', 'e'), false);
	assert.equal(equalSecret('é', 'é'), true);
});
// @terra-test-id hygiene.auth.empty-session-cookie
test('session lookup and removal short-circuit when the request has no session cookie', async () => {
	const previousDatabaseUrl = process.env.DATABASE_URL;
	const previousNetlifyDatabaseUrl = process.env.NETLIFY_DATABASE_URL;
	delete process.env.DATABASE_URL;
	delete process.env.NETLIFY_DATABASE_URL;
	try {
		assert.equal(await session(new Request('https://example.test/', { headers: { cookie: 'theme=light; other=value' } })), null);
		await removeSession(new Request('https://example.test/'));
	} finally {
		if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
		else process.env.DATABASE_URL = previousDatabaseUrl;
		if (previousNetlifyDatabaseUrl === undefined) delete process.env.NETLIFY_DATABASE_URL;
		else process.env.NETLIFY_DATABASE_URL = previousNetlifyDatabaseUrl;
	}
});

// @terra-test-id hygiene.auth.create-session
test('session creation stores a hashed random token and encrypted credentials', async () => {
	const originalFetch = globalThis.fetch;
	let request: { query: string; params: unknown[] } | undefined;
	let token = '';
	try {
		await withEnvironment(
			{ DATABASE_URL: 'postgresql://fixture:fixture@127.0.0.1/fixture', NETLIFY_DATABASE_URL: undefined, SESSION_SECRET: 'session-secret-with-at-least-32-characters' },
			async () => {
				globalThis.fetch = async (_input, init) => {
					request = JSON.parse(String(init?.body)) as { query: string; params: unknown[] };
					return neonResponse();
				};
				token = await createSession(42, 'terra-user', 'github-access-token', 'github-refresh-token', 3600);
			},
		);
	} finally {
		globalThis.fetch = originalFetch;
	}
	assert.match(token, /^[A-Za-z0-9_-]{43}$/u);
	assert.ok(request);
	assert.match(request.query, /^INSERT INTO sessions/u);
	assert.equal(request.params[0], createHash('sha256').update(token).digest('hex'));
	assert.equal(request.params[1], '42');
	assert.equal(request.params[2], 'terra-user');
	assert.notEqual(request.params[3], 'github-access-token');
	assert.notEqual(request.params[4], 'github-refresh-token');
	assert.match(String(request.params[5]), /^\d{4}-\d{2}-\d{2}T/u);
});

// @terra-test-id hygiene.auth.encryption-key
test('session creation rejects a missing or undersized encryption secret before database I/O', async () => {
	const originalFetch = globalThis.fetch;
	let requests = 0;
	let error: unknown;
	try {
		await withEnvironment({ DATABASE_URL: 'postgresql://fixture:fixture@127.0.0.1/fixture', NETLIFY_DATABASE_URL: undefined, SESSION_SECRET: 'short' }, async () => {
			globalThis.fetch = async () => {
				requests++;
				return neonResponse();
			};
			try {
				await createSession(42, 'terra-user', 'token');
			} catch (caught) {
				error = caught;
			}
		});
	} finally {
		globalThis.fetch = originalFetch;
	}
	assert.ok(error instanceof Error);
	assert.match(error.message, /SESSION_SECRET must be at least 32 characters/u);
	assert.equal(requests, 0);
});

// @terra-test-id hygiene.auth.session-lookup
test('session lookup parses the named cookie, verifies its hash, and decrypts the stored token', async () => {
	const originalFetch = globalThis.fetch;
	const requests: Array<{ query: string; params: unknown[] }> = [];
	let result: Awaited<ReturnType<typeof session>> = null;
	let rawToken = '';
	try {
		await withEnvironment(
			{ DATABASE_URL: 'postgresql://fixture:fixture@127.0.0.1/fixture', NETLIFY_DATABASE_URL: undefined, SESSION_SECRET: 'session-secret-with-at-least-32-characters' },
			async () => {
				globalThis.fetch = async (_input, init) => {
					const request = JSON.parse(String(init?.body)) as { query: string; params: unknown[] };
					requests.push(request);
					if (requests.length === 1) return neonResponse();
					return neonResponse(
						[
							{ name: 'github_user_id', dataTypeID: 23 },
							{ name: 'github_login', dataTypeID: 25 },
							{ name: 'access_token_ciphertext', dataTypeID: 25 },
							{ name: 'refresh_token_ciphertext', dataTypeID: 25 },
							{ name: 'token_expires_at', dataTypeID: 25 },
						],
						[[42, 'terra-user', String(requests[0]?.params[3]), null, null]],
					);
				};
				rawToken = await createSession(42, 'terra-user', 'github-access-token');
				result = await session(new Request('https://example.test/', { headers: { cookie: `theme=light; terra_hygiene_session=${rawToken}; other=value` } }));
			},
		);
	} finally {
		globalThis.fetch = originalFetch;
	}
	assert.deepEqual(result, { github_user_id: 42, github_login: 'terra-user', access_token: 'github-access-token' });
	assert.equal(requests.length, 2);
	assert.equal(requests[1]?.params[0], createHash('sha256').update(rawToken).digest('hex'));
	assert.match(requests[1]?.query ?? '', /^SELECT github_user_id/u);
});

// @terra-test-id hygiene.auth.session-refresh
test('session refreshes near-expiry OAuth credentials and persists decryptable rotated tokens', async () => {
	const originalFetch = globalThis.fetch;
	const databaseRequests: Array<{ query: string; params: unknown[] }> = [];
	let rawToken = '';
	let accessCiphertext = '';
	let refreshCiphertext = '';
	try {
		await withEnvironment(
			{
				DATABASE_URL: 'postgresql://fixture:fixture@127.0.0.1/fixture',
				NETLIFY_DATABASE_URL: undefined,
				SESSION_SECRET: 'session-secret-with-at-least-32-characters',
				GITHUB_CLIENT_ID: 'client-id',
				GITHUB_CLIENT_SECRET: 'client-secret',
			},
			async () => {
				globalThis.fetch = async (input, init) => {
					if (String(input) === 'https://github.com/login/oauth/access_token') {
						assert.equal(init?.method, 'POST');
					assert.equal(new Headers(init?.headers).get('accept'), 'application/json');
					assert.deepEqual(JSON.parse(String(init?.body)), {
						client_id: 'client-id',
						client_secret: 'client-secret',
						grant_type: 'refresh_token',
						refresh_token: 'github-refresh-token',
					});
					return new Response(JSON.stringify({ access_token: 'rotated-access-token', refresh_token: 'rotated-refresh-token', expires_in: 3600 }), {
						headers: { 'content-type': 'application/json' },
					});
					}
					const request = JSON.parse(String(init?.body)) as { query: string; params: unknown[] };
					databaseRequests.push(request);
					if (request.query.startsWith('INSERT INTO sessions')) {
						accessCiphertext = String(request.params[3]);
						refreshCiphertext = String(request.params[4]);
						return neonResponse();
					}
					if (request.query.startsWith('UPDATE sessions')) {
						accessCiphertext = String(request.params[0]);
						refreshCiphertext = String(request.params[1]);
						return neonResponse();
					}
					return neonResponse(
						[
							{ name: 'github_user_id', dataTypeID: 23 },
							{ name: 'github_login', dataTypeID: 25 },
							{ name: 'access_token_ciphertext', dataTypeID: 25 },
							{ name: 'refresh_token_ciphertext', dataTypeID: 25 },
							{ name: 'token_expires_at', dataTypeID: 25 },
						],
						[[42, 'terra-user', accessCiphertext, refreshCiphertext, new Date(Date.now() - 1000).toISOString()]],
					);
				};
				rawToken = await createSession(42, 'terra-user', 'github-access-token', 'github-refresh-token');
			}
		);
		let refreshed: Awaited<ReturnType<typeof session>> = null;
		await withEnvironment(
			{
				DATABASE_URL: 'postgresql://fixture:fixture@127.0.0.1/fixture',
				NETLIFY_DATABASE_URL: undefined,
				SESSION_SECRET: 'session-secret-with-at-least-32-characters',
				GITHUB_CLIENT_ID: 'client-id',
				GITHUB_CLIENT_SECRET: 'client-secret',
			},
			async () => {
				refreshed = await session(new Request('https://example.test/', { headers: { cookie: `terra_hygiene_session=${rawToken}` } }));
			},
		);
		assert.deepEqual(refreshed, { github_user_id: 42, github_login: 'terra-user', access_token: 'rotated-access-token' });
		assert.notEqual(accessCiphertext, 'github-access-token');
		assert.notEqual(refreshCiphertext, 'github-refresh-token');
		assert.equal(databaseRequests.filter((request) => request.query.startsWith('UPDATE sessions')).length, 1);

		// The database now returns the rotated ciphertext with a future expiry; a second lookup must decrypt it.
		await withEnvironment(
			{
				DATABASE_URL: 'postgresql://fixture:fixture@127.0.0.1/fixture',
				NETLIFY_DATABASE_URL: undefined,
				SESSION_SECRET: 'session-secret-with-at-least-32-characters',
			},
			async () => {
				const priorFetch = globalThis.fetch;
				globalThis.fetch = async (_input, init) => {
					const request = JSON.parse(String(init?.body)) as { query: string; params: unknown[] };
					databaseRequests.push(request);
					return neonResponse(
						[
							{ name: 'github_user_id', dataTypeID: 23 },
							{ name: 'github_login', dataTypeID: 25 },
							{ name: 'access_token_ciphertext', dataTypeID: 25 },
							{ name: 'refresh_token_ciphertext', dataTypeID: 25 },
							{ name: 'token_expires_at', dataTypeID: 25 },
						],
						[[42, 'terra-user', accessCiphertext, refreshCiphertext, new Date(Date.now() + 3600_000).toISOString()]],
					);
				};
				try {
					assert.deepEqual(await session(new Request('https://example.test/', { headers: { cookie: `terra_hygiene_session=${rawToken}` } })), {
						github_user_id: 42,
						github_login: 'terra-user',
						access_token: 'rotated-access-token',
					});
				} finally {
					globalThis.fetch = priorFetch;
				}
			},
		);
	} finally {
		globalThis.fetch = originalFetch;
	}
});

// @terra-test-id hygiene.auth.remove-session
test('session removal deletes only the hash for the named session cookie', async () => {
	const originalFetch = globalThis.fetch;
	let request: { query: string; params: unknown[] } | undefined;
	try {
		await withEnvironment({ DATABASE_URL: 'postgresql://fixture:fixture@127.0.0.1/fixture', NETLIFY_DATABASE_URL: undefined }, async () => {
			globalThis.fetch = async (_input, init) => {
				request = JSON.parse(String(init?.body)) as { query: string; params: unknown[] };
				return neonResponse();
			};
			await removeSession(new Request('https://example.test/', { headers: { cookie: 'theme=light; terra_hygiene_session=raw-session-token' } }));
		});
	} finally {
		globalThis.fetch = originalFetch;
	}
	assert.ok(request);
	assert.match(request.query, /^DELETE FROM sessions WHERE token_hash = \$1/u);
	assert.deepEqual(request.params, [createHash('sha256').update('raw-session-token').digest('hex')]);
});

// @terra-test-id hygiene.auth.can-read-repo
test('repository permission check requests the authenticated user admin permission', async () => {
	const originalFetch = globalThis.fetch;
	let requestUrl = '';
	let requestHeaders: Headers | undefined;
	globalThis.fetch = async (input, init) => {
		requestUrl = String(input);
		requestHeaders = new Headers(init?.headers);
		return new Response(JSON.stringify({ permission: 'admin' }), { headers: { 'content-type': 'application/json' } });
	};
	try {
		assert.equal(await canReadRepo({ github_user_id: 42, github_login: 'terra-user', access_token: 'gho-token' }, { owner: 'Terra Org', name: 'a repo' }), true);
		assert.equal(requestUrl, 'https://api.github.com/repos/Terra%20Org/a%20repo/collaborators/terra-user/permission');
		assert.equal(requestHeaders?.get('authorization'), 'Bearer gho-token');
	} finally {
		globalThis.fetch = originalFetch;
	}
});
