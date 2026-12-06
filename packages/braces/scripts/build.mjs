/**
 * packages/braces/scripts/build.mjs
 * Builds the publishable braces package artifacts.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { readdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';

for (const file of [
	'index.js',
	...(await readdir('lib'))
		.filter(
			// @terra-test-source braces.build.js-files
			f => f.endsWith('.js'),
		)
		.map(
			// @terra-test-source braces.build.lib-paths
			f => `lib/${f}`,
		),
]) {
	const result = spawnSync(process.execPath, ['--check', file], {
		stdio: 'inherit',
	});
	if (result.error) throw result.error;
	if (result.status !== 0) process.exit(result.status ?? 1);
}
