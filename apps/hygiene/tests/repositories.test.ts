/**
 * apps/hygiene/tests/repositories.test.ts
 * Exercises repository-list and report-token HTTP contracts with isolated adapters.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import test from 'node:test';
import { createHandler as createReposHandler } from '../netlify/functions/repos.mts';
import { createHandler as createTokenHandler } from '../netlify/functions/report-token.mts';

// TYPES
import type { db } from '../src/lib/server/db.js';

const user = { github_user_id: 7, github_login: 'kai', access_token: 'access' };

/**
 * Installs the synthetic application origin for a test and restores its prior value.
 *
 * @param run Scenario requiring the temporary origin.
 */
async function withOrigin(run: () => Promise<void>) {
	const prev = process.env.APP_ORIGIN;
	process.env.APP_ORIGIN = 'https://app.test';
	try {
		await run();
	} finally {
		if (prev === undefined) delete process.env.APP_ORIGIN;
		else process.env.APP_ORIGIN = prev;
	}
}

/**
 * Records synthetic SQL calls and returns controlled test rows.
 *
 * @param respond Callback supplying rows for each query and parameter list.
 *
 * @returns Recorded calls and injectable database factory.
 */
function database(respond: (query: string, vals: unknown[]) => unknown[]) {
	const calls: { query: string; values: unknown[] }[] = [];
	// hygiene-ignore single-use -- The injected database factory must return the same SQL adapter across repeated calls, preserving its recorder and connection identity.
	const sql = (strings: TemplateStringsArray, ...vals: unknown[]) => {
		const query = strings.join('?');
		calls.push({ query, values: vals });
		return Promise.resolve(respond(query, vals));
	};
	return { db: (() => sql) as unknown as typeof db, calls };
}

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

// @terra-test-id hygiene.repos.filter-and-project
test('repository list requires a session and returns only readable active repositories', async () => {
	const empty = database(() => []);
	assert.equal((await createReposHandler({ session: async () => null, db: empty.db, canReadRepo: async () => true })(new Request('https://app.test/api/repos'))).status, 401);
	assert.equal(empty.calls.length, 0);

	// hygiene-ignore single-use -- Keep one synthetic repository result inventory shared by all database reads so the callback cannot allocate fresh rows per query.
	const rows = [
		{ id: 1, owner: 'terra', name: 'docs', private: false, installation_id: 10 },
		{ id: 2, owner: 'terra', name: 'internal', private: true, installation_id: 10 },
	];
	const state = database(() => rows);
	const checked: { userId: number; owner: string; name: string; installationId: number }[] = [];
	const res = await createReposHandler({
		session: async () => user,
		db: state.db,
		canReadRepo: async (checkedUser, repo) => {
			checked.push({ userId: checkedUser.github_user_id, owner: repo.owner, name: repo.name, installationId: repo.installation_id });
			return repo.name === 'docs';
		},
	})(new Request('https://app.test/api/repos'));
	assert.equal(res.status, 200);
	assert.equal(res.headers.get('cache-control'), 'private, no-store');
	assert.deepEqual(await res.json(), { user: 'kai', repositories: [{ id: 1, owner: 'terra', name: 'docs', private: false }] });
	assert.deepEqual(checked, [
		{ userId: 7, owner: 'terra', name: 'docs', installationId: 10 },
		{ userId: 7, owner: 'terra', name: 'internal', installationId: 10 },
	]);
	assert.match(state.calls[0].query, /WHERE active ORDER BY owner, name/u);
});

// @terra-test-id hygiene.report-token.generated-token
test('report token route generates a URL-safe token when no issuer is injected', async () => {
	const prevOrigin = process.env.APP_ORIGIN;
	process.env.APP_ORIGIN = 'https://app.test';
	try {
		const state = database(query => (query.includes('SELECT id') ? [{ id: 3, owner: 'terra', name: 'docs', installation_id: 10 }] : []));
		const res = await createTokenHandler({ session: async () => user, db: state.db, canReadRepo: async () => true })(
			new Request('https://app.test/api/report-token', { method: 'POST', headers: { origin: 'https://app.test', 'content-type': 'application/json' }, body: JSON.stringify({ id: 3 }) }),
		);
		assert.equal(res.status, 200);
		const body = (await res.json()) as { token: string };
		assert.match(body.token, /^[A-Za-z0-9_-]{43}$/u);
		assert.equal(state.calls.length, 2);
		assert.notEqual(state.calls[1].values[0], body.token);
	} finally {
		if (prevOrigin === undefined) delete process.env.APP_ORIGIN;
		else process.env.APP_ORIGIN = prevOrigin;
	}
});

// @terra-test-id hygiene.report-token.factory-method-guard
test('report token handler factory returns a handler that rejects unsupported methods', async () => {
	const handler = createTokenHandler({
		session: async () => user,
		db: () => {
			throw new Error('unsupported methods must not open the database');
		},
		canReadRepo: async () => true,
		issueToken: () => 'fixed-token',
	});
	assert.equal(typeof handler, 'function');
	assert.equal((await handler(new Request('https://app.test/api/report-token'))).status, 405);
});

test('report token route checks method, origin, session, repository ID, and repository access', async () => {
	await withOrigin(async () => {
		const state = database(() => [{ id: 3, owner: 'terra', name: 'docs', installation_id: 10 }]);
		const opts = { session: async () => user, db: state.db, canReadRepo: async () => false, issueToken: () => 'fixed-token' };
		const handler = createTokenHandler(opts);
		const req = (body: unknown, headers: Record<string, string> = {}) =>
			new Request('https://app.test/api/report-token', { method: 'POST', headers: { origin: 'https://app.test', 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

		assert.equal((await handler(new Request('https://app.test/api/report-token'))).status, 405);
		assert.equal((await handler(req({ id: 3 }, { origin: 'https://evil.test' }))).status, 403);
		assert.equal((await createTokenHandler({ ...opts, session: async () => null })(req({ id: 3 }))).status, 401);
		assert.equal((await handler(req({ id: 0 }))).status, 400);
		assert.equal((await handler(req({ id: 3 }))).status, 404);
		assert.equal(state.calls.length, 1);
	});
});

test('report token route returns a non-cacheable token and stores only its hash', async () => {
	await withOrigin(async () => {
		const state = database(query => (query.includes('SELECT id') ? [{ id: 3, owner: 'terra', name: 'docs', installation_id: 10 }] : []));
		const res = await createTokenHandler({ session: async () => user, db: state.db, canReadRepo: async () => true, issueToken: () => 'fixed-token' })(
			new Request('https://app.test/api/report-token', { method: 'POST', headers: { origin: 'https://app.test', 'content-type': 'application/json' }, body: JSON.stringify({ id: 3 }) }),
		);
		assert.equal(res.status, 200);
		assert.equal(res.headers.get('cache-control'), 'no-store');
		assert.deepEqual(await res.json(), { token: 'fixed-token' });
		assert.equal(state.calls.length, 2);
		assert.match(state.calls[1].query, /UPDATE repositories SET report_token_hash/u);
		assert.notEqual(state.calls[1].values[0], 'fixed-token');
		assert.equal(state.calls[1].values[1], 3);
	});
});
