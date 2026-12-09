/**
 * config/scripts/run-workspace-tests.mjs
 * Runs the Standards test manifest and aggregates fresh JUnit into canonical reports.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/*//////////////////////////////////////////////////
CONFIG
//////////////////////////////////////////////////*/

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const reporting = await import('../../packages/reporting/scripts/workspace-results.mjs');

/*//////////////////////////////////////////////////
RUNNER
//////////////////////////////////////////////////*/

await reporting.prepareWorkspaceResults(root);
const suite = spawnSync(process.execPath, ['packages/testing/src/cli.mjs', 'run', '--manifest', 'config/tests.json'], {
	cwd: root,
	stdio: 'inherit',
	env: { ...process.env, STANDARDS_TEST_JUNIT: '1' },
});
const diagnostics = suite.status === 0 ? [] : [`Workspace test runner exited with code ${suite.status ?? suite.signal ?? 'unknown'}.`];
if (!process.env.GITHUB_EVENT_PATH || !existsSync(process.env.GITHUB_EVENT_PATH)) diagnostics.push('shared:linear-history skipped (no GitHub event range).');
await reporting.aggregateWorkspaceResults(root, diagnostics);

if (suite.error) {
	console.error(`Could not start the test manifest: ${suite.error.message}`);
	process.exitCode = 1;
} else if (suite.status !== 0) process.exitCode = suite.status ?? 1;
