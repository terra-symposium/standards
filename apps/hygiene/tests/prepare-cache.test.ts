/**
 * apps/hygiene/tests/prepare-cache.test.ts
 * Checks that generated dependency cache links target the expected workspace directories.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync } from 'node:fs';
import { lstat, mkdir, mkdtemp, readlink, rm, symlink } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { ensureCacheLink } from '../scripts/cache-link.mjs';

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

// @terra-test-id hygiene.prepare-cache.ensure-link-created
test('prepare-cache creates the expected dependency symlink and reuses it', async () => {
	const root = await mkdtemp(join(tmpdir(), 'standards-cache-link-'));
	const cache = join(root, 'dist/cache');
	const dependencies = join(root, 'apps/hygiene/node_modules');
	const link = join(cache, 'node_modules');
	await mkdir(dependencies, { recursive: true });
	try {
		await ensureCacheLink(cache, dependencies);
		assert.equal((await lstat(link)).isSymbolicLink(), true);
		assert.equal(resolve(cache, await readlink(link)), dependencies);
		await assert.doesNotReject(() => ensureCacheLink(cache, dependencies));
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

// @terra-test-id hygiene.prepare-cache.rejects-unexpected-link
test('prepare-cache rejects an existing symlink to another dependency directory', async () => {
	const root = await mkdtemp(join(tmpdir(), 'standards-cache-link-'));
	const cache = join(root, 'dist/cache');
	const expected = join(root, 'apps/hygiene/node_modules');
	const unexpected = join(root, 'other/node_modules');
	const link = join(cache, 'node_modules');
	await Promise.all([mkdir(cache, { recursive: true }), mkdir(expected, { recursive: true }), mkdir(unexpected, { recursive: true })]);
	try {
		await symlink(relative(cache, unexpected), link);
		await assert.rejects(ensureCacheLink(cache, expected), /Unexpected dependency path/u);
		assert.equal(resolve(cache, await readlink(link)), unexpected);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

// @terra-test-id hygiene.prepare-cache.cli
test('prepare-cache CLI links the temporary project dependencies into its generated cache', async () => {
	const root = await mkdtemp(join(tmpdir(), 'standards-cache-cli-'));
	const scriptDir = join(root, 'apps/hygiene/scripts');
	const dependencyDir = join(root, 'apps/hygiene/node_modules');
	const cache = join(root, 'dist/cache/apps/hygiene');
	const link = join(cache, 'node_modules');
	await Promise.all([mkdir(scriptDir, { recursive: true }), mkdir(dependencyDir, { recursive: true })]);
	try {
		copyFileSync(new URL('../scripts/prepare-cache.mjs', import.meta.url), join(scriptDir, 'prepare-cache.mjs'));
		copyFileSync(new URL('../scripts/cache-link.mjs', import.meta.url), join(scriptDir, 'cache-link.mjs'));
		execFileSync(process.execPath, [join(scriptDir, 'prepare-cache.mjs')], { cwd: root });
		assert.equal((await lstat(link)).isSymbolicLink(), true);
		assert.equal(resolve(cache, await readlink(link)), dependencyDir);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
