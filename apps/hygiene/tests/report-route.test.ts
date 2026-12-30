/**
 * apps/hygiene/tests/report-route.test.ts
 * Checks report endpoint request limits and sanitized failures without live services.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import test from 'node:test';
import handler, { createHandler } from '../netlify/functions/report.mts';
import { hashReportToken } from '../src/lib/server/report-auth.js';

// TYPES
import type { db } from '../src/lib/server/db.js';

const auth = { authorization: 'Bearer report-token' };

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

// @terra-test-id hygiene.report-route.bearer-auth
test('report endpoint requires bearer auth and accepts only GET or POST', async () => {
	assert.equal((await handler(new Request('https://app.test/api/report'))).status, 401);
	assert.equal((await handler(new Request('https://app.test/api/report', { method: 'PATCH', headers: auth }))).status, 405);
});

test('report endpoint enforces declared and actual body size limits', async () => {
	const declared = await handler(new Request('https://app.test/api/report', { method: 'POST', headers: { ...auth, 'content-length': '5500001' }, body: '{}' }));
	assert.equal(declared.status, 413);
	assert.equal(await declared.text(), 'Report too large');

	assert.equal((await handler(new Request('https://app.test/api/report', { method: 'POST', headers: auth, body: ' '.repeat(5_500_001) }))).status, 413);
});

test('report endpoint rejects malformed reports before database access and sanitizes storage failures', async () => {
	const prevDatabaseUrl = process.env.DATABASE_URL;
	const prevNetlifyDatabaseUrl = process.env.NETLIFY_DATABASE_URL;
	// hygiene-ignore single-use -- Retain the original console error function before suppressing expected fixture errors and restore it in finally.
	const prevErr = console.error;
	delete process.env.DATABASE_URL;
	delete process.env.NETLIFY_DATABASE_URL;
	console.error = () => {};
	try {
		const invalid = await handler(new Request('https://app.test/api/report', { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: '{not-json' }));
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
					hygiene: null,
					history: null,
				}),
			}),
		);
		assert.equal(validShape.status, 500);
		assert.deepEqual(await validShape.json(), { error: 'Report request failed' });
	} finally {
		console.error = prevErr;
		if (prevDatabaseUrl === undefined) delete process.env.DATABASE_URL;
		else process.env.DATABASE_URL = prevDatabaseUrl;
		if (prevNetlifyDatabaseUrl === undefined) delete process.env.NETLIFY_DATABASE_URL;
		else process.env.NETLIFY_DATABASE_URL = prevNetlifyDatabaseUrl;
	}
});

// @terra-test-id hygiene.report-route.status
test('authorized report status returns snapshot state without caching', async () => {
	// hygiene-ignore single-use -- Compute the fixture token digest once and return the same repository record on each synthetic query.
	const repo = { id: 9, owner: 'terra', name: 'docs', report_token_hash: hashReportToken('report-token') };
	const headSha = 'a'.repeat(40);
	const state = database(query => (query.includes('FROM repositories') ? [repo] : [{ history_status: 'complete', history_head: headSha, snapshot_at: new Date().toISOString() }]));
	const res = await createHandler({ db: state.db, ingestBuildReport: async () => {} })(new Request('https://app.test/api/report?repository=terra%2Fdocs&branch=main', { headers: auth }));

	assert.equal(res.status, 200);
	assert.equal(res.headers.get('cache-control'), 'no-store');
	assert.deepEqual(await res.json(), { snapshotRequired: false, baseSha: headSha });
	assert.equal(state.calls.length, 2);
	assert.deepEqual(state.calls[0].values, ['terra/docs']);
	assert.deepEqual(state.calls[1].values, [9, 'main']);
});

// @terra-test-id hygiene.report-route.status-denial
test('report status hides repositories with a mismatched token and rejects disabled branches', async () => {
	const repo = { id: 9, owner: 'terra', name: 'docs', report_token_hash: hashReportToken('report-token') };
	const deniedState = database(() => [repo]);
	assert.equal(
		(
			await createHandler({ db: deniedState.db, ingestBuildReport: async () => {} })(
				new Request('https://app.test/api/report?repository=terra%2Fdocs&branch=main', { headers: { authorization: 'Bearer wrong-token' } }),
			)
		).status,
		404,
	);
	assert.equal(deniedState.calls.length, 1);

	const disabledState = database(query => (query.includes('FROM repositories') ? [repo] : []));
	const disabled = await createHandler({ db: disabledState.db, ingestBuildReport: async () => {} })(
		new Request('https://app.test/api/report?repository=terra%2Fdocs&branch=retired', { headers: auth }),
	);
	assert.equal(disabled.status, 404);
	assert.equal(await disabled.text(), 'Branch is not enabled');
	assert.equal(disabledState.calls.length, 2);
});

// @terra-test-id hygiene.report-route.ingestion-success
test('authenticated report ingestion stores the parsed report and returns no content', async () => {
	// hygiene-ignore single-use -- Compute the fixture token digest once and return the same repository record on each synthetic query.
	const repo = { id: 9, owner: 'terra', name: 'docs', report_token_hash: hashReportToken('report-token') };
	const state = database(() => [repo]);
	const ingested: { repositoryId: number; report: unknown }[] = [];
	const route = createHandler({
		db: state.db,
		ingestBuildReport: async (repoId, report) => {
			ingested.push({ repositoryId: repoId, report });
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
		hygiene: null,
		history: null,
	};

	const res = await route(new Request('https://app.test/api/report', { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(report) }));

	assert.equal(res.status, 204);
	assert.equal(await res.text(), '');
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
	// hygiene-ignore single-use -- Compute the fixture token digest once and return the same repository record on each synthetic query.
	const repo = { id: 9, owner: 'terra', name: 'docs', report_token_hash: hashReportToken('report-token') };
	const state = database(() => [repo]);
	const res = await createHandler({
		db: state.db,
		ingestBuildReport: async () => {
			throw new Error('branch is not enabled');
		},
	})(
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
				hygiene: null,
				history: null,
			}),
		}),
	);

	assert.equal(res.status, 404);
	assert.equal(await res.text(), 'Branch is not enabled');
	assert.equal(state.calls.length, 1);
});

// @terra-test-id hygiene.report-route.ingestion-failure
test('report ingestion hides unexpected persistence errors', async () => {
	// hygiene-ignore single-use -- Compute the fixture token digest once and return the same repository record on each synthetic query.
	const repo = { id: 9, owner: 'terra', name: 'docs', report_token_hash: hashReportToken('report-token') };
	const state = database(() => [repo]);
	const res = await createHandler({
		db: state.db,
		ingestBuildReport: async () => {
			throw new Error('database password leaked');
		},
	})(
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
				hygiene: null,
				history: null,
			}),
		}),
	);

	assert.equal(res.status, 500);
	assert.deepEqual(await res.json(), { error: 'Could not process report' });
	assert.equal(state.calls.length, 1);
});
