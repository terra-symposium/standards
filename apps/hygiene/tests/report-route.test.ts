/**
 * apps/hygiene/tests/report-route.test.ts
 * Checks report endpoint request limits and sanitized failures without live services.
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import handler, { createHandler } from '../netlify/functions/report.mts';
import { hashReportToken } from '../src/lib/server/report-auth.js';
import type { db } from '../src/lib/server/db.js';

const auth = { authorization: 'Bearer report-token' };

function database(respond: (query: string, values: unknown[]) => unknown[]) {
	const calls: { query: string; values: unknown[] }[] = [];
	const sql = (strings: TemplateStringsArray, ...values: unknown[]) => {
		const query = strings.join('?');
		calls.push({ query, values });
		return Promise.resolve(respond(query, values));
	};
	return { db: (() => sql) as unknown as typeof db, calls };
}

// @terra-test-id hygiene.report-route.bearer-auth
test('report endpoint requires bearer auth and accepts only GET or POST', async () => {
	assert.equal((await handler(new Request('https://app.test/api/report'))).status, 401);
	assert.equal(
		(
			await handler(
				new Request('https://app.test/api/report', {
					method: 'PATCH',
					headers: auth,
				}),
			)
		).status,
		405,
	);
});

test('report endpoint enforces declared and actual body size limits', async () => {
	const declared = await handler(
		new Request('https://app.test/api/report', {
			method: 'POST',
			headers: { ...auth, 'content-length': '5500001' },
			body: '{}',
		}),
	);
	assert.equal(declared.status, 413);
	assert.equal(await declared.text(), 'Report too large');

	const body = ' '.repeat(5_500_001);
	const actual = await handler(
		new Request('https://app.test/api/report', {
			method: 'POST',
			headers: auth,
			body,
		}),
	);
	assert.equal(actual.status, 413);
});

test('report endpoint rejects malformed reports before database access and sanitizes storage failures', async () => {
	const previousDatabaseUrl = process.env.DATABASE_URL;
	const previousNetlifyDatabaseUrl = process.env.NETLIFY_DATABASE_URL;
	const previousError = console.error;
	delete process.env.DATABASE_URL;
	delete process.env.NETLIFY_DATABASE_URL;
	console.error = () => {};
	try {
		const invalid = await handler(
			new Request('https://app.test/api/report', {
				method: 'POST',
				headers: { ...auth, 'content-type': 'application/json' },
				body: '{not-json',
			}),
		);
		assert.equal(invalid.status, 400);
		assert.match((await invalid.json()).error, /JSON/u);

		const validShape = await handler(
			new Request('https://app.test/api/report', {
				method: 'POST',
				headers: { ...auth, 'content-type': 'application/json' },
				body: JSON.stringify({
					schemaVersion: 1,
					repository: 'terra/docs',
					branch: 'main',
					headSha: 'a'.repeat(40),
					completedAt: '2026-01-01T00:00:00.000Z',
					conclusion: 'success',
					junitXml: null,
					quality: null,
					history: null,
				}),
			}),
		);
		assert.equal(validShape.status, 500);
		assert.deepEqual(await validShape.json(), {
			error: 'Report request failed',
		});
	} finally {
		console.error = previousError;
		if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
		else process.env.DATABASE_URL = previousDatabaseUrl;
		if (previousNetlifyDatabaseUrl === undefined) delete process.env.NETLIFY_DATABASE_URL;
		else process.env.NETLIFY_DATABASE_URL = previousNetlifyDatabaseUrl;
	}
});

// @terra-test-id hygiene.report-route.status
test('authorized report status returns snapshot state without caching', async () => {
	const repo = {
		id: 9,
		owner: 'terra',
		name: 'docs',
		report_token_hash: hashReportToken('report-token'),
	};
	const headSha = 'a'.repeat(40);
	const state = database(query =>
		query.includes('FROM repositories')
			? [repo]
			: [
					{
						history_status: 'complete',
						history_head: headSha,
						snapshot_at: new Date().toISOString(),
					},
				],
	);
	const route = createHandler({ db: state.db, ingestBuildReport: async () => {} });
	const response = await route(new Request('https://app.test/api/report?repository=terra%2Fdocs&branch=main', { headers: auth }));

	assert.equal(response.status, 200);
	assert.equal(response.headers.get('cache-control'), 'no-store');
	assert.deepEqual(await response.json(), {
		snapshotRequired: false,
		baseSha: headSha,
	});
	assert.equal(state.calls.length, 2);
	assert.deepEqual(state.calls[0].values, ['terra/docs']);
	assert.deepEqual(state.calls[1].values, [9, 'main']);
});

// @terra-test-id hygiene.report-route.status-denial
test('report status hides repositories with a mismatched token and rejects disabled branches', async () => {
	const repo = {
		id: 9,
		owner: 'terra',
		name: 'docs',
		report_token_hash: hashReportToken('report-token'),
	};
	const deniedState = database(() => [repo]);
	const deniedRoute = createHandler({
		db: deniedState.db,
		ingestBuildReport: async () => {},
	});
	const denied = await deniedRoute(new Request('https://app.test/api/report?repository=terra%2Fdocs&branch=main', { headers: { authorization: 'Bearer wrong-token' } }));
	assert.equal(denied.status, 404);
	assert.equal(deniedState.calls.length, 1);

	const disabledState = database(query => (query.includes('FROM repositories') ? [repo] : []));
	const disabledRoute = createHandler({
		db: disabledState.db,
		ingestBuildReport: async () => {},
	});
	const disabled = await disabledRoute(new Request('https://app.test/api/report?repository=terra%2Fdocs&branch=retired', { headers: auth }));
	assert.equal(disabled.status, 404);
	assert.equal(await disabled.text(), 'Branch is not enabled');
	assert.equal(disabledState.calls.length, 2);
});

// @terra-test-id hygiene.report-route.ingestion-success
test('authenticated report ingestion stores the parsed report and returns no content', async () => {
	const repo = {
		id: 9,
		owner: 'terra',
		name: 'docs',
		report_token_hash: hashReportToken('report-token'),
	};
	const state = database(() => [repo]);
	const ingested: { repositoryId: number; report: unknown }[] = [];
	const route = createHandler({
		db: state.db,
		ingestBuildReport: async (repositoryId, report) => {
			ingested.push({ repositoryId, report });
		},
	});
	const report = {
		schemaVersion: 1,
		repository: 'terra/docs',
		branch: 'main',
		headSha: 'a'.repeat(40),
		completedAt: '2026-01-01T00:00:00.000Z',
		conclusion: 'success',
		junitXml: null,
		quality: null,
		history: null,
	};

	const response = await route(
		new Request('https://app.test/api/report', {
			method: 'POST',
			headers: { ...auth, 'content-type': 'application/json' },
			body: JSON.stringify(report),
		}),
	);

	assert.equal(response.status, 204);
	assert.equal(await response.text(), '');
	assert.equal(ingested.length, 1);
	assert.equal(ingested[0].repositoryId, 9);
	const stored = ingested[0].report as Record<string, unknown>;
	assert.equal(stored.repository, 'terra/docs');
	assert.equal(stored.headSha, report.headSha);
	assert.equal(stored.tests, null);
	assert.equal('junitXml' in stored, false);
	assert.equal(state.calls.length, 1);
	assert.deepEqual(state.calls[0].values, ['terra/docs']);
});

// @terra-test-id hygiene.report-route.ingestion-disabled
test('report ingestion maps a disabled-branch error to not found', async () => {
	const repo = {
		id: 9,
		owner: 'terra',
		name: 'docs',
		report_token_hash: hashReportToken('report-token'),
	};
	const state = database(() => [repo]);
	const route = createHandler({
		db: state.db,
		ingestBuildReport: async () => {
			throw new Error('branch is not enabled');
		},
	});
	const response = await route(
		new Request('https://app.test/api/report', {
			method: 'POST',
			headers: { ...auth, 'content-type': 'application/json' },
			body: JSON.stringify({
				schemaVersion: 1,
				repository: 'terra/docs',
				branch: 'retired',
				headSha: 'a'.repeat(40),
				completedAt: '2026-01-01T00:00:00.000Z',
				conclusion: 'success',
				junitXml: null,
				quality: null,
				history: null,
			}),
		}),
	);

	assert.equal(response.status, 404);
	assert.equal(await response.text(), 'Branch is not enabled');
	assert.equal(state.calls.length, 1);
});

// @terra-test-id hygiene.report-route.ingestion-failure
test('report ingestion hides unexpected persistence errors', async () => {
	const repo = {
		id: 9,
		owner: 'terra',
		name: 'docs',
		report_token_hash: hashReportToken('report-token'),
	};
	const state = database(() => [repo]);
	const route = createHandler({
		db: state.db,
		ingestBuildReport: async () => {
			throw new Error('database password leaked');
		},
	});
	const response = await route(
		new Request('https://app.test/api/report', {
			method: 'POST',
			headers: { ...auth, 'content-type': 'application/json' },
			body: JSON.stringify({
				schemaVersion: 1,
				repository: 'terra/docs',
				branch: 'main',
				headSha: 'a'.repeat(40),
				completedAt: '2026-01-01T00:00:00.000Z',
				conclusion: 'success',
				junitXml: null,
				quality: null,
				history: null,
			}),
		}),
	);

	assert.equal(response.status, 500);
	assert.deepEqual(await response.json(), {
		error: 'Could not process report',
	});
	assert.equal(state.calls.length, 1);
});
