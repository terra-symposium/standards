#!/usr/bin/env node

/**
 * packages/hygiene/src/capabilities/reports/cli.ts
 * Runs Hygiene report generation and related command-line actions.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { buildGitHubReport } from './lib/github-report.js';
import { createHistoryReport, writeHistoryReport } from './lib/history-report.js';
import { loadQualityCfg } from '@terra-symposium/hygiene/core';

/*//////////////////////////////////////////////////
CONFIG
//////////////////////////////////////////////////*/

const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) {
	process.stdout.write('Usage: hygiene-reports <github|history> [--config PATH] [--all] [--warn] [--report-json PATH]\n');
	process.exit(0);
}
const cfgIndex = args.indexOf('--config');
const cfg = loadQualityCfg(cfgIndex >= 0 ? args[cfgIndex + 1] : undefined);
const cmd = args.find(a => a === 'github' || a === 'history');
if (cfgIndex >= 0 && !args[cfgIndex + 1]) throw new Error('--config requires a path.');
if (cmd === 'github') process.stdout.write(`${JSON.stringify(buildGitHubReport(cfg.github?.repositories ?? [], cfg.github?.requiredFeatures ?? []), null, 2)}\n`);
else if (cmd === 'history') {
	const reportIndex = args.indexOf('--report-json');
	if (reportIndex >= 0 && !args[reportIndex + 1]) throw new Error('--report-json requires a path.');
	process.stdout.write(`${JSON.stringify(reportIndex >= 0 ? writeHistoryReport(cfg.root, args[reportIndex + 1]) : createHistoryReport(cfg.root), null, 2)}\n`);
} else {
	process.stderr.write('Usage: hygiene-reports <github|history> [--config PATH] [--all] [--warn] [--report-json PATH]\n');
	process.exitCode = 2;
}
