/**
 * apps/hygiene/scripts/cache-link.mjs
 * Validates or creates the generated cache dependency boundary.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { lstat, mkdir, readlink, symlink } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';

// @terra-test-source hygiene.prepare-cache.ensure-link
/**
 * Creates the Hygiene cache dependency link or validates its existing target.
 *
 * @param {string} cache - Absolute path to the generated cache directory.
 * @param {string} dependencies - Absolute path to the Hygiene dependencies.
 *
 * @returns {Promise<void>} Resolves when the expected link is present.
 */
export async function ensureCacheLink(cache, dependencies) {
	const link = join(cache, 'node_modules');
	await mkdir(cache, { recursive: true });
	try {
		if (!(await lstat(link)).isSymbolicLink() || resolve(cache, await readlink(link)) !== dependencies) throw new Error(`Unexpected dependency path: ${link}`);
	} catch (err) {
		if (err?.code !== 'ENOENT') throw err;
		await symlink(relative(cache, dependencies), link);
	}
}
