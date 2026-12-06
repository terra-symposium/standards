/**
 * apps/hygiene/tests/metrics.test.ts
 * Checks webhook signature validation and repository ownership parsing.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import test from 'node:test';
import { acceptDelivery, repoOwner, verifySignature } from '../netlify/functions/webhook.mts';
import { buildReportCounts, buildRunId } from '../src/lib/server/ingest.js';
import { createHmac } from 'node:crypto';
import { hashReportToken, matchesReportToken } from '../src/lib/server/report-auth.js';
import { parseBuildReport, parseHistReport, reportTgtsTrackedBranch } from '../src/lib/server/history.js';
import { parseJUnit, parseQualityReport, score } from '../src/lib/server/metrics.js';
import { createHmac } from 'node:crypto';
import { repoAdmin } from '../src/lib/server/github.js';

type SqlQuery = { statement: string; values: unknown[] };

/** Build a recorded SQL tag with a test-selected response for each statement. */
function captureSql(respond: (query: SqlQuery) => Promise<unknown[]> | unknown[] = () => []) {
	const queries: SqlQuery[] = [];
	const tag = async (strings: TemplateStringsArray, ...values: unknown[]): Promise<unknown[]> => {
		const query = {
			statement: strings.join(' ').replace(/\s+/gu, ' ').trim(),
			values,
		};
		queries.push(query);
		return respond(query);
	};
	return { queries, tag };
}

