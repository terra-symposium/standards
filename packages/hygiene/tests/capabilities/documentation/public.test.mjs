/**
 * packages/hygiene/tests/capabilities/documentation/public.test.mjs
 * Verifies the public documentation capability API.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import * as api from '../../../dist/capabilities/documentation/index.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { join } from 'node:path';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

test('public API exports the capability contract', () => {
	assert.ok('docFindings' in api, 'exports docFindings');
	assert.ok('docSrcFile' in api, 'exports docSrcFile');
	assert.ok('docCmdFindings' in api, 'exports docCmdFindings');
});

test('standalone CLI exposes shared help', () => {
	// hygiene-ignore single-use -- Keep the generated script fixture path separate from the command that executes it.
	const script = new URL('../../../dist/capabilities/documentation/cli.js', import.meta.url);
	const result = spawnSync(process.execPath, [script.pathname, '--help'], { encoding: 'utf8' });
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /Usage:/);
});

test('documentation checks stay read-only in warn and fix modes', () => {
	const root = mkdtempSync(join(tmpdir(), 'documentation-cli-'));
	try {
		mkdirSync(join(root, 'src'));
		const src = join(root, 'src/main.ts');
		const orig = `/**\n *\n */\nexport function value(input: string): string { return input; }\n`;
		writeFileSync(src, orig);
		const cfg = join(root, 'quality.json');
		writeFileSync(cfg, JSON.stringify({ sourceRoots: ['src'], extensions: ['.ts'] }));
		const script = new URL('../../../dist/capabilities/documentation/cli.js', import.meta.url);
		const warn = spawnSync(process.execPath, [script.pathname, '--config', cfg, '--all', '--warn'], { cwd: root, encoding: 'utf8' });
		assert.equal(warn.status, 1, warn.stderr);
		assert.equal(readFileSync(src, 'utf8'), orig);
		const fix = spawnSync(process.execPath, [script.pathname, '--config', cfg, '--all'], { cwd: root, encoding: 'utf8' });
		assert.equal(fix.status, 1, fix.stderr);
		assert.equal(readFileSync(src, 'utf8'), orig);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
