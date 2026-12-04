#!/usr/bin/env node
/**
 * packages/testing/src/cli.mjs
 * Runs repository test plans from the command line.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { resolve } from 'node:path';
import { runTestPlan } from './index.mjs';

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

// hygiene-ignore single-use -- Keep the documented parseArgs declaration so its parameter and return contract remains attached.
/**
 * Parses the workspace test-runner command-line options.
 *
 * @param args Arguments following the CLI executable name.
 *
 * @return The selected root, manifest, suites, and shared-suite mode.
 */
function parseArgs(args) {
	const [cmd, ...rest] = args;
	if (cmd !== 'run') throw new Error('Usage: test-runner run [--root <path>] [--manifest <path>] [--suites <name,name>] [--shared-only]');
	const opts = { root: process.cwd(), manifest: undefined, suites: [], sharedOnly: false };
	for (let index = 0; index < rest.length; index++) {
		const flag = rest[index];
		const val = rest[index + 1];
		if (flag === '--root' && val) {
			opts.root = resolve(val);
			index++;
		} else if (flag === '--manifest' && val) {
			opts.manifest = val;
			index++;
		} else if (flag === '--suites' && val) {
			opts.suites = val
				.split(',')
				.map(n => n.trim())
				.filter(Boolean);
			index++;
		} else if (flag === '--shared-only') {
			opts.sharedOnly = true;
		} else {
			throw new Error(`Unknown or incomplete argument: ${flag}`);
		}
	}
	return opts;
}
try {
	if (runTestPlan(parseArgs(process.argv.slice(2))).failed) process.exitCode = 1;
} catch (err) {
	console.error(err instanceof Error ? err.message : String(err));
	process.exitCode = 1;
}
