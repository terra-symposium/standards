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
import webhookHandler, { acceptDelivery, createWebhookHandler, repoOwner, verifySignature } from '../netlify/functions/webhook.mts';
import { buildReportCounts, buildRunId } from '../src/lib/server/ingest.js';
import { createHmac } from 'node:crypto';
import { parseBuildReport, parseHistReport, reportTgtsTrackedBranch } from '../src/lib/server/history.js';
import { parseJUnit, parseQualityReport, score } from '../src/lib/server/metrics.js';
import { repoAdmin } from '../src/lib/server/github.js';

/*//////////////////////////////////////////////////
TYPES
//////////////////////////////////////////////////*/

/**
 * One captured SQL statement and its ordered substitution values.
 */
type SqlQuery = { statement: string; values: unknown[] };

/**
 * Builds a recorded SQL tag with a test-selected response for each statement.
 *
 * @param respond Test callback that supplies results for each captured query.
 *
 * @returns The captured queries and asynchronous SQL template tag.
 */
function captureSql(respond: (query: SqlQuery) => Promise<unknown[]> | unknown[] = () => []) {
	const queries: SqlQuery[] = [];
	return {
		queries,
		tag: async (strings: TemplateStringsArray, ...vals: unknown[]): Promise<unknown[]> => {
			const query = {
				statement: strings.join(' ').replace(/\s+/gu, ' ').trim(),
				values: vals,
			};
			queries.push(query);
			return respond(query);
		},
	};
}

/**
 * Signs a serialized event exactly as GitHub's webhook header does.
 *
 * @param payload JSON-serializable webhook payload.
 * @param eventName GitHub event header value.
 * @param delivery Synthetic delivery identifier.
 * @param secret Synthetic test signing secret.
 *
 * @returns The signed webhook request.
 */
function signedWebhookReq(payload: unknown, eventName: string, delivery: string, secret: string): Request {
	const body = JSON.stringify(payload);
	return new Request('https://example.test/webhook', {
		method: 'POST',
		headers: {
			'x-github-event': eventName,
			'x-github-delivery': delivery,
			'x-hub-signature-256': `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`,
		},
		body,
	});
}

/**
 * Temporarily supplies a synthetic webhook secret and restores the prior environment.
 *
 * @param secret Test signing secret.
 * @param run Asynchronous scenario that exercises the signed handler.
 *
 * @returns The scenario result.
 */
async function withWebhookSecret<T>(secret: string, run: () => Promise<T>): Promise<T> {
	const prev = process.env.GITHUB_WEBHOOK_SECRET;
	process.env.GITHUB_WEBHOOK_SECRET = secret;
	try {
		return await run();
	} finally {
		if (prev === undefined) delete process.env.GITHUB_WEBHOOK_SECRET;
		else process.env.GITHUB_WEBHOOK_SECRET = prev;
	}
}

/*//////////////////////////////////////////////////
REGEX
//////////////////////////////////////////////////*/

