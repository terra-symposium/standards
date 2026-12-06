/**
 * apps/hygiene/tests/import-local-build-report.test.ts
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { handleCliError, main, run } from '../scripts/import-local-build-report.js';
import { db } from '../src/lib/server/db.js';
import { ingestBuildReport } from '../src/lib/server/ingest.js';

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

// @terra-test-id hygiene.import-local-build-report.run
test('local report child runner sets CI, returns status, and propagates spawn errors', () => {
	const calls: unknown[][] = [];
	const status = run('pnpm', ['test'], '/tmp/checkout', (command, args, options) => {
		calls.push([command, args, options]);
		return { status: 7, signal: null, output: [], pid: 1, stdout: null, stderr: null };
	});
	assert.equal(status, 7);
	assert.equal(calls[0][0], 'pnpm');
	assert.deepEqual(calls[0][1], ['test']);
	assert.equal(calls[0][2].cwd, '/tmp/checkout');
	assert.equal(calls[0][2].stdio, 'ignore');
	assert.equal(calls[0][2].env.CI, 'true');
	assert.equal(
		run('pnpm', [], '/tmp/checkout', () => ({ status: null, signal: 'SIGTERM', output: [], pid: 1, stdout: null, stderr: null })),
		1,
	);
	const spawnFailure = new Error('spawn denied');
	assert.throws(() => run('pnpm', [], '/tmp/checkout', () => ({ error: spawnFailure, status: null, signal: null, output: [], pid: 1, stdout: null, stderr: null })), spawnFailure);
});

// @terra-test-id hygiene.import-local-build-report.success
test('local build report import validates the checkout, records parsed outputs, and removes its worktree', async () => {
	const checkout = createCheckout();
	try {
		const ingested: unknown[][] = [];
		const statements: string[] = [];
		const logs: string[] = [];
		const statuses = [0, 0];
		const sql = async (parts: TemplateStringsArray, ...values: unknown[]) => {
			const statement = parts.join('?');
			statements.push(statement);
			if (statement.includes('FROM repositories')) return [{ id: 41 }];
			if (statement.includes('FROM branches')) {
				assert.deepEqual(values, [41, 'main']);
				return [{ name: 'main' }];
			}
			throw new Error(`Unexpected SQL: ${statement}`);
		};
		await main(argsFor(checkout), {
			db: (() => sql) as unknown as typeof db,
			run: (command, args, cwd) => {
				assert.equal(command, 'pnpm');
				if (args.includes('--test')) {
					assert.ok(cwd.endsWith(join('standards', 'sanity')));
					const output = args.find(arg => arg.startsWith('--test-reporter-destination='))?.slice('--test-reporter-destination='.length);
					assert.ok(output);
					writeFileSync(output, '<testsuites><testsuite><testcase name="ok"/><testcase name="skipped"><skipped/></testcase></testsuite></testsuites>');
				} else {
					assert.ok(cwd.endsWith('standards'));
					const outputIndex = args.indexOf('--report-json');
					const output = args[outputIndex + 1];
					assert.ok(output);
					writeFileSync(output, JSON.stringify({ schemaVersion: 1, checks: [{ name: 'format', status: 'passed', findings: 0 }] }));
				}
				return statuses.shift() ?? 0;
			},
			ingest: (async (...values: unknown[]) => {
				ingested.push(values);
			}) as typeof ingestBuildReport,
			localEnvPath: join(checkout.root, 'absent.env'),
			log: message => logs.push(message),
		});

		assert.equal(statements.length, 2);
		assert.equal(ingested.length, 1);
		assert.equal(ingested[0][0], 41);
		assert.equal(ingested[0][2], 'local');
		assert.equal(ingested[0][3], 'main');
		assert.deepEqual(ingested[0][1].tests, { passed: 1, failed: 0, skipped: 1 });
		assert.deepEqual(ingested[0][1].quality, { total: 1, enabled: 1, clean: 1, findings: 0 });
		assert.equal(ingested[0][1].conclusion, 'success');
		assert.equal(ingested[0][1].completedAt, '2026-12-03T01:02:03Z');
		assert.match(logs[0], /Imported local report for terra-symposium\/standards \(main\)/);
		assert.match(logs[2], /Tests: 1 passed, 0 failed, 1 skipped; command exit 0/);
		assert.deepEqual(worktreePaths(checkout.root), [realpathSync(checkout.root)]);
	} finally {
		rmSync(checkout.parent, { recursive: true, force: true });
	}
});

// @terra-test-id hygiene.import-local-build-report.failed-status
test('local build report stores a failure conclusion when the test command exits unsuccessfully', async () => {
	const checkout = createCheckout();
	try {
		const sql = async (parts: TemplateStringsArray) => (parts.join('?').includes('FROM repositories') ? [{ id: 9 }] : [{ name: 'main' }]);
		const ingested: unknown[][] = [];
		await main(argsFor(checkout), {
			db: (() => sql) as unknown as typeof db,
			run: (_command, args) => {
				if (args.includes('--test')) {
					const output = args.find(arg => arg.startsWith('--test-reporter-destination='))?.slice('--test-reporter-destination='.length);
					assert.ok(output);
					writeFileSync(output, '<testsuite><testcase name="failed"><failure/></testcase></testsuite>');
					return 2;
				}
				const output = args[args.indexOf('--report-json') + 1];
				assert.ok(output);
				writeFileSync(output, JSON.stringify({ schemaVersion: 1, checks: [] }));
				return 0;
			},
			ingest: (async (...values: unknown[]) => ingested.push(values)) as typeof ingestBuildReport,
			localEnvPath: join(checkout.root, 'absent.env'),
			log: () => {},
		});
		assert.equal(ingested.length, 1);
		assert.equal(ingested[0][1].conclusion, 'failure');
		assert.deepEqual(ingested[0][1].tests, { passed: 0, failed: 1, skipped: 0 });
		assert.deepEqual(worktreePaths(checkout.root), [realpathSync(checkout.root)]);
	} finally {
		rmSync(checkout.parent, { recursive: true, force: true });
	}
});

// @terra-test-id hygiene.import-local-build-report.cleanup-on-error
test('local build report removes its detached worktree when a child command throws', async () => {
	const checkout = createCheckout();
	try {
		const sql = async (parts: TemplateStringsArray) => (parts.join('?').includes('FROM repositories') ? [{ id: 9 }] : [{ name: 'main' }]);
		await assert.rejects(
			main(argsFor(checkout), {
				db: (() => sql) as unknown as typeof db,
				run: (_command, args) => {
					if (args.includes('--test')) return 2;
					throw new Error('Quality process could not start');
				},
				ingest: (async () => {}) as typeof ingestBuildReport,
				localEnvPath: join(checkout.root, 'absent.env'),
				log: () => {},
			}),
			/Quality process could not start/,
		);
		assert.deepEqual(worktreePaths(checkout.root), [realpathSync(checkout.root)]);
	} finally {
		rmSync(checkout.parent, { recursive: true, force: true });
	}
});

// @terra-test-id hygiene.import-local-build-report.validation
test('local build report rejects invalid timestamps before database access', async () => {
	const checkout = createCheckout();
	let databaseCalled = false;
	try {
		await assert.rejects(
			main(['--repository', 'terra-symposium/standards', '--checkout', checkout.root, '--branch', 'main', '--completed-at', 'not-a-date'], {
				db: (() => {
					databaseCalled = true;
					return async () => [];
				}) as unknown as typeof db,
				localEnvPath: join(checkout.root, 'absent.env'),
			}),
			/Invalid report timestamp/,
		);
		assert.equal(databaseCalled, false);
	} finally {
		rmSync(checkout.parent, { recursive: true, force: true });
	}
});

// @terra-test-id hygiene.import-local-build-report.policy-fallback
test('local build report uses development policy when the target revision has no Quality config', async () => {
	const checkout = createCheckout({ targetPolicy: false });
	try {
		let policyBranch = '';
		await main(argsFor(checkout), {
			db: (() => async (parts: TemplateStringsArray) => (parts.join('?').includes('FROM repositories') ? [{ id: 7 }] : [{ name: 'main' }])) as unknown as typeof db,
			run: (_command, args) => {
				if (args.includes('--test')) {
					const output = args.find(arg => arg.startsWith('--test-reporter-destination='))?.slice('--test-reporter-destination='.length);
					assert.ok(output);
					writeFileSync(output, '<testsuite><testcase name="ok"/></testsuite>');
				} else {
					const output = args[args.indexOf('--report-json') + 1];
					assert.ok(output);
					writeFileSync(output, JSON.stringify({ schemaVersion: 1, checks: [] }));
				}
				return 0;
			},
			ingest: (async (_id: number, _report: unknown, _source: string, branch: string) => {
				policyBranch = branch;
			}) as typeof ingestBuildReport,
			localEnvPath: join(checkout.root, 'absent.env'),
			log: () => {},
		});
		assert.equal(policyBranch, 'development');
		assert.deepEqual(worktreePaths(checkout.root), [realpathSync(checkout.root)]);
	} finally {
		rmSync(checkout.parent, { recursive: true, force: true });
	}
});

// @terra-test-id hygiene.import-local-build-report.cli-error
test('local report CLI prints a safe error message and sets a failing exit status', () => {
	const originalExitCode = process.exitCode;
	const originalError = console.error;
	const messages: string[] = [];
	console.error = message => messages.push(String(message));
	try {
		handleCliError(new Error('Invalid target'));
		assert.equal(process.exitCode, 1);
		assert.deepEqual(messages, ['Invalid target']);
		process.exitCode = undefined;
		handleCliError({ secret: 'must not leak' });
		assert.deepEqual(messages, ['Invalid target', 'Local report import failed.']);
	} finally {
		console.error = originalError;
		process.exitCode = originalExitCode;
	}
});

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

function createCheckout(options: { targetPolicy?: boolean } = {}): { parent: string; root: string } {
	const parent = mkdtempSync(join(tmpdir(), 'local-build-report-'));
	const root = join(parent, 'standards');
	mkdirSync(root);
	for (const dir of ['astro', 'sanity']) {
		mkdirSync(join(root, dir), { recursive: true });
		writeFileSync(join(root, dir, '.fixture'), 'directory\n');
	}
	mkdirSync(join(root, 'config'));
	if (options.targetPolicy !== false) writeFileSync(join(root, 'config/quality.json'), '{"version":1}\n');
	git(root, ['init', '-q']);
	git(root, ['config', 'user.name', 'Test']);
	git(root, ['config', 'user.email', 'test@example.invalid']);
	git(root, ['remote', 'add', 'origin', 'https://github.com/terra-symposium/standards.git']);
	git(root, ['add', '.']);
	git(root, ['commit', '-qm', 'fixture']);
	const mainSha = git(root, ['rev-parse', 'HEAD']);
	let developmentSha = mainSha;
	if (options.targetPolicy === false) {
		writeFileSync(join(root, 'config/quality.json'), '{"version":1}\n');
		git(root, ['add', 'config/quality.json']);
		git(root, ['commit', '-qm', 'development Quality policy']);
		developmentSha = git(root, ['rev-parse', 'HEAD']);
	}
	for (const dir of ['node_modules', 'astro/node_modules', 'sanity/node_modules']) mkdirSync(join(root, dir), { recursive: true });
	git(root, ['update-ref', 'refs/remotes/origin/main', mainSha]);
	git(root, ['update-ref', 'refs/remotes/origin/development', developmentSha]);
	return { parent, root };
}

function argsFor(checkout: { root: string }): string[] {
	return ['--repository', 'terra-symposium/standards', '--checkout', checkout.root, '--branch', 'main', '--completed-at', '2026-12-03T01:02:03Z'];
}

function git(cwd: string, args: string[]): string {
	return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function worktreePaths(checkout: string): string[] {
	return git(checkout, ['worktree', 'list', '--porcelain'])
		.split('\n')
		.filter(line => line.startsWith('worktree '))
		.map(line => line.slice('worktree '.length));
}
