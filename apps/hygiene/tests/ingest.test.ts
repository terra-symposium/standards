/**
 * apps/hygiene/tests/ingest.test.ts
 * Verify validated report ingestion and SQL intent without a database connection.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import test from 'node:test';
import { buildRunId, ingestBuildReport, ingestHistReport } from '../src/lib/server/ingest.js';

// TYPES
import type { db } from '../src/lib/server/db.js';
import type { BuildReport, HistReport } from '../src/lib/server/history.js';

/*//////////////////////////////////////////////////
TYPES
//////////////////////////////////////////////////*/

/**
 * One observed SQL statement and its parameter values.
 */
type Query = { statement: string; values: unknown[] };

/**
 * Records SQL intent and returns synthetic rows for each statement.
 *
 * @param respond Fixture response selector.
 *
 * @returns The observed calls, injected database factory, and connection count.
 */
function recordingDatabase(respond: (query: Query) => unknown[] = () => []) {
	const calls: Query[] = [];
	let connections = 0;
	// hygiene-ignore single-use -- The injected database factory must return the same SQL adapter across repeated calls, preserving its recorder and connection identity.
	const sql = ((strings: TemplateStringsArray, ...vals: unknown[]) => {
		const query = { statement: strings.join(' ').replace(/\s+/gu, ' ').trim(), values: vals };
		calls.push(query);
		return Promise.resolve(respond(query));
	}) as unknown as ReturnType<typeof db>;
	return {
		calls,
		database: (() => {
			connections++;
			return sql;
		}) as typeof db,
		connectionCount: () => connections,
	};
}

const build: BuildReport = {
	schemaVersion: 1,
	repository: 'Owner/Repo',
	branch: 'main',
	headSha: 'a'.repeat(40),
	completedAt: '2026-12-01T12:00:00.000Z',
	conclusion: 'success',
	tests: { passed: 4, failed: 1, skipped: 2 },
	quality: { total: 3, enabled: 3, clean: 2, findings: 1 },
	history: null,
};

/**
 * Returns a synthetic active repository and enabled branch.
 *
 * @param query SQL statement recorded by the fixture.
 *
 * @returns Matching database rows.
 */
function repoBranch(query: Query): unknown[] {
	if (query.statement.startsWith('SELECT owner, name FROM repositories')) return [{ owner: 'owner', name: 'repo' }];
	if (query.statement.startsWith('SELECT name FROM branches')) return [{ name: 'main' }];
	return [];
}

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

// @terra-test-id hygiene.ingest.build-report
test('build ingestion authorizes repository and branch before writing normalized run values', async () => {
	const sql = recordingDatabase(repoBranch);
	await ingestBuildReport(9, build, 'local', 'development', sql.database);
	assert.equal(sql.connectionCount(), 1);
	assert.equal(sql.calls.length, 3);
	assert.deepEqual(sql.calls[0].values, [9]);
	assert.deepEqual(sql.calls[1].values, [9, 'main']);
	assert.match(sql.calls[2].statement, /^INSERT INTO runs/u);
	assert.match(sql.calls[2].statement, /ON CONFLICT \(repository_id, run_id, run_attempt\) DO UPDATE/u);
	assert.deepEqual(sql.calls[2].values, [9, 'main', buildRunId(build), build.headSha, build.completedAt, 'success', 4, 1, 2, 3, 3, 2, 1, 'local', 'development']);
});

// @terra-test-id hygiene.ingest.build-report-guards
test('build ingestion rejects inactive or mismatched repositories and disabled branches before mutation', async () => {
	const inactive = recordingDatabase();
	await assert.rejects(ingestBuildReport(9, build, 'local', null, inactive.database), /does not match an active repository/u);
	assert.equal(inactive.calls.length, 1);

	const mismatch = recordingDatabase(query => {
		if (query.statement.startsWith('SELECT owner, name FROM repositories')) return [{ owner: 'other', name: 'repo' }];
		return [];
	});
	await assert.rejects(ingestBuildReport(9, build, 'local', null, mismatch.database), /does not match an active repository/u);
	assert.equal(mismatch.calls.length, 1);

	const disabled = recordingDatabase(query => (query.statement.startsWith('SELECT owner, name FROM repositories') ? [{ owner: 'owner', name: 'repo' }] : []));
	await assert.rejects(ingestBuildReport(9, build, 'local', null, disabled.database), /branch is not enabled/u);
	assert.equal(disabled.calls.length, 2);
	assert.ok(disabled.calls.every(q => !q.statement.startsWith('INSERT INTO runs')));
});

const hist: HistReport = {
	schemaVersion: 1,
	mode: 'snapshot',
	repository: 'Owner/Repo',
	branch: 'main',
	headSha: 'b'.repeat(40),
	baseSha: null,
	generatedAt: '2026-12-01T12:00:00.000Z',
	commits: [{ sha: 'b'.repeat(40), authorDate: '2026-12-01T11:00:00.000Z', additions: 2, deletions: 1, sourceLines: 20 }],
};

// @terra-test-id hygiene.ingest.history-report
test('history ingestion validates active repository and enabled branch then submits snapshot SQL intent in one statement', async () => {
	const sql = recordingDatabase(repoBranch);
	await ingestHistReport(9, hist, sql.database);
	assert.equal(sql.connectionCount(), 1);
	assert.equal(sql.calls.length, 3);
	assert.deepEqual(sql.calls[0].values, [9]);
	assert.deepEqual(sql.calls[1].values, [9, 'main']);
	assert.match(sql.calls[2].statement, /WITH eligible AS/u);
	assert.match(sql.calls[2].statement, /INSERT INTO history_reports/u);
	assert.match(sql.calls[2].statement, /INSERT INTO commits/u);
	assert.match(sql.calls[2].statement, /DELETE FROM commits/u);
	assert.match(sql.calls[2].statement, /UPDATE branches/u);
	assert.ok(sql.calls[2].values.includes(JSON.stringify(hist.commits)));
	assert.ok(sql.calls[2].values.includes(buildRunId({ repository: hist.repository, branch: hist.branch, headSha: hist.headSha, completedAt: hist.generatedAt })));
});

// @terra-test-id hygiene.ingest.history-report-guards
test('history ingestion rejects malformed, mismatched and disabled reports before persisting snapshots', async () => {
	const malformed = recordingDatabase();
	await assert.rejects(ingestHistReport(9, null, malformed.database), /Invalid history report/u);
	assert.equal(malformed.connectionCount(), 0, 'parse failures do not open a database connection');

	const mismatch = recordingDatabase();
	await assert.rejects(ingestHistReport(9, hist, mismatch.database), /does not match an active repository/u);
	assert.equal(mismatch.calls.length, 1);

	const disabled = recordingDatabase(query => (query.statement.startsWith('SELECT owner, name FROM repositories') ? [{ owner: 'owner', name: 'repo' }] : []));
	await assert.rejects(ingestHistReport(9, hist, disabled.database), /branch is not enabled/u);
	assert.equal(disabled.calls.length, 2);
	assert.ok(!disabled.calls.some(q => q.statement.includes('WITH eligible AS')));
});
