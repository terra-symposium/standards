/**
 * packages/hygiene/tests/capabilities/ui/public.test.mjs
 * Verifies the public UI hygiene capability API.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import * as api from '../../../dist/capabilities/ui/index.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

test('public API exports the capability contract', () => {
	assert.ok('accessibilityFindings' in api, 'exports accessibilityFindings');
	assert.ok('displayNameFindings' in api, 'exports displayNameFindings');
	assert.ok('errBoundaryFindings' in api, 'exports errBoundaryFindings');
	assert.ok('uiComponentRecommendations' in api, 'exports uiComponentRecommendations');
});

test('standalone CLI exposes shared help', () => {
	const result = spawnSync(process.execPath, [new URL('../../../dist/capabilities/ui/cli.js', import.meta.url).pathname, '--help'], { encoding: 'utf8' });
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /Usage:/);
});
