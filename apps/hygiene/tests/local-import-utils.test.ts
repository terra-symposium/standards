/**
 * apps/hygiene/tests/local-import-utils.test.ts
 * Verifies local checkout validation and exact Git branch resolution with temporary repositories.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { opt, optionalOpt, resRevision, validImportTgt } from '../scripts/local-import-utils.js';

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

test('local import options reject missing values and repeated flags', () => {
	assert.equal(opt(['--repo', 'terra/standards'], '--repo'), 'terra/standards');
	assert.equal(optionalOpt([], '--base'), undefined);
	for (const args of [[], ['--repo', '--branch'], ['--repo', 'one', '--repo', 'two']]) {
		assert.throws(() => opt(args, '--repo'), /Pass --repo <value>/);
	}
	for (const args of [['--base'], ['--base', '--branch'], ['--base', 'one', '--base', 'two']]) {
		assert.throws(() => optionalOpt(args, '--base'), /Pass --base <value>/);
	}
});

test('import target validation checks repository format, branch safety, and origin ownership', () => {
	withCheckout(checkout => {
		git(checkout, ['remote', 'add', 'origin', 'https://github.com/Terra-Symposium/standards.git']);
		assert.doesNotThrow(() => validImportTgt('terra-symposium/standards', checkout, 'release/2026.12'));
		for (const repo of ['standards', 'owner/name/extra', 'owner/name with-space']) {
			assert.throws(() => validImportTgt(repo, checkout, 'main'), /owner\/name format/);
		}
		for (const branch of ['../main', '/main', 'bad branch', 'a'.repeat(101)]) {
			assert.throws(() => validImportTgt('terra-symposium/standards', checkout, branch), /Invalid branch name/);
		}
		assert.throws(() => validImportTgt('other/standards', checkout, 'main'), /origin does not match/);
	});
});

test('revision resolution prefers the remote ref, falls back locally, and rejects absent branches', () => {
	withCheckout(checkout => {
		const local = git(checkout, ['rev-parse', 'HEAD']);
		git(checkout, ['update-ref', 'refs/heads/local-only', local]);
		git(checkout, ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-m', 'remote revision']);
		const remote = git(checkout, ['rev-parse', 'HEAD']);
		git(checkout, ['update-ref', 'refs/remotes/origin/main', remote]);
		assert.equal(resRevision(checkout, 'main'), remote);
		assert.equal(resRevision(checkout, 'local-only'), local);
		assert.throws(() => resRevision(checkout, 'missing'), /Needed a single revision/);
	});
});

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

/**
 * Creates and removes a temporary repository around a local import utility assertion.
 *
 * @param run Callback receiving the fixture checkout directory.
 */
function withCheckout(run: (checkout: string) => void): void {
	const checkout = mkdtempSync(join(tmpdir(), 'standards-local-import-'));
	try {
		git(checkout, ['init', '-q']);
		git(checkout, ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-m', 'initial']);
		run(checkout);
	} finally {
		rmSync(checkout, { recursive: true, force: true });
	}
}

/**
 * Runs Git against the isolated fixture checkout.
 *
 * @param cwd Fixture working directory.
 * @param args Git command arguments.
 *
 * @returns Trimmed command output.
 */
function git(cwd: string, args: string[]): string {
	return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}
