/**
 * packages/hygiene/tests/capabilities/patterns/public.test.mjs
 * Verifies public source-pattern checks and findings.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import * as api from '../../../dist/capabilities/patterns/index.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

test('public API exports the capability contract', () => {
	assert.ok('performancePatternFindings' in api, 'exports performancePatternFindings');
	assert.ok('repeatedClassFindings' in api, 'exports repeatedClassFindings');
	assert.ok('regexFindings' in api, 'exports regexFindings');
	assert.ok('uiPatternFindings' in api, 'exports uiPatternFindings');
	assert.ok('nonNativeArchitectureFindings' in api, 'exports nonNativeArchitectureFindings');
});

test('standalone CLI exposes shared help', () => {
	// hygiene-ignore single-use -- Keep the generated script fixture path separate from the command that executes it.
	const script = new URL('../../../dist/capabilities/patterns/cli.js', import.meta.url);
	const result = spawnSync(process.execPath, [script.pathname, '--help'], { encoding: 'utf8' });
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /Usage:/);
});
