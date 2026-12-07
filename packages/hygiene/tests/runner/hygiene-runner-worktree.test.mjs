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
		writeFileSync(join(root, 'quality.json'), '{}');
		const result = spawnSync(process.execPath, [join(root, 'scripts/hygiene-runner.mjs')], { cwd: root, env: { ...process.env, HYGIENE_RUNNER_SCOPE_ONLY: '1' }, encoding: 'utf8' });
		if (result.status !== 0) throw new Error(result.stderr);
		const output = JSON.parse(result.stdout);
		if (output.repoName !== 'standards') throw new Error(`Unexpected repository identity: ${output.repoName}`);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
