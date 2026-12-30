/**
 * packages/braces/tests/build.test.mjs
 * Checks the package build script's syntax validation and failure propagation.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const buildScript = resolve(packageRoot, 'scripts/build.mjs');

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

// @terra-test-id braces.build.syntax-check
test('build validates the entrypoint and every library file and returns syntax failures', () => {
	const valid = spawnSync(process.execPath, [buildScript], { cwd: packageRoot, encoding: 'utf8' });
	assert.equal(valid.status, 0, valid.stderr);
	assert.equal(valid.error, undefined);

	const fixture = mkdtempSync(resolve(tmpdir(), 'braces-build-'));
	try {
		mkdirSync(resolve(fixture, 'lib'));
		writeFileSync(resolve(fixture, 'index.js'), 'module.exports = true;\n');
		writeFileSync(resolve(fixture, 'lib/broken.js'), 'const = invalid syntax;\n');

		const invalid = spawnSync(process.execPath, [buildScript], { cwd: fixture, encoding: 'utf8' });
		assert.equal(invalid.status, 1);
		assert.match(invalid.stderr, /SyntaxError/u);
	} finally {
		rmSync(fixture, { recursive: true, force: true });
	}
});
