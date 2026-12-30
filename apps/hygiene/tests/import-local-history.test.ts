/**
 * apps/hygiene/tests/import-local-history.test.ts
 * Tests the local history importer without connecting to Neon or another repository.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { handleCliErr, main } from '../scripts/import-local-history.js';
import { db } from '../src/lib/server/db.js';
import { ingestHistReport } from '../src/lib/server/ingest.js';

const hist = {
	schemaVersion: 1,
	mode: 'snapshot',
	repository: 'terra-symposium/standards',
	branch: 'main',
	headSha: 'a'.repeat(40),
	baseSha: null,
	generatedAt: '2026-12-04T00:00:00.000Z',
	commits: [
		{
			sha: 'a'.repeat(40),
			authorDate: '2026-12-03T00:00:00.000Z',
			additions: 4,
			deletions: 1,
			sourceLines: 18,
		},
	],
} as const;

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

// @terra-test-id hygiene.import-local-history.validation
test('local history import validates CLI options and repository origin before database access', async () => {
	const checkout = createCheckout();
	try {
		let opened = false;
		const overrides = {
			db: (() => {
				opened = true;
				throw new Error('database should not open');
			}) as unknown as typeof db,
			localEnvPath: join(checkout.root, 'absent.env'),
		};
		await assert.rejects(main(['--repository', 'bad', '--checkout', checkout.root, '--branch', 'main'], overrides), /owner\/name format/u);
		await assert.rejects(main(['--repository', 'terra-symposium/other', '--checkout', checkout.root, '--branch', 'main'], overrides), /origin does not match/u);
		assert.equal(opened, false);
	} finally {
		rmSync(checkout.parent, { recursive: true, force: true });
	}
});

// @terra-test-id hygiene.import-local-history.success
test('local history import ingests a validated snapshot from a detached worktree and removes it', async () => {
	const checkout = createCheckout();
	try {
		const ingested: unknown[][] = [];
		const statements: string[] = [];
		const logs: string[] = [];
		// hygiene-ignore single-use -- The injected database factory must return the same SQL adapter across repeated calls, preserving its recorder and connection identity.
		const sql = async (parts: TemplateStringsArray, ...vals: unknown[]) => {
			const statement = parts.join('?');
			statements.push(statement);
			if (statement.includes('FROM repositories')) return [{ id: 12 }];
			if (statement.includes('FROM branches')) {
				assert.deepEqual(vals, [12, 'main']);
				return [{ name: 'main' }];
			}
			throw new Error(`Unexpected SQL: ${statement}`);
		};
		await main(argsFor(checkout.root), {
			db: (() => sql) as unknown as typeof db,
			createReport: (root, opts) => {
				assert.notEqual(root, checkout.root);
				assert.equal(opts.repository, 'terra-symposium/standards');
				assert.equal(opts.branch, 'main');
				return hist;
			},
			ingest: (async (...vals: unknown[]) => {
				ingested.push(vals);
			}) as typeof ingestHistReport,
			localEnvPath: join(checkout.root, 'absent.env'),
			log: msg => logs.push(msg),
		});

		assert.equal(statements.length, 2);
		assert.equal(ingested.length, 1);
		assert.equal(ingested[0]?.[0], 12);
		assert.deepEqual(ingested[0]?.[1], hist);
		assert.match(logs[0] ?? '', /Imported 1 commits for terra-symposium\/standards \(main\)/u);
		assert.deepEqual(
			git(checkout.root, ['worktree', 'list', '--porcelain'])
				.split('\n')
				.filter(l => l.startsWith('worktree ')),
			[`worktree ${realpathSync(checkout.root)}`],
		);
	} finally {
		rmSync(checkout.parent, { recursive: true, force: true });
	}
});

// @terra-test-id hygiene.import-local-history.cleanup
test('local history import removes its temporary worktree when report generation fails', async () => {
	const checkout = createCheckout();
	try {
		// hygiene-ignore single-use -- The injected database factory must return the same SQL adapter across repeated calls, preserving its recorder and connection identity.
		const sql = async (parts: TemplateStringsArray) => (parts.join('?').includes('FROM repositories') ? [{ id: 12 }] : [{ name: 'main' }]);
		await assert.rejects(
			main(argsFor(checkout.root), {
				db: (() => sql) as unknown as typeof db,
				createReport: () => {
					throw new Error('report failed');
				},
				localEnvPath: join(checkout.root, 'absent.env'),
				log: () => {},
			}),
			/report failed/u,
		);
		assert.deepEqual(
			git(checkout.root, ['worktree', 'list', '--porcelain'])
				.split('\n')
				.filter(l => l.startsWith('worktree ')),
			[`worktree ${realpathSync(checkout.root)}`],
		);
	} finally {
		rmSync(checkout.parent, { recursive: true, force: true });
	}
});

// @terra-test-id hygiene.import-local-history.cli-error
test('local history CLI error handler sanitizes unknown errors and sets a failing status', () => {
	// hygiene-ignore single-use -- Capture the original console error function before installing the recorder and restore its identity in finally.
	const originalErr = console.error;
	// hygiene-ignore single-use -- Snapshot the original process exit code before the CLI mutates it and restore it in finally.
	const originalExitCode = process.exitCode;
	const msgs: unknown[] = [];
	console.error = msg => msgs.push(msg);
	try {
		process.exitCode = 0;
		handleCliErr('secret detail');
		assert.deepEqual(msgs, ['Local history import failed.']);
		assert.equal(process.exitCode, 1);
	} finally {
		console.error = originalErr;
		process.exitCode = originalExitCode;
	}
});

/**
 * Creates an isolated Git repository with the expected synthetic origin.
 * @returns The temporary parent and repository root.
 */
function createCheckout(): { parent: string; root: string } {
	const parent = mkdtempSync(join(tmpdir(), 'standards-history-import-'));
	const root = join(parent, 'standards');
	execFileSync('git', ['init', '-q', '-b', 'main', root]);
	execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-m', 'initial'], { cwd: root });
	execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/Terra-Symposium/standards.git'], { cwd: root });
	return { parent, root };
}

/**
 * Builds the importer CLI options for a synthetic checkout.
 *
 * @param checkout Local test repository root.
 *
 * @returns Repository, checkout and branch arguments.
 */
function argsFor(checkout: string): string[] {
	return ['--repository', 'terra-symposium/standards', '--checkout', checkout, '--branch', 'main'];
}

/**
 * Executes a Git command against the temporary test repository.
 *
 * @param cwd Synthetic Git working directory.
 * @param args Git arguments.
 *
 * @returns Trimmed command output.
 */
function git(cwd: string, args: string[]): string {
	return execFileSync('git', args, {
		cwd,
		encoding: 'utf8',
		stdio: ['ignore', 'pipe', 'pipe'],
	}).trim();
}
