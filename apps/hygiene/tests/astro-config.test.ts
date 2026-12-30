/**
 * apps/hygiene/tests/astro-config.test.ts
 * Verifies Astro configuration and generated cache paths for the Hygiene dashboard.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import config from '../config/astro.config.mjs';

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

// @terra-test-id hygiene.astro-config.output-dir
test('hygiene.astro-config keeps output location and integrations stable', () => {
	assert.equal(config.outDir, fileURLToPath(new URL('../../../dist/apps/hygiene/', import.meta.url)));
	assert.equal(config.integrations.length, 2);
	assert.equal(config.integrations[0].name, '@terra-symposium/boundaries');
	assert.equal(config.integrations[1].name, '@astrojs/react');
});
