/**
 * packages/hygiene/tests/runner/hygiene-runner-worktree.test.mjs
 * Verifies that Standards Hygiene works from a uniquely named worktree.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

test('recognizes Standards from its manifest in a uniquely named worktree', () => {
	const root = mkdtempSync(join(tmpdir(), 'hygiene-worktree-'));
	try {
		mkdirSync(join(root, 'scripts'));
		copyFileSync(fileURLToPath(new URL('../../../../scripts/hygiene-runner.mjs', import.meta.url)), join(root, 'scripts/hygiene-runner.mjs'));
		writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'standards-workspace-adapter' }));
		writeFileSync(join(root, 'hygiene.json'), '{}');
		const result = spawnSync(process.execPath, [join(root, 'scripts/hygiene-runner.mjs')], { cwd: root, env: { ...process.env, HYGIENE_RUNNER_SCOPE_ONLY: '1' }, encoding: 'utf8' });
		if (result.status !== 0) throw new Error(result.stderr);
		const output = JSON.parse(result.stdout);
		if (output.repoName !== 'standards') throw new Error(`Unexpected repository identity: ${output.repoName}`);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('preserves read-only strict invocation without enabling default automatic fixes', () => {
	const root = mkdtempSync(join(tmpdir(), 'hygiene-strict-worktree-'));
	try {
		mkdirSync(join(root, 'scripts'));
		copyFileSync(fileURLToPath(new URL('../../../../scripts/hygiene-runner.mjs', import.meta.url)), join(root, 'scripts/hygiene-runner.mjs'));
		writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'standards-workspace-adapter' }));
		writeFileSync(join(root, 'hygiene.json'), '{}');
		mkdirSync(join(root, 'packages/hygiene/dist/lib'), { recursive: true });
		writeFileSync(join(root, 'packages/hygiene/dist/lib/runner.js'), '// Options: --all, --warn, --fix\nexports.runHygieneFromCfg = async (cfg, args) => console.log(JSON.stringify(args));\n');
		for (const { supplied, expected } of [
			{ supplied: ['hygiene', '--all', '--strict'], expected: ['hygiene', '--all', '--strict'] },
			{ supplied: ['hygiene', '--all'], expected: ['hygiene', '--all', '--fix'] },
			{ supplied: ['hygiene', '--strict', '--fix'], expected: ['hygiene', '--strict', '--fix'] },
			{ supplied: ['hygiene', '--warn'], expected: ['hygiene', '--warn'] },
		]) {
			const result = spawnSync(process.execPath, [join(root, 'scripts/hygiene-runner.mjs'), ...supplied], {
				cwd: root,
				env: { ...process.env, HYGIENE_RUNNER_UV_ACTIVE: '1', HYGIENE_RUNNER_SCOPE_ONLY: '' },
				encoding: 'utf8',
			});
			if (result.status !== 0) throw new Error(result.stderr);
			if (JSON.stringify(JSON.parse(result.stdout)) !== JSON.stringify(expected)) throw new Error(`Unexpected effective arguments: ${result.stdout}`);
		}
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