const UNSUPPORTED_REGEX = /Unsupported/;

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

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
		parseQualityReport({
			schemaVersion: 1,
			checks: [
				{ name: 'lint', status: 'passed', findings: 0 },
				{ name: 'imports', status: 'findings', findings: 2 },
				{ name: 'format', status: 'skipped', findings: 0 },
			],
		}),
		{ total: 3, enabled: 2, clean: 1, findings: 2 },
	);
	assert.throws(() => parseQualityReport({ schemaVersion: 2, checks: [] }), UNSUPPORTED_REGEX);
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
	assert.deepEqual(report.quality, { total: 1, enabled: 1, clean: 0, findings: 1 });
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
	assert.equal(report.quality, null);
	assert.equal(report.report.history?.commits.length, 1);
	assert.equal(score(report.tests, report.quality).score, null);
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
	const res = await webhookHandler(new Request('https://example.test/webhook', { method: 'GET' }));
	assert.equal(res.status, 405);
	assert.equal(await res.text(), 'Method not allowed');
});
// @terra-test-id hygiene.webhook.signature.reject-invalid
test('webhook handler rejects missing and incorrect signatures before database access', async () => {
	const prevSecret = process.env.GITHUB_WEBHOOK_SECRET;
	process.env.GITHUB_WEBHOOK_SECRET = 'test-webhook-secret';
	try {
		const body = JSON.stringify({ installation: { id: 4 } });
		const missing = await webhookHandler(new Request('https://example.test/webhook', { method: 'POST', body }));
		assert.equal(missing.status, 401);
		assert.equal(await missing.text(), 'Invalid signature');

		assert.equal(
			(
				await webhookHandler(
					new Request('https://example.test/webhook', {
						method: 'POST',
						body,
						headers: { 'x-hub-signature-256': 'sha256=invalid' },
					}),
				)
			).status,
			401,
		);
	} finally {
		if (prevSecret === undefined) delete process.env.GITHUB_WEBHOOK_SECRET;
		else process.env.GITHUB_WEBHOOK_SECRET = prevSecret;
	}
});
// @terra-test-id hygiene.webhook.handler.installation-required
test('webhook handler rejects a validly signed event without an installation before database access', async () => {
	const prevSecret = process.env.GITHUB_WEBHOOK_SECRET;
	const secret = 'test-webhook-secret';
	process.env.GITHUB_WEBHOOK_SECRET = secret;
	try {
		const body = JSON.stringify({ action: 'created', repositories: [] });
		const res = await webhookHandler(
			new Request('https://example.test/webhook', {
				method: 'POST',
				body,
				headers: { 'x-hub-signature-256': `sha256=${createHmac('sha256', secret).update(body).digest('hex')}` },
			}),
		);
		assert.equal(res.status, 400);
		assert.equal(await res.text(), 'Missing installation');
	} finally {
		if (prevSecret === undefined) delete process.env.GITHUB_WEBHOOK_SECRET;
		else process.env.GITHUB_WEBHOOK_SECRET = prevSecret;
	}
});
// @terra-test-id hygiene.webhook.default-sql-factory.lazy
test('default webhook SQL factory is not created until a valid event reaches persistence', async () => {
	const prevSecret = process.env.GITHUB_WEBHOOK_SECRET;
	const prevDatabaseUrl = process.env.DATABASE_URL;
	const prevNetlifyDatabaseUrl = process.env.NETLIFY_DATABASE_URL;
	process.env.GITHUB_WEBHOOK_SECRET = 'test-webhook-secret';
	delete process.env.DATABASE_URL;
	delete process.env.NETLIFY_DATABASE_URL;
	try {
		await assert.rejects(
			webhookHandler(signedWebhookReq({ action: 'created', installation: { id: 9 }, repositories: [] }, 'installation', 'delivery-default-factory', 'test-webhook-secret')),
			/DATABASE_URL or NETLIFY_DATABASE_URL is required/u,
		);
	} finally {
		if (prevSecret === undefined) delete process.env.GITHUB_WEBHOOK_SECRET;
		else process.env.GITHUB_WEBHOOK_SECRET = prevSecret;
		if (prevDatabaseUrl === undefined) delete process.env.DATABASE_URL;
		else process.env.DATABASE_URL = prevDatabaseUrl;
		if (prevNetlifyDatabaseUrl === undefined) delete process.env.NETLIFY_DATABASE_URL;
		else process.env.NETLIFY_DATABASE_URL = prevNetlifyDatabaseUrl;
	}
});
// @terra-test-id hygiene.webhook.repositories.created
test('signed installation event upserts repositories and seeds both tracked branches', async () => {
	const secret = 'test-webhook-secret';
	const captured = captureSql(query => (query.statement.startsWith('INSERT INTO deliveries') ? [{ id: query.values[0] }] : []));
	assert.equal(
		(
			await withWebhookSecret(
				secret,
				createWebhookHandler(() => captured.tag).bind(
					undefined,
					signedWebhookReq(
						{
							action: 'created',
							installation: { id: 7, account: { login: 'terra' } },
							repositories: [{ id: 21, name: 'site', private: true, full_name: 'terra/site' }],
						},
						'installation',
						'delivery-create',
						secret,
					),
				),
			)
		).status,
		202,
	);
	assert.equal(captured.queries.length, 4);
	assert.match(captured.queries[1].statement, /INSERT INTO repositories.*ON CONFLICT \(id\) DO UPDATE/u);
	assert.deepEqual(captured.queries[1].values, [21, 7, 'terra', 'site', true]);
	assert.deepEqual(
		captured.queries.slice(2).map(q => q.values),
		[
			[21, 'main'],
			[21, 'development'],
		],
	);
});
// @terra-test-id hygiene.webhook.repositories.added
test('signed repository-added event uses the repositories_added fallback payload', async () => {
	const secret = 'test-webhook-secret';
	const captured = captureSql(query => (query.statement.startsWith('INSERT INTO deliveries') ? [{ id: query.values[0] }] : []));
	assert.equal(
		(
			await withWebhookSecret(
				secret,
				createWebhookHandler(() => captured.tag).bind(
					undefined,
					signedWebhookReq(
						{
							action: 'added',
							installation: { id: 8, account: { login: 'terra-org' } },
							repositories_added: [{ id: 34, name: 'docs', private: false, full_name: 'terra-org/docs' }],
						},
						'installation_repositories',
						'delivery-added',
						secret,
					),
				),
			)
		).status,
		202,
	);
	assert.equal(captured.queries.length, 4);
	assert.match(captured.queries[1].statement, /INSERT INTO repositories.*ON CONFLICT \(id\) DO UPDATE/u);
	assert.deepEqual(captured.queries[1].values, [34, 8, 'terra-org', 'docs', false]);
	assert.deepEqual(
		captured.queries.slice(2).map(q => q.values),
		[
			[34, 'main'],
			[34, 'development'],
		],
	);
});
// @terra-test-id hygiene.webhook.repositories.deactivated
test('signed repository removal and installation deletion deactivate the intended records', async () => {
	const secret = 'test-webhook-secret';
	const captured = captureSql(query => (query.statement.startsWith('INSERT INTO deliveries') ? [{ id: query.values[0] }] : []));
	const handler = createWebhookHandler(() => captured.tag);
	await withWebhookSecret(secret, async () => {
		assert.deepEqual(
			[
				(
					await handler(
						signedWebhookReq(
							{
								action: 'removed',
								installation: { id: 7 },
								repositories_removed: [{ id: 21, name: 'site', private: true }],
							},
							'installation_repositories',
							'delivery-remove',
							secret,
						),
					)
				).status,
				(
					await handler(
						signedWebhookReq(
							{
								action: 'deleted',
								installation: { id: 7 },
							},
							'installation',
							'delivery-delete',
							secret,
						),
					)
				).status,
			],
			[202, 202],
		);
	});
	assert.match(captured.queries[1].statement, /UPDATE repositories SET active = false.*WHERE id =$/u);
	assert.deepEqual(captured.queries[1].values, [21]);
	assert.match(captured.queries[3].statement, /UPDATE repositories SET active = false.*WHERE installation_id =$/u);
	assert.deepEqual(captured.queries[3].values, [7]);
});
// @terra-test-id hygiene.webhook.delivery.duplicate
test('duplicate signed delivery is acknowledged without replaying repository mutations', async () => {
	const secret = 'test-webhook-secret';
	const captured = captureSql(query => (query.statement.startsWith('INSERT INTO deliveries') ? [] : []));
	assert.equal(
		(
			await withWebhookSecret(
				secret,
				createWebhookHandler(() => captured.tag).bind(
					undefined,
					signedWebhookReq(
						{
							action: 'created',
							installation: { id: 7 },
							repositories: [{ id: 21, name: 'site', private: false, full_name: 'terra/site' }],
						},
						'installation',
						'delivery-duplicate',
						secret,
					),
				),
			)
		).status,
		202,
	);
	assert.equal(captured.queries.length, 1);
	assert.match(captured.queries[0].statement, /INSERT INTO deliveries/u);
});
// @terra-test-id hygiene.webhook.delivery.retry
test('failed signed event removes its delivery claim so a retry can process repositories', async () => {
	const secret = 'test-webhook-secret';
	let claimed = false;
	let failRepoWrite = true;
	const captured = captureSql(query => {
		if (query.statement.startsWith('INSERT INTO deliveries')) {
			if (claimed) return [];
			claimed = true;
			return [{ id: query.values[0] }];
		}
		if (query.statement.startsWith('DELETE FROM deliveries')) {
			claimed = false;
			return [];
		}
		if (query.statement.startsWith('INSERT INTO repositories') && failRepoWrite) {
			failRepoWrite = false;
			throw new Error('simulated repository write failure');
		}
		return [];
	});
	const handler = createWebhookHandler(() => captured.tag);
	const req = signedWebhookReq(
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
		await assert.rejects(handler(req.clone()), /simulated repository write failure/u);
		assert.equal((await handler(req)).status, 202);
	});
	assert.equal(captured.queries.filter(q => q.statement.startsWith('INSERT INTO deliveries')).length, 2);
	assert.equal(captured.queries.filter(q => q.statement.startsWith('DELETE FROM deliveries')).length, 1);
	assert.equal(captured.queries.filter(q => q.statement.startsWith('INSERT INTO repositories')).length, 2);
	assert.deepEqual(
		captured.queries.slice(-2).map(q => q.values),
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
		await new Promise<void>(res => {
			finishProcessing = res;
		});
	};
	// hygiene-ignore single-use -- Start the first delivery before asserting that a concurrent duplicate is rejected.
	const first = acceptDelivery('delivery-1', claim, process, async () => {
		claimed = false;
	});
	await Promise.resolve();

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
	globalThis.fetch = async input =>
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