/** Sign a serialized event exactly as GitHub's webhook header does. */
function signedWebhookRequest(payload: unknown, eventName: string, delivery: string, secret: string): Request {
	const body = JSON.stringify(payload);
	const signature = `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
	return new Request('https://example.test/webhook', {
		method: 'POST',
		headers: {
			'x-github-event': eventName,
			'x-github-delivery': delivery,
			'x-hub-signature-256': signature,
		},
		body,
	});
}

/** Restore the process secret after one signed-handler scenario. */
async function withWebhookSecret<T>(secret: string, run: () => Promise<T>): Promise<T> {
	const previous = process.env.GITHUB_WEBHOOK_SECRET;
	process.env.GITHUB_WEBHOOK_SECRET = secret;
	try {
		return await run();
	} finally {
		if (previous === undefined) delete process.env.GITHUB_WEBHOOK_SECRET;
		else process.env.GITHUB_WEBHOOK_SECRET = previous;
	}
}

/*//////////////////////////////////////////////////
REGEX
//////////////////////////////////////////////////*/

const UNSUPPORTED_REGEX = /Unsupported/;

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

// TEST AND HYGIENE METRICS
test('JUnit counts failures, errors and skipped cases without suite double counting', () => {
	assert.deepEqual(
		parseJUnit(
			'<testsuites><testsuite tests="4"><testcase name="a"/><testcase name="b"><failure/></testcase><testcase name="c"><error/></testcase><testcase name="d"><skipped/></testcase></testsuite></testsuites>',
		),
		{ passed: 1, failed: 2, skipped: 1 },
	);
});
test('hygiene contract rejects unknown versions and counts clean checks', () => {
	assert.deepEqual(
		parseHygieneReport({
			schemaVersion: 1,
			checks: [
				{ name: 'lint', status: 'passed', findings: 0 },
				{ name: 'imports', status: 'findings', findings: 2 },
				{ name: 'format', status: 'skipped', findings: 0 },
			],
		}),
		{ total: 3, enabled: 2, clean: 1, findings: 2 },
	);
	assert.throws(() => parseHygieneReport({ schemaVersion: 2, checks: [] }), UNSUPPORTED_REGEX);
});

// BUILD REPORT NORMALIZATION
test('failed Netlify builds still produce both test and hygiene metric inputs', () => {
	const report = buildReportCounts({
		schemaVersion: 1,
		repository: 'owner/repo',
		branch: 'main',
		headSha: 'a'.repeat(40),
		completedAt: '2026-01-01T00:00:00.000Z',
		conclusion: 'failure',
		junitXml: '<testsuite><testcase name="a"><failure/></testcase></testsuite>',
		hygiene: { schemaVersion: 1, checks: [{ name: 'lint', status: 'failed', findings: 1 }] },
		history: null,
	});
	assert.deepEqual(report.tests, { passed: 0, failed: 1, skipped: 0 });
	assert.deepEqual(report.hygiene, { total: 1, enabled: 1, clean: 0, findings: 1 });
	assert.equal(report.report.conclusion, 'failure');
	assert.throws(() => buildReportCounts(null), /Invalid build report/u);
});
test('history-only build reports leave test and hygiene metrics missing', () => {
	const sha = 'a'.repeat(40);
	const report = buildReportCounts({
		schemaVersion: 1,
		repository: 'owner/repo',
		branch: 'main',
		headSha: sha,
		completedAt: '2026-01-01T00:00:00.000Z',
		conclusion: 'success',
		junitXml: null,
		hygiene: null,
		history: {
			schemaVersion: 1,
			mode: 'snapshot',
			repository: 'owner/repo',
			branch: 'main',
			headSha: sha,
			baseSha: null,
			generatedAt: '2026-01-01T00:00:00.000Z',
			commits: [
				{
					sha,
					authorDate: '2026-01-01T00:00:00.000Z',
					additions: 0,
					deletions: 0,
					sourceLines: 1,
				},
			],
		},
	});
	assert.equal(report.tests, null);
	assert.equal(report.hygiene, null);
	assert.equal(report.report.history?.commits.length, 1);
	assert.equal(score(report.tests, report.hygiene).score, null);
});

// BUILD AND HISTORY VALIDATION
test('build reports reject unknown versions, mismatched history heads, and another branch', () => {
	const sha = 'b'.repeat(40);
	const report = {
		schemaVersion: 1,
		repository: 'owner/repo',
		branch: 'development',
		headSha: sha,
		completedAt: '2026-01-01T00:00:00.000Z',
		conclusion: 'success',
		junitXml: null,
		hygiene: null,
		history: null,
	};
	assert.equal(parseBuildReport(report).branch, 'development');
	assert.throws(() => parseBuildReport({ ...report, schemaVersion: 2 }), UNSUPPORTED_REGEX);
	const otherHead = 'c'.repeat(40);
	const otherHist = {
		schemaVersion: 1,
		mode: 'snapshot',
		repository: 'owner/repo',
		branch: 'development',
		headSha: otherHead,
		baseSha: null,
		generatedAt: report.completedAt,
		commits: [
			{
				sha: otherHead,
				authorDate: report.completedAt,
				additions: 0,
				deletions: 0,
				sourceLines: 1,
			},
		],
	};
	assert.throws(() => parseBuildReport({ ...report, history: otherHist }), /does not match/);
	assert.throws(() => parseHistReport({ ...otherHist, commits: [] }), /at least one commit/);
	assert.equal(
		reportTgtsTrackedBranch(
			{
				schemaVersion: 1,
				mode: 'snapshot',
				repository: 'owner/repo',
				branch: 'development',
				headSha: sha,
				baseSha: null,
				generatedAt: report.completedAt,
				commits: [
					{
						sha,
						authorDate: report.completedAt,
						additions: 0,
						deletions: 0,
						sourceLines: 0,
					},
				],
			},
			'owner/repo',
			['main'],
		),
		false,
	);
});

// HISTORY SNAPSHOT AND DELTA VALIDATION
test('empty history deltas are valid only when the base already equals the head', () => {
	const sha = 'd'.repeat(40);
	const delta = { schemaVersion: 1, mode: 'delta', repository: 'owner/repo', branch: 'main', headSha: sha, baseSha: sha, generatedAt: '2026-01-01T00:00:00.000Z', commits: [] };
	assert.deepEqual(parseHistReport(delta).commits, []);
	assert.throws(() => parseHistReport({ ...delta, baseSha: 'e'.repeat(40) }), /Empty delta/);
});

// BUILD IDENTITY AND SCORING
// @terra-test-id hygiene.ingest.build-run-id
test('build run identifiers stay stable across retries and change between builds', () => {
	const report = {
		repository: 'owner/repo',
		branch: 'main',
		headSha: 'f'.repeat(40),
		completedAt: '2026-01-01T00:00:00.000Z',
	};
	const runId = buildRunId(report);
	assert.equal(runId, buildRunId(report));
	assert.ok(Number.isSafeInteger(runId) && runId > 0);
	assert.equal(runId, buildRunId({ ...report, repository: 'OWNER/REPO' }));
	assert.notEqual(buildRunId(report), buildRunId({ ...report, completedAt: '2026-01-01T00:00:01.000Z' }));
});
// @terra-test-id hygiene.metrics.score
test('score averages components and disappears with missing data', () => {
	assert.equal(score({ passed: 3, failed: 1, skipped: 5 }, { total: 2, enabled: 2, clean: 1, findings: 1 }).score, 63);
	assert.equal(score(null, { total: 2, enabled: 2, clean: 1, findings: 1 }).score, null);
	assert.equal(score({ passed: 3, failed: 1, skipped: 0 }, null).score, null);
});
// @terra-test-id hygiene.metrics.score
test('score omits rates when the available denominator is zero', () => {
	assert.deepEqual(score({ passed: 0, failed: 0, skipped: 0 }, { total: 0, enabled: 0, clean: 0, findings: 0 }), {
		tests: { passed: 0, failed: 0, skipped: 0 },
		quality: { total: 0, enabled: 0, clean: 0, findings: 0 },
		testRate: null,
		qualityRate: null,
		score: null,
	});
});

test('history reports reject unknown versions and are scoped to enabled repository branches', () => {
	const report = {
		schemaVersion: 1,
		mode: 'snapshot',
		repository: 'Terra/repo',
		branch: 'main',
		headSha: 'a'.repeat(40),
		baseSha: null,
		generatedAt: '2026-01-01T00:00:00.000Z',
		commits: [
			{
				sha: 'a'.repeat(40),
				authorDate: '2026-01-01T00:00:00.000Z',
				additions: 1,
				deletions: 0,
				sourceLines: 1,
			},
		],
	};
	assert.equal(parseHistReport(report).headSha, 'a'.repeat(40));
	assert.throws(() => parseHistReport({ ...report, schemaVersion: 2 }), UNSUPPORTED_REGEX);
	assert.equal(reportTgtsTrackedBranch(parseHistReport(report), 'terra/repo', ['main']), true);
	assert.equal(reportTgtsTrackedBranch(parseHistReport(report), 'terra/repo', ['development']), false);
	assert.equal(reportTgtsTrackedBranch(parseHistReport(report), 'other/repo', ['main']), false);
});

// WEBHOOK AUTHENTICATION AND DELIVERY
// @terra-test-id hygiene.webhook.handler.method
test('webhook handler rejects non-POST requests before reading or processing an event', async () => {
	const response = await webhookHandler(new Request('https://example.test/webhook', { method: 'GET' }));
	assert.equal(response.status, 405);
	assert.equal(await response.text(), 'Method not allowed');
});
// @terra-test-id hygiene.webhook.signature.reject-invalid
test('webhook handler rejects missing and incorrect signatures before database access', async () => {
	const previousSecret = process.env.GITHUB_WEBHOOK_SECRET;
	process.env.GITHUB_WEBHOOK_SECRET = 'test-webhook-secret';
	try {
		const body = JSON.stringify({ installation: { id: 4 } });
		const missing = await webhookHandler(new Request('https://example.test/webhook', { method: 'POST', body }));
		assert.equal(missing.status, 401);
		assert.equal(await missing.text(), 'Invalid signature');

		const incorrect = await webhookHandler(
			new Request('https://example.test/webhook', {
				method: 'POST',
				body,
				headers: { 'x-hub-signature-256': 'sha256=invalid' },
			}),
		);
		assert.equal(incorrect.status, 401);
	} finally {
		if (previousSecret === undefined) delete process.env.GITHUB_WEBHOOK_SECRET;
		else process.env.GITHUB_WEBHOOK_SECRET = previousSecret;
	}
});
// @terra-test-id hygiene.webhook.handler.installation-required
test('webhook handler rejects a validly signed event without an installation before database access', async () => {
	const previousSecret = process.env.GITHUB_WEBHOOK_SECRET;
	const secret = 'test-webhook-secret';
	process.env.GITHUB_WEBHOOK_SECRET = secret;
	try {
		const body = JSON.stringify({ action: 'created', repositories: [] });
		const signature = `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
		const response = await webhookHandler(
			new Request('https://example.test/webhook', {
				method: 'POST',
				body,
				headers: { 'x-hub-signature-256': signature },
			}),
		);
		assert.equal(response.status, 400);
		assert.equal(await response.text(), 'Missing installation');
	} finally {
		if (previousSecret === undefined) delete process.env.GITHUB_WEBHOOK_SECRET;
		else process.env.GITHUB_WEBHOOK_SECRET = previousSecret;
	}
});
// @terra-test-id hygiene.webhook.default-sql-factory.lazy
test('default webhook SQL factory is not created until a valid event reaches persistence', async () => {
	const previousSecret = process.env.GITHUB_WEBHOOK_SECRET;
	const previousDatabaseUrl = process.env.DATABASE_URL;
	const previousNetlifyDatabaseUrl = process.env.NETLIFY_DATABASE_URL;
	process.env.GITHUB_WEBHOOK_SECRET = 'test-webhook-secret';
	delete process.env.DATABASE_URL;
	delete process.env.NETLIFY_DATABASE_URL;
	try {
		await assert.rejects(
			webhookHandler(
				signedWebhookRequest(
					{ action: 'created', installation: { id: 9 }, repositories: [] },
					'installation',
					'delivery-default-factory',
					'test-webhook-secret',
				),
			),
			/DATABASE_URL or NETLIFY_DATABASE_URL is required/u,
		);
	} finally {
		if (previousSecret === undefined) delete process.env.GITHUB_WEBHOOK_SECRET;
		else process.env.GITHUB_WEBHOOK_SECRET = previousSecret;
		if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
		else process.env.DATABASE_URL = previousDatabaseUrl;
		if (previousNetlifyDatabaseUrl === undefined) delete process.env.NETLIFY_DATABASE_URL;
		else process.env.NETLIFY_DATABASE_URL = previousNetlifyDatabaseUrl;
	}
});
// @terra-test-id hygiene.webhook.repositories.created
test('signed installation event upserts repositories and seeds both tracked branches', async () => {
	const secret = 'test-webhook-secret';
	const captured = captureSql((query) => (query.statement.startsWith('INSERT INTO deliveries') ? [{ id: query.values[0] }] : []));
	const handler = createWebhookHandler(() => captured.tag);
	const request = signedWebhookRequest(
		{
			action: 'created',
			installation: { id: 7, account: { login: 'terra' } },
			repositories: [{ id: 21, name: 'site', private: true, full_name: 'terra/site' }],
		},
		'installation',
		'delivery-create',
		secret,
	);
	await withWebhookSecret(secret, async () => {
		const response = await handler(request);
		assert.equal(response.status, 202);
	});
	assert.equal(captured.queries.length, 4);
	assert.match(captured.queries[1].statement, /INSERT INTO repositories.*ON CONFLICT \(id\) DO UPDATE/u);
	assert.deepEqual(captured.queries[1].values, [21, 7, 'terra', 'site', true]);
	assert.deepEqual(
		captured.queries.slice(2).map((query) => query.values),
		[
			[21, 'main'],
			[21, 'development'],
		],
	);
});
// @terra-test-id hygiene.webhook.repositories.added
test('signed repository-added event uses the repositories_added fallback payload', async () => {
	const secret = 'test-webhook-secret';
	const captured = captureSql((query) => (query.statement.startsWith('INSERT INTO deliveries') ? [{ id: query.values[0] }] : []));
	const handler = createWebhookHandler(() => captured.tag);
	const request = signedWebhookRequest(
		{
			action: 'added',
			installation: { id: 8, account: { login: 'terra-org' } },
			repositories_added: [{ id: 34, name: 'docs', private: false, full_name: 'terra-org/docs' }],
		},
		'installation_repositories',
		'delivery-added',
		secret,
	);
	await withWebhookSecret(secret, async () => {
		const response = await handler(request);
		assert.equal(response.status, 202);
	});
	assert.equal(captured.queries.length, 4);
	assert.match(captured.queries[1].statement, /INSERT INTO repositories.*ON CONFLICT \(id\) DO UPDATE/u);
	assert.deepEqual(captured.queries[1].values, [34, 8, 'terra-org', 'docs', false]);
	assert.deepEqual(
		captured.queries.slice(2).map((query) => query.values),
		[
			[34, 'main'],
			[34, 'development'],
		],
	);
});
// @terra-test-id hygiene.webhook.repositories.deactivated
test('signed repository removal and installation deletion deactivate the intended records', async () => {
	const secret = 'test-webhook-secret';
	const captured = captureSql((query) => (query.statement.startsWith('INSERT INTO deliveries') ? [{ id: query.values[0] }] : []));
	const handler = createWebhookHandler(() => captured.tag);
	await withWebhookSecret(secret, async () => {
		const removed = await handler(
			signedWebhookRequest(
				{
					action: 'removed',
					installation: { id: 7 },
					repositories_removed: [{ id: 21, name: 'site', private: true }],
				},
				'installation_repositories',
				'delivery-remove',
				secret,
			),
		);
		const deleted = await handler(
			signedWebhookRequest(
				{
					action: 'deleted',
					installation: { id: 7 },
				},
				'installation',
				'delivery-delete',
				secret,
			),
		);
		assert.equal(removed.status, 202);
		assert.equal(deleted.status, 202);
	});
	assert.match(captured.queries[1].statement, /UPDATE repositories SET active = false.*WHERE id =$/u);
	assert.deepEqual(captured.queries[1].values, [21]);
	assert.match(captured.queries[3].statement, /UPDATE repositories SET active = false.*WHERE installation_id =$/u);
	assert.deepEqual(captured.queries[3].values, [7]);
});
// @terra-test-id hygiene.webhook.delivery.duplicate
test('duplicate signed delivery is acknowledged without replaying repository mutations', async () => {
	const secret = 'test-webhook-secret';
	const captured = captureSql((query) => (query.statement.startsWith('INSERT INTO deliveries') ? [] : []));
	const handler = createWebhookHandler(() => captured.tag);
	await withWebhookSecret(secret, async () => {
		const response = await handler(
			signedWebhookRequest(
				{
					action: 'created',
					installation: { id: 7 },
					repositories: [{ id: 21, name: 'site', private: false, full_name: 'terra/site' }],
				},
				'installation',
				'delivery-duplicate',
				secret,
			),
		);
		assert.equal(response.status, 202);
	});
	assert.equal(captured.queries.length, 1);
	assert.match(captured.queries[0].statement, /INSERT INTO deliveries/u);
});
// @terra-test-id hygiene.webhook.delivery.retry
test('failed signed event removes its delivery claim so a retry can process repositories', async () => {
	const secret = 'test-webhook-secret';
	let claimed = false;
	let failRepositoryWrite = true;
	const captured = captureSql((query) => {
		if (query.statement.startsWith('INSERT INTO deliveries')) {
			if (claimed) return [];
			claimed = true;
			return [{ id: query.values[0] }];
		}
		if (query.statement.startsWith('DELETE FROM deliveries')) {
			claimed = false;
			return [];
		}
		if (query.statement.startsWith('INSERT INTO repositories') && failRepositoryWrite) {
			failRepositoryWrite = false;
			throw new Error('simulated repository write failure');
		}
		return [];
	});
	const handler = createWebhookHandler(() => captured.tag);
	const request = signedWebhookRequest(
		{
			action: 'created',
			installation: { id: 7 },
			repositories: [{ id: 21, name: 'site', private: false, full_name: 'terra/site' }],
		},
		'installation',
		'delivery-retry',
		secret,
	);
	await withWebhookSecret(secret, async () => {
		await assert.rejects(handler(request.clone()), /simulated repository write failure/u);
		const retry = await handler(request);
		assert.equal(retry.status, 202);
	});
	assert.equal(captured.queries.filter((query) => query.statement.startsWith('INSERT INTO deliveries')).length, 2);
	assert.equal(captured.queries.filter((query) => query.statement.startsWith('DELETE FROM deliveries')).length, 1);
	assert.equal(captured.queries.filter((query) => query.statement.startsWith('INSERT INTO repositories')).length, 2);
	assert.deepEqual(
		captured.queries.slice(-2).map((query) => query.values),
		[
			[21, 'main'],
			[21, 'development'],
		],
	);
});
// @terra-test-id hygiene.webhook.signature.valid-and-body-bound
test('webhook signature validation is repeatable for duplicate deliveries', () => {
	const body = JSON.stringify({ action: 'completed' });
	const signature = `sha256=${createHmac('sha256', 'secret').update(body).digest('hex')}`;
	assert.equal(verifySignature(body, signature, 'secret'), true);
	assert.equal(verifySignature(body, signature, 'secret'), true);
	assert.equal(verifySignature(body + ' ', signature, 'secret'), false);
});
// @terra-test-id hygiene.webhook.delivery.claim-and-no-delivery
test('duplicate webhook deliveries are acknowledged without reprocessing', async () => {
	let claimed = false;
	let processCalls = 0;
	const claim = async (): Promise<boolean> => {
		if (claimed) return false;
		claimed = true;
		return true;
	};
	const process = async (): Promise<void> => {
		processCalls++;
	};
	const release = async (): Promise<void> => {
		claimed = false;
	};
	assert.equal(await acceptDelivery('delivery-1', claim, process, release), true);
	assert.equal(await acceptDelivery('delivery-1', claim, process, release), false);
	assert.equal(await acceptDelivery(null, claim, process, release), true);
	assert.equal(processCalls, 2);
});
// @terra-test-id hygiene.webhook.delivery.concurrent-claim
test('concurrent duplicate webhook deliveries are claimed once', async () => {
	let claimed = false;
	let finishProcessing: (() => void) | undefined;
	let processCalls = 0;
	const claim = async (): Promise<boolean> => {
		if (claimed) return false;
		claimed = true;
		return true;
	};
	const process = async (): Promise<void> => {
		processCalls++;
		await new Promise<void>((res) => {
			finishProcessing = res;
		});
	};
	// hygiene-ignore single-use -- Start the first delivery before asserting that a concurrent duplicate is rejected.
	const first = acceptDelivery('delivery-1', claim, process, async () => {
		claimed = false;
	});
	await Promise.resolve();

	// VERIFY THE DUPLICATE IS REJECTED WHILE THE FIRST HANDLER IS ACTIVE
	assert.equal(
		await acceptDelivery('delivery-1', claim, process, async () => {
			claimed = false;
		}),
		false,
	);

	// COMPLETE THE FIRST HANDLER AND CHECK ONLY ONE PROCESSOR RAN
	finishProcessing?.();
	assert.equal(await first, true);
	assert.equal(processCalls, 1);
});
// @terra-test-id hygiene.webhook.delivery.release-on-failure
test('failed webhook processing releases its claim for GitHub retry', async () => {
	let claimed = false;
	let processCalls = 0;
	const claim = async (): Promise<boolean> => {
		if (claimed) return false;
		claimed = true;
		return true;
	};
	const process = async (): Promise<void> => {
		if (++processCalls === 1) throw new Error('temporary failure');
	};
	const release = async (): Promise<void> => {
		claimed = false;
	};
	// RELEASE THE FAILED CLAIM, THEN ALLOW A RETRY TO PROCESS IT
	await assert.rejects(acceptDelivery('delivery-1', claim, process, release), /temporary failure/);
	assert.equal(claimed, false);
	assert.equal(await acceptDelivery('delivery-1', claim, process, release), true);
	assert.equal(claimed, true);
	assert.equal(processCalls, 2);
});
// @terra-test-id hygiene.webhook.repo-owner.fallbacks
test('installation repository payloads can omit the owner object', () => {
	assert.equal(
		repoOwner({
			id: 1,
			name: 'repo',
			private: true,
			full_name: 'Terra-Symposium/repo',
		}),
		'Terra-Symposium',
	);
	assert.equal(repoOwner({ id: 1, name: 'repo', private: true }, 'Terra-Symposium'), 'Terra-Symposium');
	assert.equal(
		repoOwner({
			id: 1,
			name: 'repo',
			private: true,
			owner: { login: 'owner' },
		}),
		'owner',
	);
	assert.throws(() => repoOwner({ id: 1, name: 'repo', private: true }), /missing an owner/);
});
test('repository admin check denies another repository administrator', async () => {
	// hygiene-ignore single-use -- Save the original fetch function so the test restores the exact global binding.
	const prev = globalThis.fetch;
	globalThis.fetch = async (input) =>
		new Response(
			JSON.stringify({
				permission: String(input).includes('/repos/owner/own/') ? 'admin' : 'read',
			}),
			{ status: 200 },
		);
	try {
		assert.equal(await repoAdmin('owner', 'own', 'alice', 'token'), true);
		assert.equal(await repoAdmin('other', 'private', 'alice', 'token'), false);
	} finally {
		globalThis.fetch = prev;
	}
});
