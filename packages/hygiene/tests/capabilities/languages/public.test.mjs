/**
 * packages/hygiene/tests/capabilities/languages/public.test.mjs
 * Verifies the public language-check capability API.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import * as api from '../../../dist/capabilities/languages/index.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

test('public API exports the capability contract', () => {
	assert.ok('resLangProfiles' in api, 'exports resLangProfiles');
	assert.ok('LANG_PROFILES' in api, 'exports LANG_PROFILES');
});

test('standalone CLI exposes shared help', () => {
	// hygiene-ignore single-use -- Keep the generated script fixture path separate from the command that executes it.
	const script = new URL('../../../dist/capabilities/languages/cli.js', import.meta.url);
	const result = spawnSync(process.execPath, [script.pathname, '--help'], { encoding: 'utf8' });
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /Usage:/);
});
