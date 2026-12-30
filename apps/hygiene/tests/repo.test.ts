/**
 * apps/hygiene/tests/repo.test.ts
 * Exercises branch tracking and repository history responses without Neon or GitHub.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import test from 'node:test';
import { createHandler } from '../netlify/functions/repo.mts';
import { score } from '../src/lib/server/metrics.js';

// TYPES
import type { db } from '../src/lib/server/db.js';

const user = { github_user_id: 7, github_login: 'kai', access_token: 'access' };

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

const repo = { id: 3, owner: 'terra', name: 'docs', private: false, installation_id: 10 };

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

// @terra-test-id hygiene.repo.authorization
test('repository route rejects anonymous, invalid, inaccessible, and untracked requests', async () => {
	const base = { db: database(query => (query.includes('SELECT id') ? [repo] : [])).db, canReadRepo: async () => true, score };
	assert.equal((await createHandler({ ...base, session: async () => null })(new Request('https://app.test/api/repo?id=3'))).status, 401);
	assert.equal((await createHandler({ ...base, session: async () => user })(new Request('https://app.test/api/repo?id=0'))).status, 400);
	assert.equal((await createHandler({ ...base, session: async () => user, canReadRepo: async () => false })(new Request('https://app.test/api/repo?id=3'))).status, 404);
	assert.equal((await createHandler({ ...base, session: async () => user })(new Request('https://app.test/api/repo?id=3'))).status, 404);
});

// @terra-test-id hygiene.repo.branch-tracking
test('repository route updates only safe branch names with an origin-bound POST', async () => {
	const prevOrigin = process.env.APP_ORIGIN;
	process.env.APP_ORIGIN = 'https://app.test';
	try {
		const state = database(query => (query.includes('SELECT id') ? [repo] : []));
		// hygiene-ignore single-use -- Reuse this exact handler and database state across all four origin/validation/write requests in the same route test.
		const handler = createHandler({ session: async () => user, db: state.db, canReadRepo: async () => true, score });
		const post = (body: unknown, origin = 'https://app.test') =>
			handler(new Request('https://app.test/api/repo?id=3', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body) }));
		assert.equal((await post({ branch: 'main', enabled: true }, 'https://evil.test')).status, 403);
		assert.equal((await post({ branch: '../secret', enabled: true })).status, 400);
		assert.equal((await post({ branch: 'main', enabled: 'yes' })).status, 400);
		assert.deepEqual(await (await post({ branch: 'release/2026', enabled: false })).json(), { ok: true });
		const write = state.calls.at(-1)!;
		assert.match(write.query, /INSERT INTO branches/u);
		assert.deepEqual(write.values, [3, 'release/2026', false]);
	} finally {
		if (prevOrigin === undefined) delete process.env.APP_ORIGIN;
		else process.env.APP_ORIGIN = prevOrigin;
	}
});

// @terra-test-id hygiene.repo.history-pagination
test('repository route returns selected branch history and clamps commit pagination', async () => {
	const state = database(query => {
		if (query.includes('SELECT id')) return [repo];
		if (query.includes('SELECT name, enabled')) return [{ name: 'main', enabled: true, history_status: 'complete', history_count: 50 }];
		if (query.includes('SELECT run_id'))
			return [{ run_id: 11, run_attempt: 1, tests_passed: 9, tests_failed: 1, tests_skipped: 0, checks_total: 2, checks_enabled: 2, checks_clean: 2, quality_findings: 0 }];
		if (query.includes('SELECT count(*)')) return [{ total: 50 }];
		if (query.includes('SELECT position, sha')) return [{ position: 26, sha: 'sha-26' }];
		if (query.includes('SELECT position, committed_at')) return [{ position: 1, committed_at: '2026-01-01', source_lines: 4 }];
		return [];
	});
	const res = await createHandler({ session: async () => user, db: state.db, canReadRepo: async () => true, score })(new Request('https://app.test/api/repo?id=3&branch=main&commitPage=99'));
	assert.equal(res.status, 200);
	assert.equal(res.headers.get('cache-control'), 'private, no-store');
	const result = (await res.json()) as {
		repository: unknown;
		commitPage: number;
		commitPageSize: number;
		commitTotal: number;
		commits: unknown[];
		latestCommit: unknown;
		runs: { metrics: unknown }[];
	};
	assert.deepEqual(result.repository, { id: 3, owner: 'terra', name: 'docs', private: false });
	assert.equal(result.commitPage, 2);
	assert.equal(result.commitPageSize, 25);
	assert.equal(result.commitTotal, 50);
	assert.equal(result.commits.length, 1);
	assert.deepEqual(result.latestCommit, { position: 26, sha: 'sha-26' });
	assert.deepEqual(result.runs[0].metrics, { tests: { passed: 9, failed: 1, skipped: 0 }, quality: { total: 2, enabled: 2, clean: 2, findings: 0 }, testRate: 0.9, qualityRate: 1, score: 95 });
	assert.ok(state.calls.some(c => c.query.includes('OFFSET')));
});
