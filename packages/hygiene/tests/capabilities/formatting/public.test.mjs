/**
 * packages/hygiene/tests/capabilities/formatting/public.test.mjs
 * Verifies the public formatting capability API.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import * as api from '../../../dist/capabilities/formatting/index.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

test('public API exports the capability contract', () => {
	assert.ok('collapseInlineIfs' in api, 'exports collapseInlineIfs');
	assert.ok('collapseTypesAndObjects' in api, 'exports collapseTypesAndObjects');
	assert.ok('maintainSrcFile' in api, 'exports maintainSrcFile');
	assert.ok('protectLongImports' in api, 'exports protectLongImports');
	assert.ok('runFmt' in api, 'exports runFmt');
});

test('standalone CLI exposes shared help', () => {
	// hygiene-ignore single-use -- Keep the generated script fixture path separate from the command that executes it.
	const script = new URL('../../../dist/capabilities/formatting/cli.js', import.meta.url);
	const result = spawnSync(process.execPath, [script.pathname, '--help'], { encoding: 'utf8' });
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /Usage:/);
});
