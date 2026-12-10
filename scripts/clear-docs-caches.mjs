import { lstat, mkdir, readlink, rm } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
for (const base of [root, resolve(root, 'config')]) {
	for (const cachePath of ['.astro', 'node_modules/.astro', 'node_modules/.vite', 'node_modules/.cache']) {
		const path = resolve(base, cachePath);
		const entry = await lstat(path).catch(error => {
			if (error.code === 'ENOENT') return null;
			throw error;
		});
		if (!entry) continue;
		if (!entry.isSymbolicLink()) {
			await rm(path, { recursive: true, force: true });
			continue;
		}
		const target = resolve(dirname(path), await readlink(path));
		const fromRoot = relative(root, target);
		if (fromRoot.startsWith('..') || isAbsolute(fromRoot)) throw new Error(`Cache link escapes the repository: ${path}`);
		await rm(target, { recursive: true, force: true });
		await mkdir(target, { recursive: true });
	}
}
