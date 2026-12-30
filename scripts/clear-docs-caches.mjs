/**
 * scripts/clear-docs-caches.mjs
 * Clears generated documentation caches while refusing symlink targets outside the repository.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { lstat, mkdir, readlink, rm } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
for (const base of [root, resolve(root, 'config')]) {
	for (const cachePath of ['.astro', 'node_modules/.astro', 'node_modules/.vite', 'node_modules/.cache']) {
		const path = resolve(base, cachePath);
		const entry = await lstat(path).catch(err => {
			if (err.code === 'ENOENT') return null;
			throw err;
		});
		if (!entry) continue;
		if (!entry.isSymbolicLink()) {
			await rm(path, { recursive: true, force: true });
			continue;
		}
		const tgt = resolve(dirname(path), await readlink(path));
		const fromRoot = relative(root, tgt);
		if (fromRoot.startsWith('..') || isAbsolute(fromRoot)) throw new Error(`Cache link escapes the repository: ${path}`);
		await rm(tgt, { recursive: true, force: true });
		await mkdir(tgt, { recursive: true });
	}
}
