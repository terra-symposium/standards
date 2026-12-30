/**
 * packages/hygiene/src/app/workspace-test-runner.ts
 * Runs the Standards workspace test matrix once with shared progress reporting.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hygieneNodeReporterOpts } from '@terra-symposium/hygiene/reports';
import { hygieneProgress } from '@terra-symposium/hygiene/core';
import { spawnSync } from 'node:child_process';

/*//////////////////////////////////////////////////
RUNNER
//////////////////////////////////////////////////*/

const suites = [
	'braces',
	'@terra-symposium/cloud-runtime',
	'@terra-symposium/boundaries',
	'@terra-symposium/hygiene',
	'@terra-symposium/reporting',
	'@terra-symposium/testing',
	'@terra-symposium/hygiene-dashboard',
];
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const preparation = spawnSync('node', ['packages/reporting/scripts/workspace-results.mjs', '--prepare'], { cwd: root, stdio: 'inherit' });
if (preparation.error || preparation.status !== 0) throw new Error('Could not prepare fresh workspace test results.');
let failed = false;
console.error('\nTESTS\n  Unit / Contract · Standards workspace');
hygieneProgress('Test suites', 0, suites.length);
for (const [idx, name] of suites.entries()) {
	const result = spawnSync('pnpm', ['--filter', name, 'test'], {
		cwd: root,
		stdio: 'inherit',
		env: { ...process.env, NODE_OPTIONS: hygieneNodeReporterOpts(process.env.NODE_OPTIONS, new URL('../lib/node-reporter.js', import.meta.url).href), HYGIENE_NODE_REPORTER_OWNER: '1' },
	});
	if (result.error) {
		console.error(`  ${name} failed to start: ${result.error.message}`);
		failed = true;
	} else if (result.status !== 0) {
		console.error(`  ${name} failed: ${result.signal ? `signal ${result.signal}` : `exit ${result.status}`}`);
		failed = true;
	}
	hygieneProgress('Test suites', idx + 1, suites.length);
}
console.error(`  ${failed ? '✗ failed' : '✓ passed'}`);
try {
	const report = spawnSync('node', ['packages/reporting/scripts/workspace-results.mjs', ...(failed ? ['--runner-exit=1'] : [])], { cwd: root, stdio: 'inherit' });
	if (report.error || report.status !== 0) {
		console.error(`  Could not aggregate workspace results: ${report.error?.message ?? `exit code ${report.status}`}`);
		failed = true;
	}
} catch (err) {
	console.error(`  Could not aggregate workspace results: ${err instanceof Error ? err.message : String(err)}`);
	failed = true;
}
if (failed) process.exitCode = 1;
