/**
 * packages/hygiene/src/capabilities/languages/lib/run-language-checks.ts
 * Runs configured language tools and reports their findings.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import {
  capabilityAutofixEnabled,
  capabilityCmdEnabled,
} from "@terra-symposium/hygiene/core";
import { existsSync, statSync } from "node:fs";
import {
  inspectLangProfileTool,
  isLangProfileId,
  resLangProfiles,
} from "./language-profiles.js";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";

// TYPES
import type { CapabilityOpts, HygieneCfg } from '@terra-symposium/hygiene/core';

/*//////////////////////////////////////////////////
CONFIG
//////////////////////////////////////////////////*/

const PHASES = ['Format', 'Static hygiene', 'Tests', 'Framework / type checks', 'Build', 'Repository health'];

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

// @terra-test-source standards.hygiene.languages.run-checks
/**
 * Runs selected language profiles in Terra's fixed hygiene phase order.
 *
 * @param cfg Resolved repository configuration that selects source profiles, commands, and their working directory.
 * @param opts Whether profile-approved language formatters may write changes.
 */
export function runLangChecks(cfg: HygieneCfg, opts: Pick<CapabilityOpts, 'fix'>): void {
	const profiles = cfg.languageProfiles ?? [];
	for (const profile of profiles) if (!isLangProfileId(profile)) throw new Error(`Unknown language profile "${profile}". Available profiles: c, java, python.`);
	if (new Set(profiles).size !== profiles.length) throw new Error('languageProfiles must not contain duplicate profile names.');
	const resolution = resLangProfiles(cfg);
	for (const skipped of resolution.skipped) {
		if (capabilityCmdEnabled(cfg, skipped.name)) console.error(`${skipped.name} skipped: ${skipped.reason}.`);
	}
	for (const fail of resolution.failed) {
		if (!capabilityCmdEnabled(cfg, fail.name)) continue;
		process.exitCode = 1;
		console.error(`${fail.name} failed: ${fail.reason}.`);
	}
	const configured = new Map((cfg.hygieneCommands ?? []).map(c => [c.name, c]));
	const checks = resolution.checks.filter(c => capabilityCmdEnabled(cfg, c.name));
	const toolResults = new Map<string, ReturnType<typeof inspectLangProfileTool>>();
	const toolErr = (tool: NonNullable<(typeof checks)[number]['tool']>): string | undefined => {
		const key = JSON.stringify([tool.command, tool.versionArgs, tool.minimumVersion]);
		let result = toolResults.get(key);
		if (!result) {
			result = inspectLangProfileTool(tool, cfg.root);
			toolResults.set(key, result);
		}
		return result.error;
	};
	const reportFail = (name: string, msg: string): void => {
		process.exitCode = 1;
		console.error(`${name} failed: ${msg}`);
	};
	if (opts.fix) {
		for (const check of checks) {
			if (!check.autofix || configured.has(check.name) || !capabilityAutofixEnabled(cfg, check.autofix.name)) continue;
			if (check.tool) {
				const error = toolErr(check.tool);
				if (error) {
					reportFail(check.name, error);
					continue;
				}
			}
			const result = spawnSync(
				check.autofix.command,
				check.autofix.args.flatMap(a => (a === '{files}' ? check.files : [a])),
				{ cwd: cfg.root, stdio: 'inherit' },
			);
			if (result.error) reportFail(check.name, result.error.message);
			else if (result.status !== 0) reportFail(check.name, `${check.autofix.command} exited with status ${result.status ?? 1}`);
		}
	}
	for (const phase of PHASES) {
		for (const check of checks.filter(c => c.phase === phase)) {
			const override = configured.get(check.name);
			const cmd = override?.command ?? check.command;
			if (!override && check.tool) {
				const error = toolErr(check.tool);
				if (error) {
					reportFail(check.name, error);
					continue;
				}
			}
			const args = (override?.args ?? check.args).flatMap(a => {
				if (a === '{classes}') {
					const classes = [resolve(cfg.root, 'target/classes'), resolve(cfg.root, 'build/classes/java/main')].filter(p => existsSync(p) && statSync(p).isDirectory());
					return classes.length ? classes : ['{classes}'];
				}
				return [a];
			});
			if (args.includes('{classes}')) {
				reportFail(check.name, 'SpotBugs requires compiled Java classes; build first or configure a replacement command.');
				continue;
			}
			console.error(`Running ${check.name} (${phase})`);
			const result = spawnSync(cmd, args, { cwd: cfg.root, stdio: 'inherit' });
			if (result.error) reportFail(check.name, result.error.message);
			else if (result.status !== 0) reportFail(check.name, `${cmd} exited with status ${result.status ?? 1}`);
		}
	}
}
