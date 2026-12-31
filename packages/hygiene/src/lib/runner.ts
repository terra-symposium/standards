#!/usr/bin/env node

/**
 * packages/hygiene/src/lib/runner.ts
 * CLI boundary that loads configuration and coordinates repository hygiene checks.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import ts from 'typescript';
import { createHash } from 'node:crypto';
// prettier-ignore
import { accessibilityFindings, displayNameFindings, errBoundaryFindings, fixAccessibleNames, fixDisplayNames, fixErrBoundaries, mappedFormFieldsFindings, uiComponentRecommendations } from '@terra-symposium/hygiene/ui';
// prettier-ignore
import {
	aliasFindings,
	decScope,
	isCallbackDec,
	isProtectedFilename,
	isProtectedPath,
	isRenamableDec,
	namingFindings,
	parameterRenameCapturesDefault,
	renameDec,
	renameId,
} from '@terra-symposium/hygiene/naming';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { buildGitHubReport, fmtGitHubReport, hasGitHubAuth, hygieneNodeReporterOpts, writeHistReport } from '@terra-symposium/hygiene/reports';
import { checkImports, duplicateImportFindings, fixDuplicateImports, fixImportGroups, importGroupFindings } from '@terra-symposium/hygiene/imports';
import { collapseInlineIfs, collapseTypesAndObjects } from '@terra-symposium/hygiene/formatting';
import { normSectionCommentSpacing } from './comment-spacing.js';
// prettier-ignore
import { createHygieneAnalysis, hasGenSrcHeader, nonProgramSrcFiles, hygieneProgress, setHygieneProgressSuppressed, srcFiles, workingSrcFiles } from '@terra-symposium/hygiene/core';
// prettier-ignore
import { deadCodeEditsIntroduceTypeErrs, deadCodeTypeProgram, fixObjectForwarding, fixSingleUseDecs, objectForwardingFindings, singleUseFindings } from '@terra-symposium/hygiene/refactoring';
import { docSrcFile, docFindings, docCmdFindings, fixDocCmds } from '@terra-symposium/hygiene/documentation';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isBuiltin } from 'node:module';
import { tmpdir } from 'node:os';
import {
	fixRegexDedup,
	fixRepeatedClasses,
	nonNativeArchitectureFindings,
	cssArchitectureFindings,
	performancePatternFindings,
	regexFindings,
	repeatedClassFindings,
	runTailwindCanonical,
	uiPatternFindings,
} from '@terra-symposium/hygiene/patterns';
import { inspectLangProfileTool, isLangProfileId, resLangProfiles } from '@terra-symposium/hygiene/languages';
import { securityFindings } from '@terra-symposium/hygiene/security';
import { spawnSync } from 'node:child_process';

// COMPONENTS
import { Worker } from 'node:worker_threads';

// DATA
import { HYGIENE_CHECK_NAMES } from '@terra-symposium/hygiene/core';
import { LANG_CAPABILITIES } from '@terra-symposium/hygiene/languages';
import { PROTECTED_IDS } from '@terra-symposium/hygiene/naming';

// TYPES
import type { Dirent } from 'node:fs';
import type { GitHubReport } from '@terra-symposium/hygiene/reports';
import type { LangProfileTool, LangHygienePhase, ResolvedLangCheck, SkippedLangCheck } from '@terra-symposium/hygiene/languages';
import type { HygieneAnalysis, HygieneAutofixName, HygieneCfg, HygieneCheckName, HygieneOpts } from '@terra-symposium/hygiene/core';

/*//////////////////////////////////////////////////
TYPES
//////////////////////////////////////////////////*/

/**
 * Stable, artifact-safe summary of a single CLI invocation.
 */
export type HygieneJsonReport = {
	schemaVersion: 1;
	generatedAt: string;
	command: string;
	scope: 'all' | 'changed';
	checks: {
		name: string;
		status: 'passed' | 'findings' | 'failed' | 'skipped' | 'not-applicable';
		findings: number;
		reason?: string;
	}[];
	capabilities: {
		language: string;
		kind: 'check' | 'autofix';
		name: string;
		status: 'supported' | 'not-applicable';
		provider: string;
		reason?: string;
	}[];
	github?: GitHubReport;
};

/**
 * Normalized shape for one configured Hygiene command.
 */
type HygieneInvocation = NonNullable<HygieneCfg['hygieneCommands']>[number] & {
	phase?: LangHygienePhase;
	profileId?: string;
	profileTool?: LangProfileTool;
	hygieneChecks?: HygieneCheckName[];
};

/**
 * Fixed phase assigned to a selected Hygiene command.
 */
type HygienePhase = LangHygienePhase;

/**
 * Workspace package metadata used only to identify a selected package script.
 */
type WorkspaceManifest = {
	directory: string;
	name?: string;
	scripts: Record<string, unknown>;
};

/**
 * Shared finding shapes rendered by the generic source-check reporter.
 */
type GenericFinding =
	| { file?: string; message: string }
	| {
			file: string;
			line: number;
			column: number;
			element: string;
			message: string;
			fixable: boolean;
	  }
	| {
			file: string;
			line: number;
			column: number;
			component: string;
			recommendation: string;
	  }
	| {
			file: string;
			line: number;
			column: number;
			method: string;
			receiver: string;
			recommendation: string;
	  }
	| { file: string; line: number; cmd: string; recommendation: string }
	| { value: string; count: number; locations: string[] }
	| { source: string; count: number; locations: string[] }
	| { file: string; pattern: string; recommendation: string }
	| {
			file: string;
			line: number;
			column: number;
			controls: number;
			reason: string;
	  };

/**
 * One file's parsed ESLint messages used by the dead-code coordinator.
 */
type EslintReport = {
	filePath: string;
	messages: Array<{
		ruleId?: string;
		line: number;
		column: number;
		message?: string;
	}>;
};

/**
 * A safe-to-fix or manual-review result from a dead-code detector.
 */
type DeadCodeFinding = {
	rule: string;
	file: string;
	line: number;
	name: string;
	severity: 'error';
	autofixable: boolean;
	reason: string;
	agentAction: string;
};

/**
 * One source-file record in Knip's machine-readable issue inventory.
 */
type KnipIssue = { file: string; [kind: string]: unknown };

const BPLAYWRIGHT_B_U_REGEX = /\bplaywright\b/u;

/*//////////////////////////////////////////////////
REGEX
//////////////////////////////////////////////////*/

const NON_WORKSPACE_DIRS = new Set(['.git', '.next', '.nuxt', '.turbo', '.vercel', '.vite', '.astro', 'build', 'coverage', 'dist', 'node_modules', 'out', 'target', 'vendor']);

const R_N_REGEX = /\r?\n/;
const SHARED_REGEX = /\/\*|\/\//;

const CJS_JS_JSX_MJS_TS_TSX_REGEX = /\.(?:cjs|js|jsx|mjs|ts|tsx)$/;
/**
 * Matches hyphens when normalizing source-derived names.
 *
 * @return A fresh regular expression for matching hyphens.
 */
const G_REGEX = () => /-/g;
const C_M_JS_TS_REGEX = /\.(?:c|m)?(?:js|ts)$/;
const CLI_CMDS = new Set([
	'hygiene',
	'history',
	'hygiene:all',
	'hygiene:baseline',
	'document',
	'maintain',
	'format',
	'naming',
	'domain',
	'single-use',
	'dead-code',
	'security',
	'repeated-classes',
	'tailwind-canonical',
	'regex-dedup',
	'ui-patterns',
	'ui-recommendations',
	'mapped-form-fields',
	'non-native-architecture',
	'css-architecture',
	'error-boundaries',
	'imports',
	'aliases',
	'forwarding',
	'documentation',
	'github',
	'lint',
	'knip',
	'types',
]);
const CLI_FLAGS = new Set([
	'--all',
	'--warn',
	'--fix',
	'--safe-fix',
	'--strict',
	'--skip-commands',
	'--skip-recommendations',
	'--help',
	'-h',
	'--version',
	'-v',
	'--report-json',
	'--branch',
	'--base-sha',
	'--repository',
]);
const TOOL_OUTPUT_MAX_BUFFER = 64 * 1024 * 1024;
const ESLINT_CFG_NAMES = ['eslint.config.js', 'eslint.config.mjs', 'eslint.config.cjs', 'eslint.config.ts', 'eslint.config.mts', 'eslint.config.cts'];

/**
 * Finds the repository ESLint config, preferring the centralized config directory.
 *
 * @param root Repository root to search first.
 * @param cfgRoot Directory containing centralized tool configuration.
 *
 * @return Absolute config path or undefined when no flat config exists.
 */
function findEslintCfg(root: string, cfgRoot = resolve(root, 'config')): string | undefined {
	return [...ESLINT_CFG_NAMES.map(n => resolve(cfgRoot, n)), ...ESLINT_CFG_NAMES.map(n => resolve(root, n))].find(p => existsSync(p));
}

/**
 * Resolves Node's source type from an explicit extension or the nearest package boundary.
 *
 * @param root Repository root containing the source file.
 * @param file Absolute source path.
 *
 * @return Whether the file uses CommonJS semantics.
 */
function isCommonJsSrc(root: string, file: string): boolean {
	const ext = extname(file);
	if (ext === '.cjs' || ext === '.cts') return true;
	if (ext === '.mjs' || ext === '.mts') return false;
	let scope = dirname(file);
	while (true) {
		const relativeScope = relative(root, scope);
		if (isAbsolute(relativeScope) || relativeScope === '..' || relativeScope.startsWith(`..${sep}`)) break;
		const manifest = join(scope, 'package.json');
		if (existsSync(manifest)) return (JSON.parse(readFileSync(manifest, 'utf8')) as { type?: unknown }).type !== 'module';
		if (scope === root) break;
		scope = dirname(scope);
	}
	return true;
}

/**
 * Escapes one repository-relative source path for a flat ESLint files pattern.
 *
 * @param root Repository root used to produce the pattern.
 * @param file Absolute source path.
 *
 * @return Exact escaped ESLint pattern for the source file.
 */
function eslintFilePattern(root: string, file: string): string {
	return [...relative(root, file).split(sep).join('/')].map(c => (ESLINT_GLOB_SPECIALS.has(c) ? `\\${c}` : c)).join('');
}

/**
 * Resolves the configured TypeScript project, preferring `configRoot/tsconfig.json` over the root fallback.
 *
 * @param cfg hygiene configuration containing repository paths.
 *
 * @return Absolute TypeScript configuration path.
 */
function projectTsconfig(cfg: HygieneCfg): string {
	if (cfg.tsconfig) return resolve(cfg.root, cfg.tsconfig);
	const candidates = [resolve(cfg.configRoot ?? resolve(cfg.root, 'config'), 'tsconfig.json'), resolve(cfg.root, 'tsconfig.json')];
	return candidates.find(p => existsSync(p)) ?? candidates[0]!;
}
const ESLINT_API_FALLBACK = 78;
const FOCUSED_ESLINT_FALLBACK = 'HYGIENE_FOCUSED_ESLINT_UNAVAILABLE';
const ESLINT_GLOB_SPECIALS = new Set(['*', '?', '[', ']', '{', '}', '(', ')', '!', '\\']);

let reportStages: Map<string, HygieneJsonReport['checks'][number]> | undefined;
let reportStageName: string | undefined;
let reportGitHubData: GitHubReport | undefined;
let outputPhase: string | undefined;
let hygieneCheckName: string | undefined;
let hygieneDetails: string[] = [];
let hygieneSpinner: { worker: Worker; state: Int32Array } | undefined;

const C_M_JS_TS_X_REGEX = /\.(?:c|m)?(?:js|ts)x?$/;
const C_M_JS_TS_X_CLASS_2 = /\.(?:(?:c|m)?(?:js|ts)x?)$/;
export type { HygieneAutofixName, HygieneCfg, HygieneCheckName, HygieneAnalysis, HygieneOpts } from '@terra-symposium/hygiene/core';
const WORKSPACE_MANIFESTS = new Map<string, WorkspaceManifest[]>();
// hygiene-ignore single-use -- Compile the ANSI escape matcher once for repeated process output cleanup.
const ANSI_ESCAPE = new RegExp(`${String.fromCharCode(27)}\\[[0-?]*[ -/]*[@-~]`, 'g');

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

/**
 * Checks whether a built-in hygiene check is enabled by configuration.
 *
 * @param cfg hygiene configuration containing check toggles.
 * @param check Built-in check name to query.
 *
 * @return `true` unless the check is explicitly disabled.
 */
export function hygieneCheckEnabled(cfg: HygieneCfg, check: HygieneCheckName): boolean {
	if (check === 'error-boundaries') return true;
	if (check === 'accessibility' || check === 'display-name' || check === 'documented-cmds') return cfg.enabledChecks?.[check] === true;
	return cfg.enabledChecks?.[check] !== false;
}

/**
 * Determines whether a check may apply its configured autofix for the current CLI invocation.
 *
 * @param cfg hygiene configuration containing autofix toggles.
 * @param check Autofix-capable check name to query.
 * @param cliFix Whether the invocation allows writes.
 *
 * @return `true` when both the invocation and configuration permit autofix.
 */
export function hygieneAutofixEnabled(cfg: HygieneCfg, check: HygieneAutofixName, cliFix = true): boolean {
	if (check === 'errorBoundaries') return cliFix;
	return cliFix && cfg.autofix?.[check] !== false;
}

/**
 * Checks whether a configured repository command is enabled.
 *
 * @param cfg hygiene configuration containing command toggles.
 * @param name Configured command name to query.
 *
 * @return `true` when command checks and this command are enabled.
 */
export function hygieneCmdEnabled(cfg: HygieneCfg, name: string): boolean {
	return hygieneCheckEnabled(cfg, 'command') && cfg.enabledCommands?.[name] !== false;
}

/**
 * Checks whether a configured recommendation command is enabled.
 *
 * @param cfg hygiene configuration containing recommendation toggles.
 * @param name Recommendation name to query.
 *
 * @return `true` when recommendations and this recommendation are enabled.
 */
export function hygieneRecommendationEnabled(cfg: HygieneCfg, name: string): boolean {
	return hygieneCheckEnabled(cfg, 'recommend') && cfg.enabledRecommendations?.[name] !== false;
}

/**
 * Loads and normalizes a hygiene configuration file relative to its project root.
 *
 * @param file Configuration path; defaults to `hygiene.json` in the current directory.
 *
 * @return Normalized hygiene configuration with absolute repository paths.
 */
// hygiene-ignore single-use -- Keep config selection in one documented function for the CLI contract.
function loadHygieneCfg(file?: string): HygieneCfg {
	const defaultCfg = resolve(process.cwd(), 'hygiene.json');
	const path = resolve(file ?? (existsSync(defaultCfg) ? defaultCfg : resolve(process.cwd(), 'config/hygiene.json')));
	const raw = JSON.parse(readFileSync(path, 'utf8')) as Omit<HygieneCfg, 'root' | 'configRoot'> & { root?: string; configRoot?: string };
	const cfgDir = dirname(path);
	const implicitCfgRoot = basename(cfgDir) === 'config' ? dirname(cfgDir) : cfgDir;
	const root = raw.root ? resolve(implicitCfgRoot, raw.root) : implicitCfgRoot;
	return createHygieneCfg({
		...raw,
		root,
		configRoot: raw.configRoot ? resolve(root, raw.configRoot) : cfgDir === implicitCfgRoot ? resolve(root, 'config') : cfgDir,
	});
}

/**
 * Applies defaults and resolves repository-relative paths in a hygiene configuration.
 *
 * @param cfg Raw or partially normalized hygiene configuration.
 *
 * @return Configuration ready for hygiene checks and subprocess execution.
 */
export function createHygieneCfg(cfg: HygieneCfg): HygieneCfg {
	const root = resolve(cfg.root);
	const unknownChecks = Object.keys(cfg.enabledChecks ?? {}).filter(c => !HYGIENE_CHECK_NAMES.includes(c as HygieneCheckName));
	if (unknownChecks.length) throw new Error(`Unknown hygiene check${unknownChecks.length === 1 ? '' : 's'}: ${unknownChecks.join(', ')}. Available checks: ${HYGIENE_CHECK_NAMES.join(', ')}.`);
	const langProfiles = cfg.languageProfiles ?? [];
	if (!Array.isArray(langProfiles)) throw new Error('languageProfiles must be an array of profile names.');
	for (const profile of langProfiles) {
		if (typeof profile !== 'string' || !isLangProfileId(profile)) throw new Error(`Unknown language profile "${profile}". Available profiles: c, java, python.`);
	}
	if (new Set(langProfiles).size !== langProfiles.length) throw new Error('languageProfiles must not contain duplicate profile names.');
	return {
		...cfg,
		extensions: cfg.cssArchitecture && cfg.enabledChecks?.['css-architecture'] !== false ? [...new Set([...cfg.extensions, '.css'])] : cfg.extensions,
		languageProfiles: langProfiles,
		renameExports: cfg.renameExports ?? false,
		root,
		configRoot: resolve(root, cfg.configRoot ?? 'config'),
		sourceRoots: cfg.sourceRoots.map(p => resolve(root, p)),
		includeRoots: (cfg.includeRoots ?? []).map(p => resolve(root, p)),
		skippedDirectories: cfg.skippedDirectories ?? [],
		skippedFiles: (cfg.skippedFiles ?? []).map(p => resolve(root, p)),
		singleUse: cfg.singleUse
			? {
					...cfg.singleUse,
					skippedDirectories: cfg.singleUse.skippedDirectories ?? [],
				}
			: undefined,
		aliases: cfg.aliases ?? {},
		protectedIdentifiers: cfg.protectedIdentifiers ?? [],
		protectedPathParts: cfg.protectedPathParts ?? [],
		protectedFilenames: cfg.protectedFilenames ?? [],
		lintRoots: (cfg.lintRoots ?? []).map(p => resolve(root, p)),
		typecheckRoots: (cfg.typecheckRoots ?? []).map(p => resolve(root, p)),
		typecheckCommand: cfg.typecheckCommand,
	};
}

/**
 * Resolves a configured tool name to a repository-local executable when available.
 *
 * @param cfg hygiene configuration defining the repository root.
 * @param cfgd Explicit tool path or executable name.
 * @param fallback Default executable name when no tool is configured.
 *
 * @return Executable path or name suitable for spawning.
 */
function toolPath(cfg: HygieneCfg, cfgd: string | undefined, fallback: string): string {
	if (cfgd && (cfgd.includes('/') || cfgd.includes('\\'))) return isAbsolute(cfgd) ? cfgd : resolve(cfg.root, cfgd);
	const executable = cfgd ?? fallback;
	const local = resolve(cfg.root, 'node_modules', '.bin', executable);
	return existsSync(local) ? local : executable;
}

// hygiene-ignore single-use -- Keep the documented canUseLocalEslintApi declaration so its parameter and return contract remains attached.
/**
 * Checks whether a configured ESLint executable resolves to the repository's package installation.
 *
 * @param cfg hygiene configuration containing the repository and tool roots.
 *
 * @return Whether the local ESLint API can preserve the configured tool.
 */
function canUseLocalEslintApi(cfg: HygieneCfg): boolean {
	const configured = cfg.tools?.eslint;
	if (configured === undefined || configured === 'eslint') return true;
	return [resolve(cfg.root, 'node_modules', '.bin', 'eslint'), resolve(cfg.configRoot ?? resolve(cfg.root, 'config'), 'node_modules', '.bin', 'eslint')].includes(resolve(cfg.root, configured));
}

/**
 * Formats one check identifier for terminal output.
 *
 * @param name Internal hygiene check identifier.
 *
 * @return Readable check name.
 */
function hygieneLabel(name: string): string {
	const key = name.replace(/^(?:command|recommendation):/u, '').replace(/^dead-code\//u, '');
	const labels: Record<string, string> = {
		accessibility: 'Accessibility',
		aliases: 'Aliases',
		'dead-code': 'Dead Code',
		documentation: 'Documentation',
		'documented-cmds': 'Documented Commands',
		forwarding: 'Forwarding',
		'performance-patterns': 'Performance Patterns',
		'repeated-classes': 'Repeated Classes',
		'regex-dedup': 'Regex Dedup',
		'source-analysis': 'Source Analysis',
		'tailwind-canonical': 'Tailwind Canonical',
		typecheck: 'Typecheck',
		'ui-patterns': 'UI Patterns',
		'ui-recommendations': 'UI Recommendations',
		'non-native-architecture': 'Non-native Architecture',
		'css-architecture': 'CSS Architecture',
		'error-boundaries': 'React Error Boundaries',
	};
	if (labels[key]) return labels[key];
	return key.replace(/(^|[-/\s])([a-z])/gu, (_match, s: string, l: string) => `${s === '-' || s === '/' ? ' ' : s}${l.toUpperCase()}`).replace(/\bEslint\b/gu, 'ESLint');
}

/**
 * Starts the spinner and records the active check for a full hygiene run.
 *
 * @param name Internal hygiene check identifier.
 * @param detail Human-readable description for non-full output.
 *
 * @return Nothing; full output starts the check's terminal spinner.
 */
function hygieneHeader(name: string, detail: string): void {
	if (reportStages) {
		reportStageName = name;
		reportStages.set(name, { name, status: 'passed', findings: 0 });
	}
	if (outputPhase) {
		if (outputPhase === 'PREPARING SAFE FIXES' || name.includes('/')) return;
		hygieneCheckName = hygieneLabel(name);
		hygieneDetails = [];
		startHygieneSpinner(hygieneCheckName);
		return;
	}
	console.error(`\n=== ${name} ===`);
	console.error(detail);
}

/**
 * Reports whether a named hygiene check completed cleanly or found issues.
 *
 * @param name Check identifier used by the hygiene runner.
 * @param findings Number of findings produced by the check.
 *
 * @return Nothing; a concise completion line is written to standard error.
 */
function printCheckStatus(name: string, findings: number): void {
	if (!outputPhase || outputPhase === 'PREPARING SAFE FIXES') return;
	stopHygieneSpinner();
	console.error(`  ${findings ? '✗' : '✓'} ${hygieneLabel(name)}`);
	printHygieneDetails();
}

/**
 * Ends a skipped check's spinner and writes its status.
 *
 * @param name Internal hygiene check identifier.
 *
 * @return Nothing; the skipped status is written to standard error.
 */
function printSkippedCheckStatus(name: string): void {
	if (!outputPhase || outputPhase === 'PREPARING SAFE FIXES') return;
	stopHygieneSpinner();
	console.error(`  ↷ ${hygieneLabel(name)}`);
	printHygieneDetails();
}

/**
 * Starts a terminal spinner outside the blocked main JavaScript thread.
 *
 * @param label Readable check name shown in the terminal.
 *
 * @return Nothing; interactive terminals receive animated frames.
 */
function startHygieneSpinner(label: string): void {
	if (!process.stderr.isTTY) {
		console.error(`  ⠋ ${label}`);
		return;
	}
	const state = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT * 3));
	const worker = new Worker(new URL('./spinner-worker.js', import.meta.url), {
		workerData: { label, sharedBuffer: state.buffer },
	});
	worker.unref();
	if (Atomics.wait(state, 1, 0, 1000) === 'timed-out') {
		void worker.terminate();
		console.error(`  ⠋ ${label}`);
		return;
	}
	hygieneSpinner = { worker, state };
}

/**
 * Stops the active spinner and clears its terminal line.
 *
 * @return Nothing; the check status can be written on a clean line.
 */
function stopHygieneSpinner(): void {
	const spinner = hygieneSpinner;
	if (!spinner) return;
	hygieneSpinner = undefined;
	Atomics.store(spinner.state, 0, 1);
	Atomics.notify(spinner.state, 0);
	if (Atomics.wait(spinner.state, 2, 0, 1000) === 'timed-out') void spinner.worker.terminate();
}

/**
 * Buffers one diagnostic as a bullet under the active hygiene check.
 *
 * @param detail Diagnostic text to show below the check status.
 *
 * @return Nothing; text is buffered during a full hygiene run.
 */
function recordHygieneDetail(detail: string): void {
	if (!outputPhase) {
		for (const line of compactOutput(detail)) console.error(`  ${line}`);
		return;
	}
	if (!hygieneCheckName) hygieneCheckName = 'Hygiene Runner';
	hygieneDetails.push(...compactOutput(detail).map(l => `    - ${l.trim().replace(/^[-•]\s*/u, '')}`));
}

/**
 * Prints and clears the active check's buffered diagnostic bullets.
 *
 * @return Nothing; buffered details are written to standard error.
 */
function printHygieneDetails(): void {
	for (const detail of hygieneDetails) console.error(detail);
	hygieneDetails = [];
	hygieneCheckName = undefined;
}

/**
 * Records one failed check and keeps its complete diagnostic under that check.
 *
 * @param name Check identifier used by the hygiene runner.
 * @param err Error thrown by the check.
 */
function recordHygieneFail(name: string, err: unknown): void {
	const detail = err instanceof Error ? err.message : String(err);
	const stage = reportStages?.get(name);
	if (stage) stage.status = 'failed';
	process.exitCode = 1;
	if (outputPhase) {
		if (!hygieneCheckName) {
			hygieneCheckName = hygieneLabel(name);
			startHygieneSpinner(hygieneCheckName);
		}
		recordHygieneDetail(detail);
	} else console.error(`${hygieneLabel(name)}: ${detail}`);
}

/**
 * Runs an independent action and records its error without interrupting later checks.
 *
 * @param name Check identifier used if the action throws.
 * @param action Check action to run.
 *
 * @return Whether the action completed without throwing.
 */
function continueAfterFail(name: string, action: () => void): boolean {
	try {
		action();
		return true;
	} catch (err) {
		recordHygieneFail(name, err);
		printCheckStatus(name, 1);
		return false;
	}
}

/**
 * Starts one fixed output phase for the full hygiene command.
 *
 * @param phase Phase heading owned by the Hygiene runner.
 *
 * @return Nothing; the heading is written once before the phase checks.
 */
function beginHygienePhase(phase: HygienePhase): void {
	outputPhase = phase;
	console.error(`\n${phase.toUpperCase()}`);
}

/**
 * Finds package manifests once so filtered workspace scripts can be classified.
 *
 * @param root Repository root whose package scripts are selected.
 *
 * @return Workspace package manifests outside generated and dependency directories.
 */
function workspaceManifests(root: string): WorkspaceManifest[] {
	const cached = WORKSPACE_MANIFESTS.get(root);
	if (cached) return cached;
	const manifests: WorkspaceManifest[] = [];
	/**
	 * Recursively discovers package manifests while skipping generated directories.
	 *
	 * @param dir Directory whose package manifests are being discovered.
	 */
	const visit = (dir: string): void => {
		let entries: Dirent[];
		try {
			entries = readdirSync(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			const path = resolve(dir, entry.name);
			if (entry.isDirectory()) {
				if (!NON_WORKSPACE_DIRS.has(entry.name) && !entry.name.startsWith('.')) visit(path);
				continue;
			}
			if (entry.name !== 'package.json' || !entry.isFile()) continue;
			try {
				const pkg = JSON.parse(readFileSync(path, 'utf8')) as {
					name?: unknown;
					scripts?: Record<string, unknown>;
				};
				manifests.push({
					directory: dir,
					...(typeof pkg.name === 'string' ? { name: pkg.name } : {}),
					scripts: pkg.scripts ?? {},
				});
			} catch {
				continue;
			}
		}
	};
	visit(root);
	WORKSPACE_MANIFESTS.set(root, manifests);
	return manifests;
}

/**
 * Finds the selected package script name without treating option values as check names.
 *
 * @param check Configured command whose arguments may select a package script.
 *
 * @return Script name for `run`, `run-script`, or a direct package-manager script command.
 */
function scriptNameForInvocation(check: HygieneInvocation): string {
	const args = check.args ?? [];
	const runIdx = args.findIndex(a => a === 'run' || a === 'run-script');
	if (runIdx >= 0) return args[runIdx + 1] ?? '';
	if (!/^(?:pnpm|npm|yarn|bun)(?:\.cmd)?$/iu.test(basename(check.command))) return '';
	for (let idx = 0; idx < args.length; idx++) {
		const arg = args[idx]!;
		if (arg === '--filter') {
			idx++;
			continue;
		}
		if (arg.startsWith('--')) {
			if (arg === '--workspace-concurrency' || arg === '--reporter' || arg === '--dir') idx++;
			continue;
		}
		if (arg.startsWith('-')) continue;
		return arg;
	}
	return '';
}

/**
 * Matches an exact workspace name or a simple repository-relative package filter.
 *
 * @param root Repository root that owns workspace package paths.
 * @param selector Package name or path expression following `--filter`.
 * @param manifest Candidate workspace package metadata.
 *
 * @return Whether the selector can be matched to this package without guessing.
 */
function matchesWorkspaceFilter(root: string, selector: string, manifest: WorkspaceManifest): boolean {
	const packageSelector = selector.replace(/^\.\.\./u, '').replace(/\.\.\.$/u, '');
	if (!(packageSelector.startsWith('.') || (!packageSelector.startsWith('@') && packageSelector.includes('/')))) return manifest.name === packageSelector;
	const packagePath = resolve(root, packageSelector.replace(/^\.\//u, '').replace(/\*.*$/u, '').replace(/\/$/u, '') || '.');
	if (!/[*?{[]/u.test(packageSelector)) return manifest.directory === packagePath;
	const relativePackage = relative(packagePath, manifest.directory);
	if (relativePackage === '..' || relativePackage.startsWith(`..${sep}`) || isAbsolute(relativePackage)) return false;
	if (packageSelector.includes('**')) return true;
	return !relativePackage.includes(sep);
}

/**
 * Reads one display string for the command and its selected package script.
 *
 * @param cfg hygiene configuration containing the repository root.
 * @param check Configured command to describe.
 *
 * @return Lowercase command and script text; free-form argument values are excluded.
 */
function invocationText(cfg: HygieneCfg, check: HygieneInvocation): string {
	return `${check.name} ${check.command} ${scriptNameForInvocation(check)} ${(function scriptsForInvocation(cfg: HygieneCfg, check: HygieneInvocation): string[] {
		const scriptName = scriptNameForInvocation(check);
		if (!scriptName) return [];
		const selectors = (function workspaceFilters(check: HygieneInvocation): string[] {
			const args = check.args ?? [];
			const selectors: string[] = [];
			for (let idx = 0; idx < args.length; idx++) {
				const arg = args[idx]!;
				if (arg === '--filter' && args[idx + 1]) selectors.push(args[++idx]!);
				else if (arg.startsWith('--filter=')) selectors.push(arg.slice('--filter='.length));
			}
			return selectors;
		})(check);
		return (
			selectors.length ? workspaceManifests(cfg.root).filter(m => selectors.some(s => matchesWorkspaceFilter(cfg.root, s, m))) : workspaceManifests(cfg.root).filter(m => m.directory === cfg.root)
		)
			.map(m => m.scripts[scriptName])
			.filter((s): s is string => typeof s === 'string');
	})(cfg, check).join(' ')}`.toLowerCase();
}

/**
 * Assigns a configured command to the fixed runner phase order.
 *
 * @param cfg hygiene configuration containing repository commands.
 * @param check Configured command to classify.
 *
 * @return The output and execution phase selected by Terra Hygiene.
 */
function phaseForInvocation(cfg: HygieneCfg, check: HygieneInvocation): HygienePhase {
	if (check.phase) return check.phase;
	const text = invocationText(cfg, check);
	if (
		(function isTestInvocation(cfg: HygieneCfg, check: HygieneInvocation): boolean {
			return (
				testRunner(cfg, check) !== 'unknown' ||
				/\b(?:test|tests|spec|specs|playwright|vitest|jest|mocha|e2e|contract|integration)\b/u.test(invocationText(cfg, check)) ||
				(check.args ?? []).some(a => a === '--test' || a.startsWith('--test='))
			);
		})(cfg, check)
	)
		return 'Tests';
	if (/\b(?:format|prettier)\b/u.test(text)) return 'Format';
	if (/\b(?:typecheck|type-check|types|tsc|astro\s+check)\b/u.test(text)) return 'Framework / type checks';
	if (/\b(?:build|compile|bundle)\b/u.test(text)) return 'Build';
	if (/\b(?:github|diff|repository-health|repo-health)\b/u.test(text)) return 'Repository health';
	return 'Static hygiene';
}

/**
 * Identifies the runner family for configured test-command reporting.
 *
 * @param cfg hygiene configuration containing repository commands.
 * @param check Configured test command to classify.
 *
 * @return Node, Playwright, or unknown when the runner cannot be inferred safely.
 */
function testRunner(cfg: HygieneCfg, check: HygieneInvocation): 'node' | 'playwright' | 'unknown' {
	const text = invocationText(cfg, check);
	const args = check.args ?? [];
	if (BPLAYWRIGHT_B_U_REGEX.test(text) || /\bplaywright\b/iu.test(args.join(' '))) return 'playwright';
	if (
		(/^(?:node|node\.exe)$/iu.test(basename(check.command)) && (args.some(a => a === '--test' || a.startsWith('--test=')) || args.some(a => /\.(?:mjs|cjs)$/iu.test(a)))) ||
		/\bworkspace-test-runner\.js\b/u.test(text) ||
		/\bnode\s+[^\n]*--test\b/u.test(text) ||
		/\bpnpm\s+-r\s+test\b/u.test(text)
	)
		return 'node';
	return 'unknown';
}

/**
 * Converts tool output into compact single-line messages without terminal control codes.
 *
 * @param val Raw child-process output.
 *
 * @return Output lines with ANSI codes removed and whitespace normalized.
 */
function compactOutput(val: string): string[] {
	return val
		.replace(ANSI_ESCAPE, '')
		.split(R_N_REGEX)
		.map(l => l.replace(/\s+/g, ' ').trim())
		.filter(Boolean);
}

/**
 * Prints one-line output emitted by a hygiene subprocess.
 *
 * @param val Raw child-process output.
 *
 * @return Nothing; each non-empty output line is printed once.
 */
function printChildOutput(val: string | Buffer | null | undefined): void {
	if (!val) return;
	for (const line of compactOutput(val.toString())) console.error(`  ${line}`);
}

/**
 * Runs one subprocess from the configured repository root and returns its exit status.
 *
 * @param cfg hygiene configuration defining the subprocess working directory.
 * @param cmd Executable path or command name.
 * @param args Arguments passed to the executable.
 * @param opts Optional output policy; successful output can be suppressed for autofix passes.
 *
 * @return Child-process exit status, or `1` when spawning fails without a status.
 */
function run(cfg: HygieneCfg, cmd: string, args: string[], opts: { quietSuccess?: boolean } = {}): number {
	const result = spawnSync(cmd, args, {
		cwd: cfg.root,
		stdio: ['inherit', 'pipe', 'pipe'],
		env: process.env,
		maxBuffer: TOOL_OUTPUT_MAX_BUFFER,
	});
	const status = result.status ?? 1;
	if (result.status && reportStages && reportStageName) {
		const stage = reportStages.get(reportStageName);
		if (stage) stage.status = 'failed';
	}
	if (outputPhase && status) {
		const output = [...compactOutput(result.stdout?.toString() ?? ''), ...compactOutput(result.stderr?.toString() ?? '')];
		recordHygieneDetail(`${basename(cmd)} failed (exit ${status})`);
		for (const line of output) recordHygieneDetail(line);
	} else if (!outputPhase && (!opts.quietSuccess || status)) {
		printChildOutput(result.stdout);
		printChildOutput(result.stderr);
	}
	if (result.error) {
		const msg = `${cmd} failed: ${result.error.message}`;
		if (outputPhase) recordHygieneDetail(msg);
		else console.error(`  ${msg}`);
	}
	return status;
}

/**
 * Runs one selected test command with shared case reporting when its runner is known.
 *
 * @param cfg hygiene configuration defining the repository root.
 * @param check Test command selected by hygiene.json.
 *
 * @return Exit status and captured output for this check's detail list.
 */
function runTestSuite(cfg: HygieneCfg, check: HygieneInvocation): { status: number; output: string[] } {
	const runner = testRunner(cfg, check);
	const args = [...(check.args ?? [])];
	const env = { ...process.env };
	if (runner === 'node') {
		env.NODE_OPTIONS = hygieneNodeReporterOpts(env.NODE_OPTIONS, new URL('./node-reporter.js', import.meta.url).href);
		env.HYGIENE_NODE_REPORTER_OWNER = '1';
		args.splice(
			0,
			args.length,
			...(function withoutNodeReporterArgs(args: string[]): string[] {
				const retained: string[] = [];
				for (let idx = 0; idx < args.length; idx++) {
					const arg = args[idx]!;
					if (arg === '--test-reporter' || arg === '--test-reporter-destination') {
						idx++;
						continue;
					}
					if (arg.startsWith('--test-reporter=') || arg.startsWith('--test-reporter-destination=')) continue;
					retained.push(arg);
				}
				return retained;
			})(args),
		);
	} else if (runner === 'playwright') {
		const reporterArg = `--reporter=${resolve(dirname(fileURLToPath(import.meta.url)), 'playwright-reporter.js')}`;
		const selectedArgs: string[] = [];
		for (let idx = 0; idx < args.length; idx++) {
			const arg = args[idx]!;
			if (arg === '--reporter') {
				idx++;
				continue;
			}
			if (!arg.startsWith('--reporter=')) selectedArgs.push(arg);
		}
		args.splice(0, args.length, ...selectedArgs);
		if (/\b(?:pnpm|npm|yarn)\b/u.test(check.command) && args.some(a => a === 'run' || a === 'run-script')) {
			if (!args.includes('--')) args.push('--');
			args.push(reporterArg);
		} else {
			const separator = args.indexOf('--');
			if (separator < 0) args.push(reporterArg);
			else args.splice(separator, 0, reporterArg);
		}
	}
	hygieneHeader(`command:${check.name}`, '');
	let status = 1;
	let output: string[] = [];
	try {
		const result = spawnSync(check.command, args, {
			cwd: cfg.root,
			stdio: ['inherit', 'pipe', 'pipe'],
			env,
			maxBuffer: TOOL_OUTPUT_MAX_BUFFER,
		});
		output = [...compactOutput(result.stdout?.toString() ?? ''), ...compactOutput(result.stderr?.toString() ?? '')];
		if (result.error) output.push(result.error.message);
		status = result.status ?? 1;
	} catch (err) {
		output.push(err instanceof Error ? err.message : String(err));
	}
	if (reportStages && reportStageName) {
		const stage = reportStages.get(reportStageName);
		if (stage && status) stage.status = 'failed';
	}
	if (status) {
		process.exitCode = 1;
		if (outputPhase) {
			recordHygieneDetail(`Command failed (exit ${status})`);
			for (const line of output) recordHygieneDetail(line);
		} else for (const line of output) console.error(`  ${line}`);
	} else if (!outputPhase) for (const line of output) console.error(`  ${line}`);
	printCheckStatus(check.name, status ? 1 : 0);
	return { status, output };
}

// hygiene-ignore single-use -- Keep the documented runHygienePhase declaration so its parameter and return contract remains attached.
/**
 * Runs configured and profile-provided checks assigned to one fixed phase.
 *
 * @param cfg hygiene configuration containing the repository root and command toggles.
 * @param phase Fixed Hygiene runner phase to execute.
 * @param profileChecks Native profile checks resolved for this full hygiene run.
 * @param toolResults Cached native-tool version probes shared across profile checks.
 *
 * @return Number of commands that failed in this phase.
 */
function runHygienePhase(cfg: HygieneCfg, phase: HygienePhase, profileChecks: ResolvedLangCheck[], toolResults: Map<string, ReturnType<typeof inspectLangProfileTool>>): number {
	const cmds = (function hygieneInvocations(cfg: HygieneCfg, profileChecks: ResolvedLangCheck[]): HygieneInvocation[] {
		const configured = cfg.hygieneCommands ?? [];
		const profileNames = new Set(profileChecks.map(c => c.name));
		const configuredByName = new Map(configured.map(c => [c.name, c]));
		return [
			...profileChecks.map((c): HygieneInvocation => {
				const override = configuredByName.get(c.name);
				return override
					? {
							...override,
							phase: c.phase,
							profileId: c.profileId,
							hygieneChecks: c.hygieneChecks,
						}
					: {
							name: c.name,
							command: c.command,
							args: c.args,
							phase: c.phase,
							profileId: c.profileId,
							profileTool: c.tool,
							hygieneChecks: c.hygieneChecks,
						};
			}),
			...configured.filter(c => !profileNames.has(c.name)),
		];
	})(cfg, profileChecks).filter(c => hygieneCmdEnabled(cfg, c.name) && phaseForInvocation(cfg, c) === phase);
	/**
	 * Checks and caches the required tool for a configured language profile.
	 *
	 * @param check Hygiene invocation or check being evaluated.
	 */
	const requireProfileTool = (check: HygieneInvocation): void => {
		if (!check.profileTool) return;
		const toolKey = JSON.stringify([check.profileTool.command, check.profileTool.versionArgs, check.profileTool.minimumVersion]);
		let toolResult = toolResults.get(toolKey);
		if (!toolResult) {
			toolResult = inspectLangProfileTool(check.profileTool, cfg.root);
			toolResults.set(toolKey, toolResult);
		}
		if (toolResult.error) throw new Error(toolResult.error);
	};
	let fails = 0;
	if (phase === 'Tests') {
		const suites = (function uniqueTestSuites(checks: HygieneInvocation[]): HygieneInvocation[] {
			const seen = new Set<string>();
			/**
			 * Orders test commands so unit and integration checks run before broader suites.
			 *
			 * @param check Hygiene invocation or check being evaluated.
			 *
			 * @return Priority rank used to order the selected test commands.
			 */
			const rank = (check: HygieneInvocation): number => {
				const name = check.name.toLowerCase();
				if (/\bunit\b/u.test(name)) return 0;
				if (/\bintegration\b/u.test(name)) return 1;
				if (/\b(?:browser|e2e|playwright)\b/u.test(name) || BPLAYWRIGHT_B_U_REGEX.test([check.command, ...(check.args ?? [])].join(' '))) return 2;
				return 3;
			};
			return checks
				.filter(c => {
					const key = JSON.stringify([c.command, c.args ?? []]);
					if (seen.has(key)) return false;
					seen.add(key);
					return true;
				})
				.sort((l, r) => rank(l) - rank(r));
		})(cmds);
		for (const check of suites) {
			try {
				requireProfileTool(check);
				if (runTestSuite(cfg, check).status) fails += 1;
			} catch (error) {
				fails += 1;
				recordHygieneFail(`command:${check.name}`, error);
				printCheckStatus(check.name, 1);
			}
		}
		return fails;
	}
	for (const check of cmds) {
		hygieneHeader(`command:${check.name}`, '');
		let status = 1;
		try {
			requireProfileTool(check);
			status = run(
				cfg,
				check.command,
				[...(check.args ?? [])].flatMap(a => {
					if (a !== '{classes}') return [a];
					const classes = [resolve(cfg.root, 'target/classes'), resolve(cfg.root, 'build/classes/java/main')].filter(p => existsSync(p) && statSync(p).isDirectory());
					if (!classes.length) throw new Error('SpotBugs requires compiled Java classes. Configure a build command before repository health checks or override java-spotbugs for the project.');
					return classes;
				}),
			);
		} catch (error) {
			recordHygieneFail(`command:${check.name}`, error);
		}
		if (status) {
			fails += 1;
			process.exitCode = 1;
		}
		printCheckStatus(`command:${check.name}`, status ? 1 : 0);
	}
	return fails;
}

// hygiene-ignore single-use -- Keep the documented reportSkippedLangChecks declaration so its parameter and return contract remains attached.
/**
 * Records selected profile checks that cannot run because their source or optional config is absent.
 *
 * @param cfg Repository configuration controlling individual command toggles.
 * @param skipped Profile checks and their source-discovery reasons.
 *
 * @return Nothing; terminal output and an optional JSON report mark each check skipped.
 */
function reportSkippedLangChecks(cfg: HygieneCfg, skipped: SkippedLangCheck[]): void {
	for (const check of skipped) {
		if (!hygieneCmdEnabled(cfg, check.name)) continue;
		const name = `command:${check.name}`;
		if (reportStages)
			reportStages.set(name, {
				name,
				status: 'skipped',
				findings: 0,
				reason: check.reason,
			});
		console.error(`  ↷ ${hygieneLabel(check.name)} skipped: ${check.reason}.`);
	}
}

// hygiene-ignore single-use -- Keep the documented reportFailedLangChecks declaration so its parameter and return contract remains attached.
/**
 * Marks required profile configuration failures without stopping unrelated checks.
 *
 * @param cfg hygiene configuration that defines this check and its repository scope.
 * @param failed Language-profile checks that could not be configured.
 */
function reportFailedLangChecks(cfg: HygieneCfg, failed: SkippedLangCheck[]): void {
	for (const check of failed) {
		if (!hygieneCmdEnabled(cfg, check.name)) continue;
		const name = `command:${check.name}`;
		if (reportStages)
			reportStages.set(name, {
				name,
				status: 'failed',
				findings: 1,
				reason: check.reason,
			});
		process.exitCode = 1;
		console.error(`  ✗ ${hygieneLabel(check.name)} failed: ${check.reason}.`);
	}
}

// hygiene-ignore single-use -- Keep the documented runLangProfileFixes declaration so its parameter and return contract remains attached.
/**
 * Applies profile-provided safe fixes while preserving the normal read-only check commands.
 *
 * @param cfg hygiene configuration that defines this check and its repository scope.
 * @param checks Resolved language checks or invocations selected for this phase.
 * @param toolResults Cache of inspected language-profile tool versions.
 */
function runLangProfileFixes(cfg: HygieneCfg, checks: ResolvedLangCheck[], toolResults: Map<string, ReturnType<typeof inspectLangProfileTool>>): void {
	for (const check of checks) {
		if (!check.autofix || cfg.hygieneCommands?.some(c => c.name === check.name) || !hygieneAutofixEnabled(cfg, check.autofix.name) || !hygieneCmdEnabled(cfg, check.name)) continue;
		if (check.tool) {
			const toolKey = JSON.stringify([check.tool.command, check.tool.versionArgs, check.tool.minimumVersion]);
			let toolResult = toolResults.get(toolKey);
			if (!toolResult) {
				toolResult = inspectLangProfileTool(check.tool, cfg.root);
				toolResults.set(toolKey, toolResult);
			}
			if (toolResult.error) throw new Error(toolResult.error);
		}
		const result = spawnSync(
			check.autofix.command,
			check.autofix.args.flatMap(a => (a === '{files}' ? check.files : [a])),
			{ cwd: cfg.root, stdio: 'inherit' },
		);
		if (result.error) throw result.error;
		if (result.status !== 0) throw new Error(`${check.autofix.command} exited with status ${result.status ?? 1}`);
	}
}

/**
 * Identifies an exact configured Git whitespace check.
 *
 * @param check Configured repository-health command.
 *
 * @return Whether the invocation duplicates the built-in `git diff --check`.
 */
function isGitDiffCheck(check: HygieneInvocation): boolean {
	return basename(check.command).toLowerCase() === 'git' && check.args?.length === 2 && check.args[0] === 'diff' && check.args[1] === '--check';
}

// hygiene-ignore single-use -- Keep the documented hasCfgdGitDiffCheck declaration so its parameter and return contract remains attached.
/**
 * Detects whether an enabled repository-health command already performs Git's diff check.
 *
 * @param cfg Normalized repository configuration.
 *
 * @return Whether a selected exact Git diff check is present.
 */
function hasCfgdGitDiffCheck(cfg: HygieneCfg): boolean {
	return (cfg.hygieneCommands ?? []).some(c => hygieneCmdEnabled(cfg, c.name) && isGitDiffCheck(c));
}

/**
 * Captures source text so automatic tools can report changed-file counts without
 * replaying their successful per-file output.
 *
 * @param cfg hygiene configuration defining the repository root.
 * @param files Files modified by the automatic tool.
 *
 * @return Text snapshots keyed by absolute filename.
 */
function snapshotFiles(cfg: HygieneCfg, files: string[]): Map<string, string> {
	return new Map(files.map(f => [f, readFileSync(resolve(cfg.root, f), 'utf8')]));
}

/**
 * Counts files whose contents differ from a prior snapshot.
 *
 * @param cfg hygiene configuration defining the repository root.
 * @param files Files to compare.
 * @param before Initial file contents.
 *
 * @return Number of changed files.
 */
function changedFileCount(cfg: HygieneCfg, files: string[], before: Map<string, string>): number {
	return files.filter(f => before.get(f) !== readFileSync(resolve(cfg.root, f), 'utf8')).length;
}

/**
 * Splits file arguments below a conservative process argument-size limit.
 *
 * @param files Absolute file paths passed to ESLint.
 *
 * @return Ordered file batches that fit within the argument budget.
 */
function argBatches(files: string[]): string[][] {
	const result: string[][] = [];
	let batch: string[] = [];
	let bytes = 0;
	for (const file of files) {
		const size = Buffer.byteLength(file) + 1;
		if (batch.length && bytes + size > 64 * 1024) {
			result.push(batch);
			batch = [];
			bytes = 0;
		}
		batch.push(file);
		bytes += size;
	}
	if (batch.length) result.push(batch);
	return result;
}

/**
 * Selects either the complete configured scope or the changed working-tree scope.
 *
 * @param cfg hygiene configuration defining source discovery.
 * @param all Whether to include every configured source file.
 *
 * @return Source files for the requested run scope.
 */
function filesFor(cfg: HygieneCfg, all: boolean): string[] {
	return all ? srcFiles(cfg) : workingSrcFiles(cfg);
}

/**
 * Restricts a configuration to the files selected for a changed-file run.
 *
 * @param cfg hygiene configuration to scope.
 * @param all Whether the full source scope should remain unchanged.
 *
 * @return Original configuration for full runs, or a configuration rooted at changed files.
 */
function scopedCfg(cfg: HygieneCfg, all: boolean): HygieneCfg {
	return all ? cfg : { ...cfg, sourceRoots: filesFor(cfg, false) };
}

/**
 * Runs ESLint over the selected files in one API pass.
 *
 * @param cfg hygiene configuration defining the repository and ESLint executable.
 * @param opts CLI options controlling scope and autofix.
 * @param exhaustive Whether ESLint must report zero warnings.
 * @param deadCodeCoordinated Whether the canonical dead-code coordinator owns unused-variable reporting.
 *
 * @return Nothing; failures are reflected in the process exit code.
 */
function runLint(cfg: HygieneCfg, opts: HygieneOpts, exhaustive = false, deadCodeCoordinated = false): void {
	const files = filesFor(cfg, opts.all).filter(f => /\.(?:astro|cjs|js|jsx|mjs|ts|tsx)$/.test(f) && !hasGenSrcHeader(readFileSync(f, 'utf8')));
	if (!files.length) return;
	hygieneHeader('lint', `${opts.fix ? 'Fixing' : 'Checking'} ${files.length} source files with ESLint`);
	const flags = [
		'--cache',
		'--cache-strategy',
		'content',
		'--cache-location',
		'node_modules/.cache/eslint',
		'--no-warn-ignored',
		...(deadCodeCoordinated ? ['--rule', 'unused-imports/no-unused-vars: off'] : []),
		...(exhaustive ? ['--max-warnings=0'] : []),
		...(opts.fix ? ['--fix'] : []),
	];
	let failed = false;
	const before = opts.fix ? snapshotFiles(cfg, files) : undefined;
	let completed = 0;
	hygieneProgress('ESLint', completed, files.length);
	let apiUnavailable = !canUseLocalEslintApi(cfg);
	if (!apiUnavailable) {
		const result = spawnSync(process.execPath, ['--input-type=module'], {
			cwd: cfg.root,
			stdio: ['pipe', 'pipe', 'inherit'],
			input: (function eslintApiSrc(cfg: HygieneCfg, files: string[], opts: HygieneOpts, exhaustive: boolean, deadCodeCoordinated: boolean): string {
				return `
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
const options = ${JSON.stringify({ root: cfg.root, files, commonJsFiles: files.filter(f => isCommonJsSrc(cfg.root, f)).map(f => ({ file: f, pattern: eslintFilePattern(cfg.root, f) })), fix: opts.fix, exhaustive, deadCodeCoordinated, eslintConfig: findEslintCfg(cfg.root, cfg.configRoot) })};
const hygieneProgress = () => {};
let ESLint;
let engine;
try {
	const resolveEslint = (location) => {
		try {
			return createRequire(location)('eslint');
		} catch {
			return undefined;
		}
	};
	({ ESLint } = resolveEslint(resolve(options.root, 'package.json')) ?? (options.eslintConfig ? resolveEslint(options.eslintConfig) : undefined) ?? {});
	if (!ESLint) throw new Error('The installed ESLint package does not expose its API.');
	const baseOptions = {
		cwd: options.root,
		cache: true,
		cacheLocation: 'node_modules/.cache/eslint',
		cacheStrategy: 'content',
		warnIgnored: false,
		fix: options.fix,
		...(options.eslintConfig ? { overrideConfigFile: options.eslintConfig } : {}),
	};
	const baseEngine = new ESLint(baseOptions);
	const overrides = [];
	if (options.deadCodeCoordinated) overrides.push({ rules: { 'unused-imports/no-unused-vars': 'off' } });
	if (options.commonJsFiles.length) {
		overrides.push({ files: options.commonJsFiles.map(({ pattern }) => pattern), languageOptions: { sourceType: 'commonjs' } });
		const groups = new Map();
		for (const { file, pattern } of options.commonJsFiles) {
			const configuredRule = (await baseEngine.calculateConfigForFile(file))?.rules?.['@typescript-eslint/no-require-imports'];
			const severity = Array.isArray(configuredRule) ? configuredRule[0] : configuredRule;
			if (configuredRule === undefined || severity === 0 || severity === 'off') continue;
			const configuredOptions = Array.isArray(configuredRule) && configuredRule[1] && typeof configuredRule[1] === 'object' ? configuredRule[1] : {};
			const allow = Array.isArray(configuredOptions.allow) ? configuredOptions.allow : [];
			const rule = [severity, { ...configuredOptions, allow: [...new Set([...allow, '^.+$'])] }];
			const signature = JSON.stringify(rule);
			const group = groups.get(signature) ?? { rule, patterns: [] };
			group.patterns.push(pattern);
			groups.set(signature, group);
		}
		for (const { rule, patterns } of groups.values()) overrides.push({ files: patterns, rules: { '@typescript-eslint/no-require-imports': rule } });
	}
	engine = overrides.length ? new ESLint({ ...baseOptions, overrideConfig: overrides }) : baseEngine;
} catch {
	process.exit(${ESLINT_API_FALLBACK});
}
try {
	const results = await engine.lintFiles(options.files);
	if (options.fix) await ESLint.outputFixes(results);
	hygieneProgress('ESLint', options.files.length, options.files.length);
	const formatter = await engine.loadFormatter();
	const output = await formatter.format(results);
	if (output) process.stdout.write(output);
	const errors = results.reduce((total, result) => total + result.errorCount, 0);
	const warnings = results.reduce((total, result) => total + result.warningCount, 0);
	process.exitCode = errors || (options.exhaustive && warnings) ? 1 : 0;
} catch (error) {
	process.stdout.write(error instanceof Error ? error.stack ?? error.message : String(error));
	process.exitCode = 2;
}
`;
			})(cfg, files, opts, exhaustive, deadCodeCoordinated),
			env: process.env,
			maxBuffer: TOOL_OUTPUT_MAX_BUFFER,
		});
		apiUnavailable = result.status === ESLINT_API_FALLBACK;
		if (!apiUnavailable) {
			const status = result.status ?? 1;
			const childOutput = result.stdout?.toString() ?? '';
			if (status && reportStages && reportStageName) {
				const stage = reportStages.get(reportStageName);
				if (stage) stage.status = 'failed';
			}
			if (status) {
				failed = true;
				process.exitCode = status;
				const details = compactOutput(childOutput);
				if (result.error) details.push(result.error.message);
				if (outputPhase) {
					recordHygieneDetail(`ESLint failed (exit ${status})`);
					for (const line of details) recordHygieneDetail(line);
				} else printChildOutput(childOutput);
			} else if (!outputPhase && childOutput) printChildOutput(childOutput);
		}
	}
	if (apiUnavailable) {
		const eslintCfg = findEslintCfg(cfg.root, cfg.configRoot);
		for (const filesBatch of argBatches(files)) {
			const status = run(cfg, toolPath(cfg, cfg.tools?.eslint, 'eslint'), [...flags, ...(eslintCfg ? ['--config', eslintCfg] : []), ...filesBatch], { quietSuccess: opts.fix });
			completed += filesBatch.length;
			hygieneProgress('ESLint', completed, files.length);
			if (status) {
				failed = true;
				process.exitCode = status;
			}
		}
	}
	if (before && !outputPhase) console.error(`  fixed ${changedFileCount(cfg, files, before)} files`);
	printCheckStatus('lint', failed ? 1 : 0);
}

/**
 * Removes function declarations that ESLint proves have no references.
 *
 * Knip can safely remove an unused export modifier while leaving the declaration
 * private. This pass completes that mechanical cleanup without guessing about
 * variables whose initializers may have side effects.
 *
 * @param cfg hygiene configuration defining the repository and ESLint executable.
 * @param reports ESLint reports containing unused private function declarations.
 * @param changedFiles Set updated with files modified by the fixer.
 * @param importedConsumers Export names referenced by configured source files.
 *
 * @return Number of unused function declarations removed.
 */
function fixUnusedDecs(cfg: HygieneCfg, reports: EslintReport[], changedFiles: Set<string>, importedConsumers = importedExportConsumers(cfg)): number {
	let fixed = 0;
	for (const report of reports) {
		const unusedMsgs = report.messages.filter(m => m.ruleId === 'unused-imports/no-unused-vars');
		if (!unusedMsgs.length) continue;
		const src = readFileSync(report.filePath, 'utf8');
		if (hasGenSrcHeader(src)) continue;
		const ast = ts.createSourceFile(
			report.filePath,
			src,
			ts.ScriptTarget.Latest,
			true,
			C_M_JS_TS_X_CLASS_2.test(report.filePath) && report.filePath.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
		);
		if ((ast as ts.SourceFile & { parseDiagnostics: readonly ts.Diagnostic[] }).parseDiagnostics.length)
			throw new Error(`ESLint reported unused declarations in unparsable source: ${report.filePath}`);
		const starts = new Set(unusedMsgs.map(m => ast.getPositionOfLineAndCharacter(m.line - 1, m.column - 1)));
		const edits: Array<{ start: number; end: number; text?: string }> = [];
		/**
		 * Walks the source AST to locate declarations reported as unused.
		 *
		 * @param node Current syntax-tree node being inspected.
		 */
		const visit = (node: ts.Node): void => {
			let dec: ts.Node | undefined;
			const name =
				ts.isFunctionDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node)
					? node.name?.text
					: ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)
						? node.name.text
						: undefined;
			const externallyConsumed = name ? hasImportedExportConsumer(importedConsumers, report.filePath, name) : false;
			/**
			 * Determines whether a declaration is directly owned by the source file.
			 *
			 * @param candidate Candidate declaration being classified.
			 *
			 * @return Whether the candidate declaration belongs directly to the source file.
			 */
			const isTopLevel = (candidate: ts.Node): boolean =>
				candidate.parent === ast ||
				(ts.isVariableDeclaration(candidate) && ts.isVariableDeclarationList(candidate.parent) && ts.isVariableStatement(candidate.parent.parent) && candidate.parent.parent.parent === ast);
			/**
			 * Checks whether the declaration has an export modifier.
			 *
			 * @param candidate Candidate declaration being classified.
			 *
			 * @return Whether the candidate has an export modifier.
			 */
			const isExported = (candidate: ts.Node): boolean => ts.canHaveModifiers(candidate) && Boolean(ts.getModifiers(candidate)?.some(m => m.kind === ts.SyntaxKind.ExportKeyword));
			const isExportedByList = (name: string): boolean =>
				ast.statements.some(s => ts.isExportDeclaration(s) && s.exportClause && ts.isNamedExports(s.exportClause) && s.exportClause.elements.some(s => (s.propertyName?.text ?? s.name.text) === name));
			const hasSameFileReference = (candidate: ts.Node, name: string): boolean => {
				let referenced = false;
				const inspect = (curr: ts.Node): void => {
					if (curr !== candidate && ts.isIdentifier(curr) && curr.text === name && curr.parent !== candidate) referenced = true;
					if (!referenced) ts.forEachChild(curr, inspect);
				};
				inspect(ast);
				return referenced;
			};
			if (
				ts.isFunctionDeclaration(node) &&
				node.name &&
				starts.has(node.name.getStart(ast)) &&
				isTopLevel(node) &&
				!isExported(node) &&
				!isExportedByList(node.name.text) &&
				!externallyConsumed &&
				!hasSameFileReference(node, node.name.text)
			)
				dec = node;
			if (
				(ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node)) &&
				starts.has(node.name.getStart(ast)) &&
				isTopLevel(node) &&
				!isExported(node) &&
				!isExportedByList(node.name.text) &&
				!externallyConsumed &&
				!hasSameFileReference(node, node.name.text)
			)
				dec = node;
			if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && starts.has(node.name.getStart(ast)) && isTopLevel(node) && !externallyConsumed) {
				if (
					ts.isVariableDeclarationList(node.parent) &&
					(node.parent.flags & ts.NodeFlags.Const) !== 0 &&
					node.parent.declarations.length === 1 &&
					ts.isVariableStatement(node.parent.parent) &&
					!node.parent.parent.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword) &&
					node.initializer &&
					isPureUnusedInit(node.initializer)
				)
					dec = node.parent.parent;
			}
			if (dec) {
				let start = dec.getStart(ast);
				const leading = src.slice(dec.getFullStart(), start);
				const section = /\/\*\/{3,}[ \t]*\r?\n[ \t]*[A-Z][A-Z0-9 &/_-]*[ \t]*\r?\n\/{3,}\*\//u.exec(leading);
				if (section && !/\S/u.test(leading.slice(section.index + section[0].length))) {
					// hygiene-ignore single-use -- Preserve the section start while removing its only declaration.
					const sectionStart = dec.getFullStart() + section.index;
					start = sectionStart;
				}
				const attached = (ts.getLeadingCommentRanges(src, dec.getFullStart()) ?? []).at(-1);
				if (attached?.kind === ts.SyntaxKind.MultiLineCommentTrivia && src.slice(attached.end, start).trim() === '' && src.slice(attached.pos, attached.pos + 3) === '/**') start = attached.pos;
				let end = dec.end;
				while (src[end] === ' ' || src[end] === '\t') end++;
				if (src.slice(end, end + 2) === '\r\n') end += 2;
				else if (src[end] === '\n') end++;
				edits.push({ start, end });
			}
			ts.forEachChild(node, visit);
		};
		visit(ast);
		if (!edits.length) continue;
		let updated = src;
		for (const edit of edits.sort((a, b) => b.start - a.start)) updated = `${updated.slice(0, edit.start)}${updated.slice(edit.end)}`;
		if (
			(
				ts.transpileModule(updated, {
					fileName: report.filePath,
					reportDiagnostics: true,
					compilerOptions: {
						allowJs: true,
						jsx: ts.JsxEmit.Preserve,
						target: ts.ScriptTarget.ESNext,
					},
				}).diagnostics ?? []
			).some(d => d.category === ts.DiagnosticCategory.Error)
		)
			continue;
		writeFileSync(report.filePath, updated);
		changedFiles.add(report.filePath);
		fixed += edits.length;
	}
	return fixed;
}

/**
 * Accepts only initializers whose evaluation has no observable effects.
 *
 * @param node Initializer expression to classify.
 *
 * @return Whether evaluating the expression is limited to immutable literal data or a function value.
 */
function isPureUnusedInit(node: ts.Expression): boolean {
	if (
		ts.isStringLiteralLike(node) ||
		ts.isNumericLiteral(node) ||
		ts.isBigIntLiteral(node) ||
		ts.isRegularExpressionLiteral(node) ||
		node.kind === ts.SyntaxKind.TrueKeyword ||
		node.kind === ts.SyntaxKind.FalseKeyword ||
		node.kind === ts.SyntaxKind.NullKeyword ||
		ts.isArrowFunction(node) ||
		ts.isFunctionExpression(node)
	)
		return true;
	if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isTypeAssertionExpression(node) || ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node))
		return isPureUnusedInit(node.expression);
	if (ts.isArrayLiteralExpression(node)) return node.elements.every(e => !ts.isSpreadElement(e) && isPureUnusedInit(e));
	if (ts.isObjectLiteralExpression(node)) return node.properties.every(p => ts.isPropertyAssignment(p) && !ts.isComputedPropertyName(p.name) && isPureUnusedInit(p.initializer));
	return false;
}

/**
 * Flattens Knip issue groups while preserving the named findings in each group.
 * Knip reports duplicate exports as arrays of arrays; other finding kinds are flat.
 *
 * @param val Knip's finding value for one issue kind.
 *
 * @return The named finding records contained in the value.
 */
function flattenKnipItems(val: unknown): unknown[] {
	if (!Array.isArray(val)) throw new Error('finding kind is not an array');
	return val.flatMap(i => (Array.isArray(i) ? flattenKnipItems(i) : [i]));
}

// hygiene-ignore single-use -- Keep the documented canUseFocusedEslint declaration so its parameter and return contract remains attached.
/**
 * Uses the repository's resolved unused-variable rule without evaluating its unrelated lint rules.
 *
 * @param cfg hygiene configuration defining the repository and selected ESLint executable.
 * @param flatCfg Resolved flat ESLint config path.
 *
 * @return Whether the local ESLint API matches the configured executable.
 */
function canUseFocusedEslint(cfg: HygieneCfg, flatCfg: string | undefined): boolean {
	if (!flatCfg) return false;
	const cfgdTool = cfg.tools?.eslint;
	if (cfgdTool && cfgdTool !== 'eslint' && resolve(cfg.root, cfgdTool) !== resolve(cfg.root, 'node_modules', '.bin', 'eslint')) return false;
	return existsSync(resolve(cfg.root, 'node_modules', 'eslint', 'package.json'));
}

// hygiene-ignore single-use -- Keep the documented focusedEslintCfgSrc declaration so its parameter and return contract remains attached.
/**
 * Builds a temporary flat config containing only each selected file's unused-variable rule.
 *
 * @param cfg hygiene configuration defining the repository.
 * @param flatCfg Original flat ESLint config used to resolve parser, plugin, and rule settings.
 * @param files Source files passed to the focused detector.
 *
 * @return JavaScript module source for ESLint's temporary config loader.
 */
function focusedEslintCfgSrc(cfg: HygieneCfg, flatCfg: string, files: string[]): string {
	return `
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
const root = ${JSON.stringify(cfg.root)};
const configPath = ${JSON.stringify(flatCfg)};
const sourceFiles = ${JSON.stringify(files)};
const filePatterns = ${JSON.stringify(files.map(f => eslintFilePattern(cfg.root, f)))};
const commonJsFiles = new Set(${JSON.stringify(files.filter(f => isCommonJsSrc(cfg.root, f)))});
try {
	const requireFromRepo = createRequire(resolve(root, 'package.json'));
	const { ESLint } = requireFromRepo('eslint');
	const eslint = new ESLint({ cwd: root, overrideConfigFile: configPath, ignore: false });
	const groups = new Map();
	const objectIds = new WeakMap();
	let nextObjectId = 0;
	const objectId = (value) => {
		if (!value || (typeof value !== 'object' && typeof value !== 'function')) return String(value);
		if (!objectIds.has(value)) objectIds.set(value, ++nextObjectId);
		return objectIds.get(value);
	};
	for (const [index, file] of sourceFiles.entries()) {
		const effective = await eslint.calculateConfigForFile(file);
		const languageOptions = effective?.languageOptions;
		if (!languageOptions?.parser) throw new Error('ESLint did not resolve a parser for ' + file);
		const parserOptions = { ...(languageOptions.parserOptions ?? {}) };
		for (const key of ['project', 'projectService', 'program', 'tsconfigRootDir']) delete parserOptions[key];
		const focusedLanguageOptions = { ...languageOptions, parserOptions, ...(commonJsFiles.has(file) ? { sourceType: 'commonjs' } : {}) };
		const rule = effective.rules?.['unused-imports/no-unused-vars'];
		const severity = Array.isArray(rule) ? rule[0] : rule;
		const active = rule !== undefined && severity !== 0 && severity !== 'off';
		const plugin = effective.plugins?.['unused-imports'];
		if (active && !plugin) throw new Error('ESLint resolved the unused-variable rule without its plugin for ' + file);
		const signature = JSON.stringify({
			parser: objectId(languageOptions.parser),
			plugin: objectId(plugin),
			rule: active ? rule : null,
			languageOptions: { ...focusedLanguageOptions, parser: undefined },
			settings: effective.settings,
		});
		const group = groups.get(signature) ?? {
			patterns: [],
			languageOptions: focusedLanguageOptions,
			plugins: plugin ? { 'unused-imports': plugin } : {},
			rules: active ? { 'unused-imports/no-unused-vars': rule } : {},
			settings: effective.settings,
		};
		group.patterns.push(filePatterns[index]);
		groups.set(signature, group);
	}
	const focused = new ESLint({
		cwd: root,
		ignore: false,
		overrideConfigFile: true,
		overrideConfig: [...groups.values()].map((group) => ({
			files: group.patterns,
			languageOptions: group.languageOptions,
			plugins: group.plugins,
			rules: group.rules,
			...(group.settings ? { settings: group.settings } : {}),
		})),
	});
	const results = await focused.lintFiles(sourceFiles);
	const reports = results.map(({ filePath, messages, fatalErrorCount }) => ({
		filePath: resolve(filePath),
		messages: messages.map(({ ruleId, line, column, message }) => ({ ruleId, line, column, message })),
		fatalErrorCount,
	}));
	process.stdout.write(JSON.stringify(reports));
} catch (error) {
	console.error(${JSON.stringify(FOCUSED_ESLINT_FALLBACK)}, error instanceof Error ? error.stack ?? error.message : String(error));
	process.exitCode = 2;
}
`;
}

/**
 * Runs the unused-variable detector under the extracted repository rule configuration.
 *
 * @param cfg hygiene configuration defining the repository.
 * @param flatCfg Original flat ESLint config used to resolve the detector rule.
 * @param files Source files in this argument-safe batch.
 *
 * @return ESLint process result, or `undefined` when the extraction requires the full-config fallback.
 */
function runFocusedEslint(cfg: HygieneCfg, flatCfg: string, files: string[]): ReturnType<typeof spawnSync> | undefined {
	const result = spawnSync(process.execPath, ['--input-type=module'], {
		cwd: cfg.root,
		encoding: 'utf8',
		env: { ...process.env, ESLINT_USE_FLAT_CONFIG: 'true' },
		input: focusedEslintCfgSrc(cfg, flatCfg, files),
		maxBuffer: TOOL_OUTPUT_MAX_BUFFER,
	});
	if (result.status === 2 && result.stderr?.toString().includes(FOCUSED_ESLINT_FALLBACK)) return undefined;
	return result;
}

// hygiene-ignore single-use -- Keep the documented collectEslintReports declaration so its parameter and return contract remains attached.
/**
 * Runs ESLint's machine-readable pass once for the selected source files.
 *
 * @param cfg hygiene configuration defining source files and the ESLint executable.
 * @param all Whether to inspect every configured source file instead of changed files.
 * @param selectedFiles Optional exact file set to scan incrementally.
 *
 * @return Validated ESLint reports for the selected source files.
 */
function collectEslintReports(cfg: HygieneCfg, all: boolean, selectedFiles?: string[]): EslintReport[] {
	const files = (selectedFiles ?? filesFor(cfg, all)).filter(f => CJS_JS_JSX_MJS_TS_TSX_REGEX.test(f));
	const reports: EslintReport[] = [];
	const flatCfg = findEslintCfg(cfg.root, cfg.configRoot);
	const eslintPath = toolPath(cfg, cfg.tools?.eslint, 'eslint');
	const focusedEslint = canUseFocusedEslint(cfg, flatCfg);
	let completed = 0;
	hygieneProgress('ESLint dead-code', completed, files.length);
	for (const filesBatch of argBatches(files)) {
		reports.push(
			...parseEslintReports(
				(focusedEslint && flatCfg ? runFocusedEslint(cfg, flatCfg, filesBatch) : undefined) ??
					spawnSync(eslintPath, ['--format', 'json', '--no-ignore', ...(flatCfg ? ['--config', flatCfg] : []), ...filesBatch], {
						cwd: cfg.root,
						encoding: 'utf8',
						env: flatCfg ? { ...process.env, ESLINT_USE_FLAT_CONFIG: 'true' } : process.env,
						maxBuffer: TOOL_OUTPUT_MAX_BUFFER,
					}),
				filesBatch,
			),
		);
		completed += filesBatch.length;
		hygieneProgress('ESLint dead-code', completed, files.length);
	}
	return reports;
}

/**
 * Parses ESLint JSON and fails closed when the detector cannot provide a trustworthy result.
 *
 * @param result ESLint process result containing JSON reports and an exit status.
 * @param files Absolute paths of every source file requested from ESLint.
 *
 * @return Validated reports covering the complete requested file set.
 */
function parseEslintReports(result: ReturnType<typeof spawnSync>, files: string[]): EslintReport[] {
	if (result.error) throw new Error(`ESLint dead-code detector failed: ${result.error.message}`);
	if (result.status !== 0 && result.status !== 1)
		throw new Error(
			`ESLint dead-code detector exited ${result.status ?? 'without a status'} for ${files.length} source files (${files
				.slice(0, 3)
				.map(f => relative(process.cwd(), f))
				.join(', ')}${files.length > 3 ? ', …' : ''}): ${compactOutput(result.stderr?.toString() ?? '').join(' ')}`,
		);
	try {
		const reports = JSON.parse(result.stdout?.toString() || '') as unknown;
		if (!Array.isArray(reports)) throw new Error('expected a JSON array');
		if (
			reports.some(
				r =>
					!r ||
					typeof r.filePath !== 'string' ||
					!Array.isArray(r.messages) ||
					r.messages.some(
						(m: unknown) =>
							!m ||
							typeof m !== 'object' ||
							((m as { ruleId?: unknown }).ruleId === 'unused-imports/no-unused-vars' && (!Number.isInteger((m as { line?: unknown }).line) || !Number.isInteger((m as { column?: unknown }).column))),
					),
			)
		)
			throw new Error('report entries must include filePath and well-formed messages');
		const actual = new Set(reports.map((r: { filePath: string }) => resolve(r.filePath)));
		const missing = files.map(f => resolve(f)).filter(f => !actual.has(f));
		if (missing.length) throw new Error(`missing reports for ${missing.join(', ')}`);
		return reports as EslintReport[];
	} catch (err) {
		throw new Error(
			`ESLint dead-code detector could not read reports for ${files.length} source files: ${err instanceof SyntaxError ? `invalid JSON: ${err.message}` : err instanceof Error ? err.message : String(err)}`,
			{ cause: err },
		);
	}
}

// hygiene-ignore single-use -- Keep the documented unusedDeclarationFindings declaration so its parameter and return contract remains attached.
/**
 * Reports unused private declarations, classifying only proven-safe removals as autofixable.
 *
 * @param cfg hygiene configuration defining the repository and source roots.
 * @param reports Parsed ESLint messages used to identify unused private declarations.
 *
 * @return Findings with only unambiguous, side-effect-free function removals marked fixable.
 */
function unusedDecFindings(cfg: HygieneCfg, reports: EslintReport[]): DeadCodeFinding[] {
	const findings: DeadCodeFinding[] = [];
	for (const report of reports) {
		const src = readFileSync(report.filePath, 'utf8');
		const lines = src.split(R_N_REGEX);
		const ast = ts.createSourceFile(
			report.filePath,
			src,
			ts.ScriptTarget.Latest,
			true,
			C_M_JS_TS_X_CLASS_2.test(report.filePath) && report.filePath.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
		);
		if ((ast as ts.SourceFile & { parseDiagnostics: readonly ts.Diagnostic[] }).parseDiagnostics.length)
			throw new Error(`ESLint reported unused declarations in unparsable source: ${report.filePath}`);
		for (const msg of report.messages.filter(e => e.ruleId === 'unused-imports/no-unused-vars')) {
			// hygiene-ignore single-use -- Capture the diagnostic name before AST traversal and subsequent finding construction.
			const name = (lines[msg.line - 1]?.slice(Math.max(0, msg.column - 1)) ?? '').match(/^[A-Za-z_$][\w$]*/)?.[0] ?? msg.message?.match(/^'([^']+)'/)?.[1] ?? '<unknown>';
			// hygiene-ignore single-use -- Compute the diagnostic offset once before recursively visiting AST nodes.
			const pos = ast.getPositionOfLineAndCharacter(msg.line - 1, msg.column - 1);
			let dec: ts.Node | undefined;
			/**
			 * Locates the unused declaration associated with an ESLint diagnostic.
			 *
			 * @param node Current syntax-tree node being inspected.
			 */
			const find = (node: ts.Node): void => {
				if (
					(node as ts.Node & { name?: ts.Node }).name &&
					ts.isIdentifier((node as ts.Node & { name?: ts.Node }).name as ts.Node) &&
					((node as ts.Node & { name?: ts.Node }).name as ts.Node).getStart(ast) === pos
				)
					dec = node;
				ts.forEachChild(node, find);
			};
			find(ast);
			let autofixable = false;
			let reason = 'The ESLint location did not resolve to a supported private declaration.';
			const decExported =
				dec &&
				((ts.canHaveModifiers(dec) && Boolean(ts.getModifiers(dec as ts.HasModifiers)?.some(m => m.kind === ts.SyntaxKind.ExportKeyword))) ||
					(ts.isVariableDeclaration(dec) &&
						ts.isVariableDeclarationList(dec.parent) &&
						ts.isVariableStatement(dec.parent.parent) &&
						Boolean(dec.parent.parent.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword))));
			if (
				dec &&
				!decExported &&
				(dec.parent === ast || (ts.isVariableDeclaration(dec) && ts.isVariableDeclarationList(dec.parent) && ts.isVariableStatement(dec.parent.parent) && dec.parent.parent.parent === ast))
			) {
				if (ts.isFunctionDeclaration(dec) || ts.isTypeAliasDeclaration(dec) || ts.isInterfaceDeclaration(dec)) {
					autofixable = true;
					reason = 'ESLint confirms this private declaration is unused and removing it has no initializer effects.';
				} else if (ts.isVariableDeclaration(dec)) {
					autofixable =
						ts.isVariableDeclarationList(dec.parent) &&
						(dec.parent.flags & ts.NodeFlags.Const) !== 0 &&
						dec.parent.declarations.length === 1 &&
						ts.isVariableStatement(dec.parent.parent) &&
						Boolean(dec.initializer && isPureUnusedInit(dec.initializer));
					reason = autofixable ? 'The unused const has a side-effect-free initializer.' : 'Removing this binding may change initializer evaluation or declaration semantics.';
				}
			} else if (dec && !decExported) {
				reason = 'This unused binding is nested inside another declaration; removing its enclosing function or component would change behavior.';
			}
			if (autofixable && hasGenSrcHeader(src)) {
				autofixable = false;
				reason = 'This declaration is in generator-owned source; update its schema or generator input and regenerate the file instead of editing it here.';
			}
			findings.push({
				rule: 'eslint/unused-private-declaration',
				file: relative(cfg.root, report.filePath),
				line: msg.line,
				name,
				severity: 'error',
				autofixable,
				reason,
				agentAction: autofixable
					? 'Run the canonical dead-code autofix; it should remove this declaration and its attached TSDoc without changing other source behavior.'
					: reason.startsWith('This unused binding is nested')
						? 'Remove only this local parameter or binding when appropriate; preserve its enclosing function, component, hook order, closure behavior, and control flow, then run the focused test and typecheck.'
						: 'Inspect the declaration and its initializer. Remove the unused binding only if initializer evaluation and control flow remain equivalent; preserve observable effects, then run the affected focused test and typecheck.',
			});
		}
	}
	return findings;
}

/**
 * Runs one named repository hygiene command.
 *
 * @param cfg hygiene configuration containing configured commands.
 * @param name Command name to execute.
 *
 * @return Nothing; command failures are reflected in the process exit code.
 */
function runCfgdCmd(cfg: HygieneCfg, name: string): void {
	if (!hygieneCmdEnabled(cfg, name)) return;
	const check = cfg.hygieneCommands?.find(c => c.name === name);
	if (!check) throw new Error(`Unknown hygiene domain: ${name}`);
	hygieneHeader(`command:${name}`, '');
	let status = 1;
	try {
		status = run(cfg, check.command, check.args ?? []);
	} catch (err) {
		recordHygieneFail(`command:${name}`, err);
	}
	if (status) process.exitCode = 1;
	printCheckStatus(`command:${name}`, status ? 1 : 0);
}

// hygiene-ignore single-use -- Keep the documented runRecommendationCmds declaration so its parameter and return contract remains attached.
/**
 * Runs configured recommendation commands after Knip and fails when a command fails.
 *
 * @param cfg hygiene configuration containing recommendation commands.
 *
 * @return Nothing; command failures set the process exit code.
 */
function runRecommendationCmds(cfg: HygieneCfg): void {
	for (const check of cfg.recommendationCommands ?? []) {
		if (!hygieneRecommendationEnabled(cfg, check.name)) continue;
		hygieneHeader(`recommendation:${check.name}`, '');
		let status = 1;
		try {
			status = run(cfg, check.command, check.args ?? []);
		} catch (err) {
			recordHygieneFail(`recommendation:${check.name}`, err);
		}
		if (status) process.exitCode = 1;
		printCheckStatus(`recommendation:${check.name}`, status ? 1 : 0);
	}
}

/**
 * Runs the configured project typecheck command or the default TypeScript compiler invocation.
 *
 * @param cfg hygiene configuration containing compiler and project settings.
 *
 * @return Nothing; typecheck failures are reflected in the process exit code.
 */
function runProjectTypecheck(cfg: HygieneCfg): void {
	hygieneHeader('typecheck', 'Checking the configured project type boundary');
	if (!cfg.typecheckCommand) {
		const status = run(cfg, toolPath(cfg, cfg.tools?.tsc, 'tsc'), ['--noEmit', '-p', projectTsconfig(cfg)]);
		if (status) process.exitCode = status;
		printCheckStatus('typecheck', status ? 1 : 0);
		return;
	}
	const result = spawnSync(cfg.typecheckCommand.command, cfg.typecheckCommand.args ?? [], {
		cwd: cfg.root,
		stdio: ['inherit', 'pipe', 'pipe'],
		env: process.env,
		maxBuffer: TOOL_OUTPUT_MAX_BUFFER,
	});
	const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
	const diagnosticsReported = /\berror\s+ts\(\d+\)/u.test(output) || /-\s+[1-9]\d*\s+errors?\b/u.test(output);
	const status = result.status ?? 1;
	if (status || diagnosticsReported) {
		const lines = compactOutput(output);
		if (outputPhase) {
			recordHygieneDetail(`${cfg.typecheckCommand.command} ${status ? `failed (exit ${status})` : 'reported diagnostics'}`);
			for (const line of lines) recordHygieneDetail(line);
		} else printChildOutput(output);
	}
	if (status || diagnosticsReported) process.exitCode = status || 1;
	printCheckStatus('typecheck', status || diagnosticsReported ? 1 : 0);
}

// hygiene-ignore single-use -- Keep the documented repairMissingImports declaration so its parameter and return contract remains attached.
/**
 * Restores a missing local import when the repository has one unambiguous
 * source export for the unresolved identifier. This is deliberately narrow:
 * unresolved locals, globals, and symbols with multiple possible sources are
 * left for the compiler rather than guessed at.
 *
 * @param cfg hygiene configuration defining the repository root and source scope.
 * @param program TypeScript program whose exports and unresolved identifiers are inspected.
 * @param checker TypeScript type checker used to resolve exported symbols.
 *
 * @return Nothing; unambiguous missing local imports are written into source files.
 */
function repairMissingImports(cfg: HygieneCfg, program: ts.Program, checker: ts.TypeChecker): void {
	const candidates = new Map<string, ts.SourceFile[]>();
	const scopedSrcs = new Set(
		srcFiles(cfg)
			.filter(f => C_M_JS_TS_X_REGEX.test(f))
			.map(f => resolve(f)),
	);
	for (const source of program.getSourceFiles()) {
		if (!scopedSrcs.has(resolve(source.fileName)) || !C_M_JS_TS_X_REGEX.test(source.fileName)) continue;
		if (hasGenSrcHeader(source.text)) continue;
		const module = checker.getSymbolAtLocation(source);
		for (const exported of module ? checker.getExportsOfModule(module) : []) {
			const list = candidates.get(exported.name) ?? [];
			list.push(source);
			candidates.set(exported.name, list);
		}
	}
	/**
	 * Determines whether an identifier is used as a type reference.
	 *
	 * @param n Identifier or source value currently being analyzed.
	 *
	 * @return Whether the identifier appears in a type position.
	 */
	const isTypePos = (n: ts.Identifier): boolean => {
		for (let parent: ts.Node | undefined = n.parent; parent; parent = parent.parent) {
			if (ts.isImportDeclaration(parent) || ts.isVariableDeclaration(parent) || ts.isFunctionDeclaration(parent)) return false;
			if (ts.isTypeNode(parent) || ts.isTypeAliasDeclaration(parent) || ts.isInterfaceDeclaration(parent)) return true;
			if (ts.isStatement(parent)) return false;
		}
		return false;
	};
	/**
	 * Checks whether a reference is already qualified by a type-only import expression.
	 *
	 * @param n Identifier whose ancestors are inspected.
	 *
	 * @return Whether the identifier is part of an `import('module').Type` reference.
	 */
	const isImportTypeRef = (n: ts.Identifier): boolean => {
		for (let parent: ts.Node | undefined = n.parent; parent; parent = parent.parent) {
			if (ts.isImportTypeNode(parent)) return true;
			if (ts.isStatement(parent)) return false;
		}
		return false;
	};

	// WALKTHROUGH
	for (const src of program.getSourceFiles()) {
		if (!scopedSrcs.has(resolve(src.fileName)) || !C_M_JS_TS_X_REGEX.test(src.fileName)) continue;
		const missing = new Map<string, { source: ts.SourceFile; typeOnly: boolean }>();
		const importedNames = new Set<string>();
		for (const statement of src.statements.filter(ts.isImportDeclaration)) {
			if (!statement.importClause) continue;
			if (statement.importClause.name) importedNames.add(statement.importClause.name.text);
			if (statement.importClause.namedBindings && ts.isNamespaceImport(statement.importClause.namedBindings)) importedNames.add(statement.importClause.namedBindings.name.text);
			if (statement.importClause.namedBindings && ts.isNamedImports(statement.importClause.namedBindings))
				for (const el of statement.importClause.namedBindings.elements) importedNames.add(el.name.text);
		}
		/**
		 * Finds identifier references that need a missing-import repair.
		 *
		 * @param n Identifier or source value currently being analyzed.
		 */
		const visit = (n: ts.Node): void => {
			if (
				ts.isIdentifier(n) &&
				!((ts.isJsxOpeningLikeElement(n.parent) || ts.isJsxClosingElement(n.parent)) && n.parent.tagName === n && /^[a-z]/.test(n.text)) &&
				!(('name' in n.parent && (n.parent as { name?: ts.Node }).name === n) || ('propertyName' in n.parent && (n.parent as { propertyName?: ts.Node }).propertyName === n)) &&
				!isImportTypeRef(n) &&
				!checker.getSymbolAtLocation(n) &&
				!ts.isPropertyAccessExpression(n.parent) &&
				!ts.isPropertyAccessChain(n.parent) &&
				!ts.isQualifiedName(n.parent) &&
				!importedNames.has(n.text) &&
				!ts.isImportDeclaration(n.parent) &&
				!ts.isImportSpecifier(n.parent) &&
				!ts.isExportSpecifier(n.parent)
			) {
				const unique = [...new Set(candidates.get(n.text) ?? [])].filter(c => c !== src);
				if (unique.length === 1) missing.set(n.text, { source: unique[0]!, typeOnly: isTypePos(n) });
			}
			ts.forEachChild(n, visit);
		};
		visit(src);
		if (!missing.size) continue;
		// hygiene-ignore single-use -- Resolve missing imports before reading and rewriting the source file.
		const imports = [...missing.entries()].reduce((g, [n, v]) => {
			const specifier = relative(dirname(src.fileName), v.source.fileName)
				.replace(/\\/g, '/')
				.replace(/\.(?:c|m)?tsx?$/, '')
				.replace(/\.jsx?$/, '');
			const moduleName = specifier.startsWith('.') ? specifier : `./${specifier}`;
			const key = `${v.typeOnly ? 'type:' : 'value:'}${moduleName}`;
			const names = g.get(key) ?? {
				moduleName,
				typeOnly: v.typeOnly,
				names: [] as string[],
			};
			names.names.push(n);
			g.set(key, names);
			return g;
		}, new Map<string, { moduleName: string; typeOnly: boolean; names: string[] }>());
		const text = readFileSync(src.fileName, 'utf8');
		const pos = src.statements.find(s => !ts.isImportDeclaration(s))?.getStart(src) ?? 0;
		const updated = `${text.slice(0, pos)}${[...imports.values()].map(g => `import ${g.typeOnly ? 'type ' : ''}{ ${g.names.sort().join(', ')} } from '${g.moduleName}';`).join('\n')}\n${text.slice(pos)}`;
		if (updated !== text) writeFileSync(src.fileName, updated);
	}
}

/**
 * Runs Knip once and validates its complete machine-readable issue inventory.
 *
 * @param cfg hygiene configuration defining the repository and Knip executable.
 *
 * @return Validated issue records reported by Knip.
 */
function readKnipIssues(cfg: HygieneCfg): KnipIssue[] {
	// hygiene-ignore single-use -- Resolve the Knip executable before loading or mutating its configuration.
	const knip = toolPath(cfg, cfg.tools?.knip, 'knip');
	const knipCfg = [resolve(cfg.configRoot ?? resolve(cfg.root, 'config'), 'knip.json'), resolve(cfg.root, 'knip.json')].find(p => existsSync(p));
	const config = loadKnipCfg(cfg, knipCfg);
	const knipRoot = knipWorkingDir(cfg, knipCfg, config);
	// hygiene-ignore single-use -- Record configured tools in Knip before mapping dependencies and deciding whether a temporary config is needed.
	const configuredToolUsage = addConfiguredToolsToKnipCfg(cfg, config);
	const mappedDependencyUsage = mappedKnipDependencyUsage(cfg);
	if (mappedDependencyUsage.length) config.ignoreDependencies = mergeKnipNames(config.ignoreDependencies, new Set(mappedDependencyUsage));
	const excludedContent = nonProgramSrcFiles(cfg)
		.map(p => relative(knipRoot, p).split(sep).join('/'))
		.filter(p => p !== '..' && !p.startsWith('../') && !isAbsolute(p));
	const tmpCfgRoot = excludedContent.length || configuredToolUsage || mappedDependencyUsage.length ? mkdtempSync(join(tmpdir(), 'hygiene-knip-')) : undefined;
	let effectiveCfg = knipCfg;
	if (tmpCfgRoot) {
		config.ignoreFiles = [
			...new Set([
				...(Array.isArray(config.ignoreFiles) ? config.ignoreFiles.filter((i): i is string => typeof i === 'string') : typeof config.ignoreFiles === 'string' ? [config.ignoreFiles] : []),
				...excludedContent,
			]),
		];
		const genCfg = join(tmpCfgRoot, 'knip.json');
		effectiveCfg = genCfg;
		writeFileSync(genCfg, JSON.stringify(config, null, '\t') + '\n');
	}
	let result: {
		error?: Error;
		status: number | null;
		stderr: string;
		stdout: string;
	};
	try {
		result = spawnSync(knip, [...(effectiveCfg ? ['--config', effectiveCfg] : []), '--reporter', 'json', '--no-config-hints'], {
			cwd: knipRoot,
			encoding: 'utf8' as const,
			env: process.env,
			maxBuffer: TOOL_OUTPUT_MAX_BUFFER,
		});
	} finally {
		if (tmpCfgRoot) rmSync(tmpCfgRoot, { recursive: true, force: true });
	}
	if (result.error || (result.status !== 0 && result.status !== 1)) throw new Error(`Knip failed: ${result.error?.message ?? result.stderr ?? result.status}`);
	let issues: KnipIssue[];
	try {
		const parsed = JSON.parse(result.stdout) as { issues?: KnipIssue[] };
		if (!Array.isArray(parsed.issues)) throw new Error('missing issues array');
		issues = parsed.issues;
		for (const issue of issues) {
			if (!issue || typeof issue.file !== 'string' || !issue.file) throw new Error('finding without a source file');
			issue.file = knipRepoPath(cfg, knipRoot, issue.file);
			assertKnipPath(cfg, issue.file, 'finding source');
			for (const [kind, val] of Object.entries(issue)) {
				if (kind === 'file') continue;
				let items: unknown[];
				try {
					items = flattenKnipItems(val);
				} catch {
					throw new Error(`invalid ${kind} findings for ${issue.file}`);
				}
				for (const i of items) {
					if (!i || typeof i !== 'object' || Array.isArray(i)) throw new Error(`malformed ${kind} finding for ${issue.file}`);
					const named = i as { name?: unknown; line?: unknown };
					if (typeof named.name !== 'string' || !named.name || (named.line !== undefined && (typeof named.line !== 'number' || !Number.isInteger(named.line) || named.line < 1)))
						throw new Error(`malformed ${kind} finding for ${issue.file}`);
					if (kind === 'files') named.name = knipRepoPath(cfg, knipRoot, named.name);
					if (kind === 'files') assertKnipPath(cfg, named.name as string, 'unreachable file');
				}
			}
		}
	} catch (err) {
		throw new Error(`Knip returned invalid JSON: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
	}
	if (result.status === 1 && issues.length === 0) throw new Error('Knip reported failure without findings');
	return issues;
}

// hygiene-ignore single-use -- Keep the documented mappedKnipDependencyUsage declaration so its parameter and return contract remains attached.
/**
 * Finds declared dependencies actually imported by a source tree owned by a nested package.
 *
 * @param cfg hygiene configuration containing source-to-package ownership mappings.
 *
 * @return Sorted package names whose imports and manifest declarations both exist.
 */
function mappedKnipDependencyUsage(cfg: HygieneCfg): string[] {
	const usedDependencies = new Set<string>();
	const sourceFiles = srcFiles(cfg);
	for (const mapping of cfg.knipPackageMappings ?? []) {
		const packageRoot = resolve(cfg.root, mapping.packageRoot);
		const packageRelative = relative(cfg.root, packageRoot);
		if (packageRelative === '..' || packageRelative.startsWith(`..${sep}`) || isAbsolute(packageRelative)) throw new Error(`Knip package root is outside the repository: ${mapping.packageRoot}`);
		const manifestPath = join(packageRoot, 'package.json');
		if (!existsSync(manifestPath)) throw new Error(`Knip package root has no package.json: ${mapping.packageRoot}`);
		const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
		const declaredDependencies = new Set<string>();
		for (const section of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
			const dependencies = manifest[section];
			if (dependencies && typeof dependencies === 'object' && !Array.isArray(dependencies)) {
				for (const name of Object.keys(dependencies)) declaredDependencies.add(name);
			}
		}
		const srcRoots = mapping.sourceRoots.map(s => resolve(cfg.root, s));
		for (const sourceRoot of srcRoots) {
			const srcRelative = relative(cfg.root, sourceRoot);
			if (srcRelative === '..' || srcRelative.startsWith(`..${sep}`) || isAbsolute(srcRelative)) throw new Error(`Knip source root is outside the repository: ${sourceRoot}`);
		}
		const mappedFiles = new Set(sourceFiles.filter(f => srcRoots.some(s => f === s || f.startsWith(`${s}${sep}`))));
		for (const sourceRoot of srcRoots) {
			if (existsSync(sourceRoot) && statSync(sourceRoot).isDirectory()) {
				for (const stylesheet of stylesheetFiles(sourceRoot, cfg.skippedDirectories ?? [])) mappedFiles.add(stylesheet);
			}
		}
		for (const file of mappedFiles) {
			for (const specifier of srcPackageSpecifiers(file)) {
				const packageName = packageNameFromSpecifier(specifier);
				if (packageName && declaredDependencies.has(packageName)) usedDependencies.add(packageName);
			}
		}
	}
	return [...usedDependencies].sort();
}

/**
 * Finds stylesheet source files under mapped roots, excluding dependency and build trees.
 *
 * @param root Mapped source directory.
 * @param additionalSkips Repository-specific directory names excluded from authored sources.
 *
 * @return Sorted stylesheet paths under the source root.
 */
function stylesheetFiles(root: string, additionalSkips: string[]): string[] {
	const stylesheetExts = new Set(['.css', '.less', '.sass', '.scss']);
	const skipped = new Set([...NON_WORKSPACE_DIRS, ...additionalSkips]);
	const files: string[] = [];
	const pending = [root];
	while (pending.length) {
		const curr = pending.pop()!;
		for (const entry of readdirSync(curr, { withFileTypes: true })) {
			const path = join(curr, entry.name);
			if (entry.isDirectory()) {
				if (!skipped.has(entry.name)) pending.push(path);
			} else if (entry.isFile() && stylesheetExts.has(extname(entry.name).toLowerCase())) files.push(path);
		}
	}
	return files.sort();
}

/**
 * Extracts module specifiers from source imports and stylesheet directives.
 *
 * @param file Source file to inspect.
 *
 * @return Package and relative module specifiers found in the file.
 */
function srcPackageSpecifiers(file: string): string[] {
	const text = readFileSync(file, 'utf8');
	const ext = extname(file).toLowerCase();
	const specifiers: string[] = [];
	const addLiteral = (node: ts.Node | undefined): void => {
		if (node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))) specifiers.push(node.text);
	};
	const visit = (node: ts.Node): void => {
		if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) addLiteral(node.moduleSpecifier);
		if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) addLiteral(node.argument.literal);
		if (ts.isCallExpression(node)) {
			if (node.expression.kind === ts.SyntaxKind.ImportKeyword) addLiteral(node.arguments[0]);
			if (ts.isIdentifier(node.expression) && node.expression.text === 'require') addLiteral(node.arguments[0]);
			if (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'resolve') {
				const resolver = node.expression.expression;
				if ((ts.isIdentifier(resolver) && resolver.text === 'require') || (ts.isMetaProperty(resolver) && resolver.keywordToken === ts.SyntaxKind.ImportKeyword && resolver.name.text === 'meta'))
					addLiteral(node.arguments[0]);
			}
		}
		ts.forEachChild(node, visit);
	};
	visit(
		ts.createSourceFile(
			file,
			ext === '.astro' ? (text.match(/^---\s*\r?\n([\s\S]*?)\r?\n---/u)?.[1] ?? '') : text,
			ts.ScriptTarget.Latest,
			true,
			ext === '.tsx' || ext === '.jsx' || ext === '.astro' ? ts.ScriptKind.TSX : ext === '.ts' || ext === '.mts' || ext === '.cts' ? ts.ScriptKind.TS : ts.ScriptKind.JS,
		),
	);
	if (['.css', '.scss', '.sass', '.less', '.astro'].includes(ext)) {
		for (const match of text.matchAll(/(?:@import|@use|@forward|@plugin)\s+(?:url\()?\s*["']([^"']+)["']/gu)) {
			if (match[1]) specifiers.push(match[1]);
		}
	}
	return specifiers;
}

/**
 * Reduces a module specifier to its external package name.
 *
 * @param specifier Source import specifier.
 *
 * @return External package name, or undefined for relative, absolute, or built-in imports.
 */
function packageNameFromSpecifier(specifier: string): string | undefined {
	if (!specifier || specifier.startsWith('.') || specifier.startsWith('/') || isBuiltin(specifier)) return undefined;
	const parts = specifier.split('/');
	return specifier.startsWith('@') ? (parts.length > 1 ? `${parts[0]}/${parts[1]}` : undefined) : parts[0];
}

// hygiene-ignore single-use -- Keep the documented loadKnipConfig declaration so its parameter and return contract remains attached.
/**
 * Loads Knip settings for the shared source-classification overlay.
 *
 * @param cfg hygiene configuration defining the repository root.
 * @param knipCfg Existing Knip configuration file, when present.
 *
 * @return Mutable Knip settings used for cwd selection and content-artifact patterns.
 */
function loadKnipCfg(cfg: HygieneCfg, knipCfg: string | undefined): Record<string, unknown> {
	if (!knipCfg) {
		const cfgPackage = resolve(cfg.configRoot ?? resolve(cfg.root, 'config'), 'package.json');
		const packagePath = existsSync(cfgPackage) ? cfgPackage : resolve(cfg.root, 'package.json');
		if (!existsSync(packagePath)) return {};
		const manifest = JSON.parse(readFileSync(packagePath, 'utf8')) as {
			knip?: unknown;
		};
		return manifest.knip && typeof manifest.knip === 'object' && !Array.isArray(manifest.knip) ? (manifest.knip as Record<string, unknown>) : {};
	}
	if (/\.jsonc?$/iu.test(knipCfg)) {
		const parsed = ts.parseConfigFileTextToJson(knipCfg, readFileSync(knipCfg, 'utf8'));
		if (parsed.error) throw new Error(`Could not parse Knip configuration ${knipCfg}: ${ts.flattenDiagnosticMessageText(parsed.error.messageText, '\n')}`);
		if (!parsed.config || typeof parsed.config !== 'object' || Array.isArray(parsed.config)) throw new Error(`Knip configuration must contain an object: ${knipCfg}`);
		return parsed.config as Record<string, unknown>;
	}
	if (/\.[cm]?js$/iu.test(knipCfg)) {
		const loaded = spawnSync(
			process.execPath,
			[
				'--input-type=module',
				'-e',
				"import { pathToFileURL } from 'node:url'; const loaded = await import(pathToFileURL(process.argv[1]).href); const config = loaded.default ?? loaded; process.stdout.write(JSON.stringify(config));",
				knipCfg,
			],
			{
				cwd: cfg.root,
				encoding: 'utf8' as const,
				maxBuffer: TOOL_OUTPUT_MAX_BUFFER,
			},
		);
		if (loaded.error || loaded.status !== 0) throw new Error(`Could not load Knip configuration ${knipCfg}: ${loaded.error?.message ?? loaded.stderr ?? loaded.status}`);
		try {
			const parsed = JSON.parse(loaded.stdout) as unknown;
			if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('configuration must export an object');
			return parsed as Record<string, unknown>;
		} catch (err) {
			throw new Error(`Could not read Knip configuration ${knipCfg}: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
		}
	}
	throw new Error(`Cannot apply shared source classification to Knip configuration ${knipCfg}; use a JSON, JSONC, or JavaScript config.`);
}

// hygiene-ignore single-use -- Keep the documented addConfiguredToolsToKnipConfig declaration so its parameter and return contract remains attached.
/**
 * Adds configured executable usage to the temporary Knip settings.
 *
 * @param cfg hygiene configuration that declares executable paths.
 * @param config Knip settings loaded for this run.
 *
 * @return Whether configured tool usage was added to the settings.
 */
function addConfiguredToolsToKnipCfg(cfg: HygieneCfg, config: Record<string, unknown>): boolean {
	const dependencyNames = new Set<string>();
	const binaryNames = new Set<string>();
	for (const configuredPath of Object.values(cfg.tools ?? {})) {
		if (!configuredPath) continue;
		const executableName = basename(configuredPath).replace(/\.exe$/iu, '');
		const dependencyName = executableName === 'tsc' ? 'typescript' : executableName;
		const executablePath = configuredToolPath(cfg, configuredPath);
		if (executablePath && toolDependencyOwner(cfg, executablePath, dependencyName)) dependencyNames.add(dependencyName);
		else binaryNames.add(executableName);
	}
	if (!dependencyNames.size && !binaryNames.size) return false;
	if (dependencyNames.size) config.ignoreDependencies = mergeKnipNames(config.ignoreDependencies, dependencyNames);
	if (binaryNames.size) config.ignoreBinaries = mergeKnipNames(config.ignoreBinaries, binaryNames);
	return true;
}

/**
 * Resolves a configured executable path from the repository or configuration package.
 *
 * @param cfg hygiene configuration defining the repository and tool-config roots.
 * @param configuredPath Executable path or command name from hygiene.json.
 *
 * @return Resolved executable path when it exists locally.
 */
function configuredToolPath(cfg: HygieneCfg, configuredPath: string): string | undefined {
	if (configuredPath.includes('/') || configuredPath.includes('\\')) {
		const path = isAbsolute(configuredPath) ? configuredPath : resolve(cfg.root, configuredPath);
		return existsSync(path) ? path : undefined;
	}
	return [resolve(cfg.root, 'node_modules', '.bin', configuredPath), resolve(cfg.configRoot ?? resolve(cfg.root, 'config'), 'node_modules', '.bin', configuredPath)].find(existsSync);
}

/**
 * Finds the nearest package manifest that declares a configured executable dependency.
 *
 * @param cfg hygiene configuration defining the repository boundary.
 * @param executablePath Resolved executable path.
 * @param dependencyName Package name inferred from the executable name.
 *
 * @return Owning package root when the dependency is declared.
 */
function toolDependencyOwner(cfg: HygieneCfg, executablePath: string, dependencyName: string): string | undefined {
	let dir = dirname(executablePath);
	while (dir === cfg.root || dir.startsWith(`${cfg.root}${sep}`)) {
		const manifestPath = join(dir, 'package.json');
		if (existsSync(manifestPath)) {
			const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
			if (
				['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'].some(f => {
					const deps = manifest[f];
					return !!deps && typeof deps === 'object' && dependencyName in deps;
				})
			)
				return dir;
		}
		if (dir === cfg.root) break;
		const parent = dirname(dir);
		if (parent === dir) break;
		dir = parent;
	}
	return undefined;
}

/**
 * Merges configured tool names into one Knip setting without duplicating existing entries.
 *
 * @param existing Existing Knip setting value.
 * @param additions Configured package or binary names used by Hygiene.
 *
 * @return Sorted unique names for the temporary Knip configuration.
 */
function mergeKnipNames(existing: unknown, additions: Set<string>): string[] {
	const names = new Set(Array.isArray(existing) ? existing.filter((n): n is string => typeof n === 'string') : typeof existing === 'string' ? [existing] : []);
	for (const name of additions) names.add(name);
	return [...names].sort();
}

// hygiene-ignore single-use -- Keep the documented knipWorkingDir declaration so its parameter and return contract remains attached.
/**
 * Selects the package root for Knip while preserving explicit repository workspaces.
 *
 * @param cfg hygiene configuration defining the repository and optional config root.
 * @param knipCfg Existing Knip configuration file, when present.
 * @param knipSettings Parsed Knip configuration used to detect root-relative workspaces.
 *
 * @return The directory Knip should use as its working root.
 */
function knipWorkingDir(cfg: HygieneCfg, knipCfg: string | undefined, knipSettings: Record<string, unknown>): string {
	const cfgRoot = resolve(cfg.configRoot ?? resolve(cfg.root, 'config'));
	const cfgPath = knipCfg ? relative(cfgRoot, knipCfg) : existsSync(join(cfgRoot, 'package.json')) ? '' : '..';
	const workspaces = knipSettings.workspaces;
	if (!!workspaces && typeof workspaces === 'object' && Object.keys(workspaces).length > 0) {
		const scored = [...new Set([cfgRoot, cfg.root])].map(r => ({
			root: r,
			score: knipWorkspaceRootScore(cfg.root, r, workspaces as Record<string, unknown>),
		}));
		scored.sort((l, r) => r.score - l.score);
		if (scored[0]!.score >= 0 && (scored.length === 1 || scored[0]!.score > scored[1]!.score)) return scored[0]!.root;
		if (existsSync(join(cfgRoot, 'package.json'))) return cfgRoot;
		return cfg.root;
	}
	let cfgMatches = 0;
	let repoMatches = 0;
	for (const pattern of [...(Array.isArray(knipSettings.entry) ? knipSettings.entry : []), ...(Array.isArray(knipSettings.project) ? knipSettings.project : [])]) {
		if (typeof pattern !== 'string') continue;
		const prefix = knipLiteralPrefix(pattern);
		if (!prefix) continue;
		if (existsSync(resolve(cfgRoot, prefix))) cfgMatches++;
		if (existsSync(resolve(cfg.root, prefix))) repoMatches++;
	}
	if (repoMatches > cfgMatches) return cfg.root;
	if (cfgMatches > repoMatches) return cfgRoot;
	if (cfgPath !== '..' && !cfgPath.startsWith(`..${sep}`) && !isAbsolute(cfgPath) && existsSync(join(cfgRoot, 'package.json'))) return cfgRoot;
	return cfg.root;
}

/**
 * Scores a candidate Knip working root against explicit workspace paths and source globs.
 *
 * @param repoRoot Hygiene repository boundary that candidate workspace paths must remain inside.
 * @param workingRoot Candidate directory Knip would interpret workspace paths from.
 * @param workspaces Knip workspace configuration keyed by relative package paths.
 *
 * @return A nonnegative score for in-repository workspace layouts, or `-1` when a workspace escapes.
 */
function knipWorkspaceRootScore(repoRoot: string, workingRoot: string, workspaces: Record<string, unknown>): number {
	const repo = resolve(repoRoot);
	const root = resolve(workingRoot);
	let score = 0;
	for (const [workspace, rawSettings] of Object.entries(workspaces)) {
		const workspacePrefix = knipLiteralPrefix(workspace);
		const workspacePath = resolve(root, workspacePrefix || '.');
		const workspaceRelative = relative(repo, workspacePath);
		if (workspaceRelative === '..' || workspaceRelative.startsWith(`..${sep}`) || isAbsolute(workspaceRelative)) return -1;
		if (existsSync(workspacePath)) score += 1;
		if (existsSync(join(workspacePath, 'package.json'))) score += 3;
		else if (existsSync(workspacePath) && readdirSync(workspacePath, { withFileTypes: true }).some(e => e.isDirectory() && existsSync(join(workspacePath, e.name, 'package.json')))) score += 2;
		if (workspacePrefix !== workspace || !rawSettings || typeof rawSettings !== 'object' || Array.isArray(rawSettings)) continue;
		const settings = rawSettings as { entry?: unknown; project?: unknown };
		for (const pattern of [...(Array.isArray(settings.entry) ? settings.entry : []), ...(Array.isArray(settings.project) ? settings.project : [])]) {
			if (typeof pattern !== 'string' || !pattern) continue;
			const literalPrefix = knipLiteralPrefix(pattern);
			const tgt = resolve(workspacePath, literalPrefix || '.');
			const tgtRelative = relative(repo, tgt);
			if (tgtRelative === '..' || tgtRelative.startsWith(`..${sep}`) || isAbsolute(tgtRelative)) return -1;
			if (existsSync(tgt)) score += literalPrefix !== pattern ? 1 : 2;
		}
	}
	return score;
}

/**
 * Returns the non-glob path prefix of a Knip workspace or source pattern.
 *
 * @param pattern Knip-relative path that may contain glob syntax.
 *
 * @return The path before its first wildcard token.
 */
function knipLiteralPrefix(pattern: string): string {
	const wildcardIndexes = ['*', '?', '{', '['].map(t => pattern.indexOf(t)).filter(i => i >= 0);
	return pattern.slice(0, wildcardIndexes.length ? Math.min(...wildcardIndexes) : pattern.length).replace(/[\\/]+$/u, '');
}

/**
 * Resolves a Knip-relative path to the repository-relative path used by Hygiene diagnostics.
 *
 * @param cfg hygiene configuration defining the repository root.
 * @param knipRoot Directory from which Knip ran.
 * @param path Path reported by Knip.
 *
 * @return Normalized repository-relative path.
 */
function knipRepoPath(cfg: HygieneCfg, knipRoot: string, path: string): string {
	return relative(cfg.root, resolve(knipRoot, path)).split(sep).join('/');
}

/**
 * Rejects malformed, missing, or out-of-repository paths in Knip's inventory.
 *
 * @param cfg hygiene configuration defining the repository boundary.
 * @param path Relative Knip path to validate.
 * @param label Description used in validation errors.
 *
 * @return The resolved absolute path inside the repository.
 */
function assertKnipPath(cfg: HygieneCfg, path: string, label: string): string {
	const absolute = resolve(cfg.root, path);
	const rel = relative(cfg.root, absolute);
	if (isAbsolute(path) || rel === '..' || rel.startsWith(`..${sep}`)) throw new Error(`Knip returned a ${label} path outside the repository: ${path}`);
	if (!existsSync(absolute)) throw new Error(`Knip returned a ${label} path that does not exist: ${path}`);
	const realRelative = relative(realpathSync(cfg.root), realpathSync(absolute));
	if (realRelative === '..' || realRelative.startsWith(`..${sep}`) || isAbsolute(realRelative)) throw new Error(`Knip returned a ${label} symlink outside the repository: ${path}`);
	return absolute;
}

/**
 * Checks whether a name is a configured framework-discovered route export.
 *
 * @param cfg hygiene configuration containing framework entry exports.
 * @param file Repository-relative source filename reported by Knip.
 * @param name Exported identifier to check.
 *
 * @return Whether the configured file or supported TypeScript route pattern includes the export.
 */
function isFrameworkEntryExport(cfg: HygieneCfg, file: string, name: string): boolean {
	const publicRoute = !basename(file).startsWith('_');
	return Object.entries(cfg.frameworkEntryExports ?? {}).some(([p, n]) => {
		return (
			(p === file ||
				(publicRoute && p.endsWith('/**/*.ts') && file.startsWith(p.slice(0, -8)) && file.endsWith('.ts')) ||
				(publicRoute && p.endsWith('/**/*.tsx') && file.startsWith(p.slice(0, -9)) && file.endsWith('.tsx'))) &&
			n.includes(name)
		);
	});
}
/**
 * Selects the TypeScript parser mode from a source filename's extension.
 *
 * @param file Source filename to classify.
 *
 * @return The JavaScript, JSX, TypeScript, or TSX compiler script kind.
 */
function deadCodeScriptKind(file: string): ts.ScriptKind {
	if (/\.tsx$/i.test(file)) return ts.ScriptKind.TSX;
	if (/\.jsx$/i.test(file)) return ts.ScriptKind.JSX;
	if (/\.(?:c|m)?js$/i.test(file)) return ts.ScriptKind.JS;
	return ts.ScriptKind.TS;
}
/**
 * Checks whether Knip identified a direct named export that can become private.
 *
 * @param file Absolute source filename containing the export.
 * @param name Exported identifier reported by Knip.
 *
 * @return Whether the export modifier can be removed without an ambiguous rewrite.
 */
function knipExportCanBeMadePrivate(file: string, name: string): boolean {
	if (!existsSync(file) || file.endsWith('.astro')) return false;
	const srcText = readFileSync(file, 'utf8');
	if (hasGenSrcHeader(srcText)) return false;
	const src = ts.createSourceFile(file, srcText, ts.ScriptTarget.Latest, true, deadCodeScriptKind(file));
	if ((src as ts.SourceFile & { parseDiagnostics: readonly ts.Diagnostic[] }).parseDiagnostics.length) throw new Error(`Cannot safely classify Knip export in unparsable source: ${file}`);
	for (const statement of src.statements) {
		if (!ts.canHaveModifiers(statement) || !ts.getModifiers(statement as ts.HasModifiers)?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
		if (ts.getModifiers(statement as ts.HasModifiers)?.some(m => m.kind === ts.SyntaxKind.DefaultKeyword)) continue;
		if (ts.isExportDeclaration(statement) && statement.exportClause && ts.isNamedExports(statement.exportClause)) {
			if (statement.exportClause.elements.some(e => e.name.text === name) && !SHARED_REGEX.test(srcText.slice(statement.exportClause.getStart(src), statement.exportClause.end))) return true;
		} else if (ts.isVariableStatement(statement)) {
			const dec = statement.declarationList.declarations[0];
			if (statement.declarationList.declarations.length === 1 && dec && ts.isIdentifier(dec.name) && dec.name.text === name) return true;
		} else if ('name' in statement && statement.name && ts.isIdentifier(statement.name) && statement.name.text === name) return true;
	}
	return false;
}

// hygiene-ignore single-use -- Keep the documented fixKnipExports declaration so its parameter and return contract remains attached.
/**
 * Removes only an unused export modifier that Knip identifies precisely.
 *
 * @param cfg hygiene configuration defining source scope and Knip output.
 * @param changedFiles Set updated with files whose export modifiers are removed.
 */
function fixKnipExports(cfg: HygieneCfg, changedFiles: Set<string>): void {
	const issues = readKnipIssues(cfg);
	const importedConsumers = importedExportConsumers(cfg);
	for (const issue of issues) {
		const exports = [...(Array.isArray(issue.exports) ? issue.exports : []), ...(Array.isArray(issue.types) ? issue.types : [])];
		if (!exports.length || issue.file.endsWith('.astro')) continue;
		const file = assertKnipPath(cfg, issue.file, 'finding source');
		const src = readFileSync(file, 'utf8');
		if (hasGenSrcHeader(src)) continue;
		const ast = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, deadCodeScriptKind(file));
		if ((ast as ts.SourceFile & { parseDiagnostics: readonly ts.Diagnostic[] }).parseDiagnostics.length) throw new Error(`Cannot safely fix Knip exports in unparsable source: ${issue.file}`);
		const edits: Array<{ start: number; end: number; text?: string }> = [];
		const removableNames = new Set(
			exports.filter(f => f && typeof f.name === 'string' && !isFrameworkEntryExport(cfg, issue.file, f.name) && !hasImportedExportConsumer(importedConsumers, file, f.name)).map(f => f.name),
		);
		const handledNames = new Set<string>();
		for (const statement of ast.statements) {
			if (!ts.isExportDeclaration(statement) || !statement.exportClause || !ts.isNamedExports(statement.exportClause)) continue;
			const removed = statement.exportClause.elements.filter(s => removableNames.has(s.name.text));
			if (!removed.length || SHARED_REGEX.test(src.slice(statement.exportClause.getStart(ast), statement.exportClause.end))) continue;
			for (const specifier of removed) handledNames.add(specifier.name.text);
			const retained = statement.exportClause.elements.filter(s => !removableNames.has(s.name.text));
			let end = statement.end;
			if (!retained.length) {
				if (src[end] === '\r' && src[end + 1] === '\n') end += 2;
				else if (src[end] === '\n') end++;
				edits.push({
					start: statement.getStart(ast),
					end,
					text: statement.moduleSpecifier && !statement.isTypeOnly ? `import ${statement.moduleSpecifier.getText(ast)}${src.slice(statement.moduleSpecifier.end, statement.end)}` : '',
				});
			} else {
				edits.push({
					start: statement.getStart(ast),
					end: statement.end,
					text: `${src.slice(statement.getStart(ast), statement.exportClause.getStart(ast))}{ ${retained.map(s => s.getText(ast)).join(', ')} }${src.slice(statement.exportClause.end, statement.end)}`,
				});
			}
		}
		for (const finding of exports) {
			if (!finding || typeof finding.name !== 'string' || !finding.name) throw new Error(`Knip returned malformed export findings for ${issue.file}`);
			if (!removableNames.has(finding.name) || isFrameworkEntryExport(cfg, issue.file, finding.name) || handledNames.has(finding.name)) continue;
			const dec = ast.statements.find(s => {
				if (!ts.canHaveModifiers(s) || !ts.getModifiers(s as ts.HasModifiers)?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)) return false;
				if (ts.getModifiers(s as ts.HasModifiers)?.some(m => m.kind === ts.SyntaxKind.DefaultKeyword)) return false;
				if (ts.isVariableStatement(s))
					return s.declarationList.declarations.length === 1 && ts.isIdentifier(s.declarationList.declarations[0]!.name) && s.declarationList.declarations[0]!.name.text === finding.name;
				return 'name' in s && s.name && ts.isIdentifier(s.name) && s.name.text === finding.name;
			});
			if (!dec || (finding.line && dec.getStart(ast) > ast.getPositionOfLineAndCharacter(finding.line - 1, 0))) continue;
			const modifier = ts.getModifiers(dec as ts.HasModifiers)?.find(i => i.kind === ts.SyntaxKind.ExportKeyword);
			if (modifier)
				edits.push({
					start: modifier.getStart(ast),
					end: src[modifier.end] === ' ' || src[modifier.end] === '\t' ? modifier.end + 1 : modifier.end,
				});
		}
		const uniqueEdits = [...new Map(edits.map(e => [e.start, e])).values()].sort((l, r) => r.start - l.start);
		if (uniqueEdits.length) {
			writeFileSync(
				file,
				uniqueEdits.reduce((t, e) => `${t.slice(0, e.start)}${e.text ?? ''}${t.slice(e.end)}`, src),
			);
			changedFiles.add(file);
		}
	}
}

/**
 * Finds export names that configured source files import and actually reference.
 */
const importedExportConsumerCache = new WeakMap<HygieneCfg, { signature: string; consumers: Map<string, Set<string>> }>();
/**
 * Builds a cache of exported names referenced by configured source consumers.
 *
 * @param cfg hygiene configuration defining roots, aliases, and skipped paths.
 *
 * @return Export names grouped by their resolved absolute source file.
 */
function importedExportConsumers(cfg: HygieneCfg): Map<string, Set<string>> {
	const srcFiles = filesFor(cfg, true).filter(p => C_M_JS_TS_X_CLASS_2.test(p) || p.endsWith('.astro'));
	const signature = srcFiles
		.map(f => {
			const stats = statSync(f);
			return `${f}:${stats.mtimeMs}:${stats.size}`;
		})
		.join('\n');
	const cached = importedExportConsumerCache.get(cfg);
	if (cached?.signature === signature) return cached.consumers;
	const consumers = new Map<string, Set<string>>();
	const compilerOpts: ts.CompilerOptions = {
		baseUrl: cfg.root,
		moduleResolution: ts.ModuleResolutionKind.Bundler,
		paths: Object.fromEntries(Object.entries(cfg.aliases ?? {}).map(([p, t]) => [p.endsWith('*') ? p : `${p}*`, [t.endsWith('*') ? t : `${t}*`]])),
	};
	const moduleResolutionCache = ts.createModuleResolutionCache(cfg.root, f => f, compilerOpts);
	const progressStep = Math.max(1, Math.ceil(srcFiles.length / 20));
	hygieneProgress('Knip import consumers', 0, srcFiles.length);
	for (const [srcIdx, file] of srcFiles.entries()) {
		if (srcIdx % progressStep === 0 || srcIdx + 1 === srcFiles.length) hygieneProgress('Knip import consumers', srcIdx + 1, srcFiles.length);
		const raw = readFileSync(file, 'utf8');
		const astro = file.endsWith('.astro') ? /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(raw) : null;
		if (file.endsWith('.astro') && !astro) continue;
		const markup = astro ? raw.slice(astro[0].length) : '';
		const src = ts.createSourceFile(file, astro?.[1] ?? raw, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
		/**
		 * Checks whether an Astro markup section contains the given identifier spelling.
		 *
		 * @param name Name or identifier spelling being checked.
		 *
		 * @return Whether the markup contains the identifier spelling.
		 */
		const markupUses = (name: string): boolean => Boolean(markup) && markup.includes(name);
		const referencedIds = new Set<string>();
		const namespaceProps = new Map<string, Set<string>>();
		const importTypeRefs: { specifier: string; name: string }[] = [];
		/**
		 * Collects value identifiers and namespace properties referenced by a source file.
		 *
		 * @param node Current syntax-tree node being inspected.
		 */
		const collectRefs = (node: ts.Node): void => {
			if (ts.isImportDeclaration(node)) return;
			if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
				const qualifier = node.qualifier;
				importTypeRefs.push({
					specifier: node.argument.literal.text,
					name: qualifier ? (ts.isIdentifier(qualifier) ? qualifier.text : qualifier.right.text) : '*',
				});
			}
			if (ts.isIdentifier(node)) referencedIds.add(node.text);
			if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
				const props = namespaceProps.get(node.expression.text) ?? new Set<string>();
				props.add(node.name.text);
				namespaceProps.set(node.expression.text, props);
			}
			ts.forEachChild(node, collectRefs);
		};
		collectRefs(src);
		for (const statement of src.statements) {
			if ((!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) || !statement.moduleSpecifier || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
			const resolved = ts.resolveModuleName(statement.moduleSpecifier.text, file, compilerOpts, ts.sys, moduleResolutionCache).resolvedModule?.resolvedFileName;
			if (!resolved) continue;
			const owner = resolve(resolved);
			const names = consumers.get(owner) ?? new Set<string>();
			if (ts.isExportDeclaration(statement) && statement.exportClause && ts.isNamedExports(statement.exportClause)) {
				for (const specifier of statement.exportClause.elements) names.add(specifier.propertyName?.text ?? specifier.name.text);
				consumers.set(owner, names);
				continue;
			}
			if (!ts.isImportDeclaration(statement)) continue;
			const bindings = statement.importClause?.namedBindings;
			if (!bindings) continue;
			if (ts.isNamedImports(bindings)) {
				for (const specifier of bindings.elements) {
					if (referencedIds.has(specifier.name.text) || markupUses(specifier.name.text)) names.add(specifier.propertyName?.text ?? specifier.name.text);
				}
			} else if (ts.isNamespaceImport(bindings)) {
				for (const prop of namespaceProps.get(bindings.name.text) ?? []) names.add(prop);
				if (markupUses(bindings.name.text)) for (const match of markup.matchAll(new RegExp(`\\b${bindings.name.text}\\.([A-Za-z_$][\\w$]*)`, 'g'))) names.add(match[1]!);
			}
			if (names.size) consumers.set(owner, names);
		}
		for (const { specifier, name } of importTypeRefs) {
			const resolved = ts.resolveModuleName(specifier, file, compilerOpts, ts.sys, moduleResolutionCache).resolvedModule?.resolvedFileName;
			if (!resolved) continue;
			const owner = resolve(resolved);
			const names = consumers.get(owner) ?? new Set<string>();
			names.add(name);
			consumers.set(owner, names);
		}
	}
	importedExportConsumerCache.set(cfg, { signature, consumers });
	return consumers;
}
/**
 * Checks direct, namespace, and import-type references to one exported name.
 *
 * @param importedConsumers Exported names found in importing source files.
 * @param file Absolute path of the module that declares the export.
 * @param name Export name to check.
 *
 * @return Whether an importing file references the name or the module namespace.
 */
function hasImportedExportConsumer(importedConsumers: Map<string, Set<string>>, file: string, name: string): boolean {
	const names = importedConsumers.get(resolve(file));
	return Boolean(names?.has(name) || names?.has('*'));
}
// hygiene-ignore single-use -- Keep the documented acceptTypeSafeEdits declaration so its parameter and return contract remains attached.
/**
 * Accepts proposed edits only when they add no TypeScript errors to changed files.
 *
 * @param program TypeScript program representing the original source.
 * @param proposed Proposed source text keyed by absolute filename.
 * @param orig Original source text for the same files.
 * @param onBatch Optional progress callback for each validation batch.
 *
 * @return Accepted source edits and filenames rejected by the type-safety check.
 */
function acceptTypeSafeEdits(
	program: ts.Program,
	proposed: Map<string, string>,
	orig: Map<string, string>,
	onBatch?: (checked: number, fileCount: number) => void,
): { accepted: Map<string, string>; rejected: Set<string> } {
	const rejected = new Set<string>();
	let checks = 0;
	/**
	 * Verifies a proposed edit batch and keeps it only when type safety is preserved.
	 *
	 * @param entries Source edits to verify together.
	 * @param base Accepted edit map used as the starting point for this trial.
	 *
	 * @return The accepted edits and files rejected by type-safety verification.
	 */
	const accept = (entries: [string, string][], base: Map<string, string>): Map<string, string> => {
		if (!entries.length) return base;
		onBatch?.(++checks, entries.length);
		const candidate = new Map(base);
		for (const [file, text] of entries) candidate.set(file, text);
		if (!deadCodeEditsIntroduceTypeErrs(program, candidate)) return candidate;
		if (entries.length === 1) {
			rejected.add(entries[0]![0]);
			return base;
		}
		const midpoint = Math.floor(entries.length / 2);
		return accept(entries.slice(midpoint), accept(entries.slice(0, midpoint), base));
	};
	return {
		accepted: accept(
			[...proposed].sort(([l], [r]) => l.localeCompare(r)),
			new Map([...proposed.keys()].map(f => [f, orig.get(f)!])),
		),
		rejected,
	};
}

// hygiene-ignore single-use -- Keep the documented runDeadCode declaration so its parameter and return contract remains attached.
/**
 * Runs every dead-code detector through one fix-and-verify boundary.
 *
 * @param cfg hygiene configuration defining source scope, tools, and policy exceptions.
 * @param fix Whether eligible changes should be written.
 * @param all Whether to inspect all configured source files.
 * @param verify Whether to rerun the detectors after applying fixes.
 * @param emit Whether to print stage headings and findings.
 * @param changedFileNames Optional caller-owned set updated with files changed by safe fixes.
 *
 * @return Remaining findings after any eligible fixes and verification.
 */
function runDeadCode(cfg: HygieneCfg, fix: boolean, all: boolean, verify = true, emit = true, changedFileNames?: Set<string>): DeadCodeFinding[] {
	if (emit) hygieneHeader('dead-code', `${fix ? 'Fixing safe cases and checking' : 'Read-only check of'} unused files, exports, declarations, and single-use code`);
	let verificationStarted = false;
	/**
	 * Starts the dead-code verification phase once per run.
	 *
	 */
	const beginVerification = (): void => {
		if (verificationStarted) return;
		verificationStarted = true;
		if (emit) hygieneHeader('dead-code/verification', 'Verify remaining unused files, exports, declarations, and single-use code');
	};
	const changedFiles = new Set<string>();
	const srcSnapshot = fix ? new Map(filesFor(cfg, true).map(f => [f, readFileSync(f, 'utf8')])) : new Map<string, string>();
	// hygiene-ignore single-use -- Snapshot the initial file inventory before autofixes can create or remove sources.
	const initialInventory = fix ? new Set(srcSnapshot.keys()) : new Set<string>();
	if (fix && emit && !outputPhase) console.error(`  Preparing TypeScript baseline for ${srcSnapshot.size} configured source files...`);
	const typeProgram = fix ? deadCodeTypeProgram(cfg) : null;
	if (fix && emit && !outputPhase) console.error('  TypeScript baseline ready.');
	const typeRejectedFiles = new Set<string>();
	const singleUseVerificationFindings: ReturnType<typeof singleUseFindings> = [];
	const eslintReportsByPath = new Map<string, EslintReport>();
	const eslintScannedContents = new Map<string, string>();
	let importedConsumersForRun: Map<string, Set<string>> | undefined;
	/**
	 * Scans selected files with ESLint and stores the source snapshot for later comparison.
	 *
	 * @param selectedFiles Optional file paths to limit the ESLint scan.
	 *
	 * @return ESLint reports for the selected files.
	 */
	const scanEslint = (selectedFiles?: string[]): EslintReport[] => {
		const reports = collectEslintReports(cfg, all, selectedFiles);
		for (const report of reports) {
			const f = resolve(report.filePath);
			eslintReportsByPath.set(f, report);
			eslintScannedContents.set(f, readFileSync(f, 'utf8'));
		}
		return reports;
	};
	/**
	 * Rescans files changed by the current safe-fix pass.
	 *
	 * @return Reports for files modified since their last ESLint scan.
	 */
	const scanDirtyEslintFiles = (): EslintReport[] => {
		const dirtyFiles = [...eslintScannedContents].filter(([f, c]) => existsSync(f) && readFileSync(f, 'utf8') !== c).map(([f]) => f);
		return dirtyFiles.length ? scanEslint(dirtyFiles) : [];
	};
	if (fix) {
		if (emit) hygieneHeader('dead-code/safe-fixes', 'Apply only mechanically proven fixes');
		if (hygieneCheckEnabled(cfg, 'knip')) {
			if (emit) hygieneHeader('dead-code/knip-fix', 'Removing only unambiguous unused export modifiers');
			fixKnipExports(cfg, changedFiles);
		}
		importedConsumersForRun = hygieneCheckEnabled(cfg, 'knip') || hygieneCheckEnabled(cfg, 'lint') ? importedExportConsumers(cfg) : undefined;
		if (hygieneCheckEnabled(cfg, 'lint')) {
			if (emit) hygieneHeader('dead-code/eslint-fix', 'Scan configured files and apply only safe unused-declaration fixes');
			let reportsToFix = scanEslint();
			for (let round = 0; round < 5; round++) {
				if (!reportsToFix.some(r => r.messages.some(m => m.ruleId === 'unused-imports/no-unused-vars'))) break;
				if (emit && !outputPhase) console.error(`  ESLint unused-declaration pass ${round + 1}/5...`);
				const passChangedFiles = new Set<string>();
				if (!fixUnusedDecs(cfg, reportsToFix, passChangedFiles, importedConsumersForRun)) break;
				for (const file of passChangedFiles) changedFiles.add(file);
				reportsToFix = scanDirtyEslintFiles();
			}
		}
		if (emit) hygieneHeader('dead-code/single-use', 'Scan declarations and references, classify candidates, and inline only proven cases');
		const singleUseChangedFiles = new Set<string>();
		fixSingleUseDecs(
			cfg,
			singleUseChangedFiles,
			(p, f) => {
				if (emit && !outputPhase) console.error(`  Single-use rewrite pass ${p} starting (${f} source files changed so far).`);
			},
			singleUseVerificationFindings,
		);
		for (const file of singleUseChangedFiles) changedFiles.add(file);
		const currInventory = new Set(filesFor(cfg, true));
		const trackedInitialInventory = [...initialInventory];
		if ([...currInventory].length !== trackedInitialInventory.length || trackedInitialInventory.some(f => !currInventory.has(f)))
			throw new Error('Dead-code autofix changed the configured source inventory; file creation or deletion is not an automatic dead-code fix.');
		const proposed = new Map<string, string>();
		for (const file of changedFiles) {
			const original = srcSnapshot.get(file);
			if (original === undefined || !existsSync(file)) throw new Error(`Dead-code autofix changed source inventory unexpectedly: ${relative(cfg.root, file)}`);
			const curr = readFileSync(file, 'utf8');
			if (curr !== original) proposed.set(file, curr);
		}
		if (verify) beginVerification();
		if (proposed.size) {
			if (!typeProgram) throw new Error('Dead-code edit validation requires its baseline TypeScript program.');
			if (emit && !outputPhase) console.error(`  Validating ${proposed.size} changed files against TypeScript diagnostics...`);
			const { accepted, rejected } = acceptTypeSafeEdits(typeProgram, proposed, srcSnapshot, (c, v) => {
				if (emit && !outputPhase) console.error(`  TypeScript safety check ${c} (${v} candidate files).`);
			});
			for (const file of rejected) {
				const original = srcSnapshot.get(file);
				if (original !== undefined) writeFileSync(file, original);
				typeRejectedFiles.add(relative(cfg.root, file));
				changedFiles.delete(file);
			}
			for (const [file, text] of accepted) if (readFileSync(file, 'utf8') !== text) writeFileSync(file, text);
		}
		if (verify) beginVerification();
		if (hygieneCheckEnabled(cfg, 'lint')) scanDirtyEslintFiles();
	}
	if (!verify) return [];
	beginVerification();
	const findings: DeadCodeFinding[] = [];
	if (hygieneCheckEnabled(cfg, 'knip')) {
		if (emit) hygieneHeader('dead-code/knip', 'Checking unused files, exports, dependencies, and reachability');
		findings.push(
			...(function collectKnipFindings(cfg: HygieneCfg, importedConsumers = importedExportConsumers(cfg)): DeadCodeFinding[] {
				const issues = readKnipIssues(cfg);
				const findings: DeadCodeFinding[] = [];
				for (const issue of issues) {
					const filePath = assertKnipPath(cfg, issue.file, 'finding source');
					for (const [kind, val] of Object.entries(issue)) {
						if (kind === 'file') continue;
						for (const i of flattenKnipItems(val) as {
							name: string;
							line?: number;
						}[]) {
							if (kind === 'exports' && isFrameworkEntryExport(cfg, issue.file, i.name)) continue;
							const autoFixable = (kind === 'exports' || kind === 'types') && !hasImportedExportConsumer(importedConsumers, filePath, i.name) && knipExportCanBeMadePrivate(filePath, i.name);
							findings.push({
								rule: `knip/${kind}`,
								file: kind === 'files' ? i.name : issue.file,
								line: i.line ?? 1,
								name: i.name,
								severity: 'error',
								autofixable: autoFixable,
								reason: autoFixable
									? 'Knip identifies an unconsumed named export with a direct, unambiguous declaration.'
									: kind === 'files'
										? 'Knip considers this file unreachable; file deletion can affect dynamic, generated, or framework references.'
										: hasImportedExportConsumer(importedConsumers, filePath, i.name)
											? 'Knip reports this export as unused, but a configured source consumer was found.'
											: `Knip reports an unused ${kind} that the safe export rewrite cannot identify unambiguously.`,
								agentAction: autoFixable
									? 'Run the canonical dead-code autofix; it should remove only this export modifier, then verify the declaration and its local uses remain intact.'
									: kind === 'files'
										? 'Inspect imports, dynamic loading, framework discovery, generated inventories, and tests. Delete this file only if those checks prove it unreachable; otherwise correct the explicit entry-point or source-discovery model.'
										: hasImportedExportConsumer(importedConsumers, filePath, i.name)
											? 'Reconcile the reported consumer with Knip configuration and module resolution. Preserve the export while it has a real consumer; do not add a broad ignore.'
											: `Inspect the exact ${kind} and its consumers. Remove it only if it is truly unused; otherwise add the concrete framework/public contract to the explicit entry model.`,
							});
						}
					}
				}
				return findings;
			})(cfg, importedConsumersForRun),
		);
	}
	if (hygieneCheckEnabled(cfg, 'lint')) {
		if (!fix) scanEslint();
		findings.push(...unusedDecFindings(cfg, [...eslintReportsByPath.values()]));
	}
	const finalSingleUseFindings = fix && !typeRejectedFiles.size ? singleUseVerificationFindings : singleUseFindings(cfg);
	for (const single of finalSingleUseFindings) {
		findings.push({
			rule: 'typescript/single-use',
			file: single.file,
			line: single.line,
			name: single.name,
			severity: 'error',
			autofixable: single.autofixable,
			reason: single.reason,
			agentAction: single.agentAction,
		});
	}
	for (const finding of docFindings(scopedCfg(cfg, true)).filter(i => i.kind === 'orphan'))
		findings.push({
			rule: 'tsdoc/detached',
			file: finding.file,
			line: finding.line,
			name: finding.name,
			severity: 'error',
			autofixable: false,
			reason: finding.reason,
			agentAction:
				'Attach this TSDoc to the declaration it describes when that relationship is clear; otherwise remove only this detached block. Preserve meaningful constraints and do not move it across unrelated code.',
		});
	const finalFindings = findings.map(f =>
		typeRejectedFiles.has(f.file) && f.autofixable
			? {
					...f,
					severity: 'error' as const,
					autofixable: false,
					reason: `The proposed rewrite in this file introduced TypeScript diagnostics and was rolled back: ${f.reason}`,
					agentAction: 'Inspect the exact declaration and proposed rewrite, preserve semantics and types, then apply a source-level fix or leave this case manual.',
				}
			: f,
	);
	if (emit)
		(function printDeadCodeFindings(findings: DeadCodeFinding[], typeSafetyVerified = true): void {
			if (reportStages) {
				const stage = reportStages.get('dead-code');
				if (stage) {
					stage.findings = findings.length;
					if (findings.length) stage.status = 'findings';
				}
			}
			if (!findings.length) {
				if (!outputPhase) console.error('  ✓ dead-code checks passed; no findings remain');
				return;
			}
			const errs = findings;
			const lines: string[] = [];
			for (const finding of [...findings].sort((l, r) => l.file.localeCompare(r.file) || l.line - r.line || l.rule.localeCompare(r.rule) || l.name.localeCompare(r.name))) {
				lines.push(`  - [ERROR] ${finding.rule}: ${finding.file}:${finding.line} ${finding.name}`);
				lines.push(`      Reason: ${finding.reason}`);
				lines.push(`      Autofix: ${!finding.autofixable ? 'not safe or not supported' : typeSafetyVerified ? 'available' : 'candidate; fix mode checks TypeScript before writing'}`);
				lines.push(`      Agent action: ${finding.agentAction}`);
			}
			lines.push(`  ${errs.length} error${errs.length === 1 ? '' : 's'}.`);
			if (outputPhase) {
				for (const line of lines.slice(0, -1)) recordHygieneDetail(line.replace(/^\s*-\s*/u, ''));
			} else for (const line of lines) console.error(line);
			if (errs.length) process.exitCode = 1;
		})(finalFindings, fix);
	if (fix && changedFileNames)
		for (const file of changedFiles) {
			const original = srcSnapshot.get(file);
			if (original !== undefined && existsSync(file) && readFileSync(file, 'utf8') !== original) changedFileNames.add(file);
		}
	return finalFindings;
}

/**
 * Dispatches the dead-code coordinator in fix or read-only mode.
 *
 * @param cfg hygiene configuration defining source scope and tools.
 * @param fix Whether eligible changes may be applied to source files.
 * @param all Whether to inspect all configured source files.
 *
 * @return Source files changed by the safe autofix pass.
 */
function runDeadCodeCmd(cfg: HygieneCfg, fix: boolean, all: boolean): string[] {
	const changedFiles = new Set<string>();
	printCheckStatus('dead-code', runDeadCode(cfg, fix, all, true, true, fix ? changedFiles : undefined).length);
	return [...changedFiles];
}

/**
 * Prints a grouped set of findings with one normalized line per issue.
 *
 * @param findings Findings produced by one hygiene stage.
 * @param fmt Converts one finding into a human-readable message.
 * @param advisory Whether the findings are informational and should not fail the stage.
 *
 * @return Nothing; findings are printed under the active check or directly to the console.
 */
function printFindings<T>(findings: readonly T[], fmt: (finding: T) => string, advisory = false): void {
	if (reportStages && reportStageName && findings.length && !advisory) {
		const stage = reportStages.get(reportStageName);
		if (stage) {
			stage.findings += findings.length;
			stage.status = 'findings';
		}
	}
	if (!findings.length) {
		if (!outputPhase) console.error('  ✓ clean');
		return;
	}
	if (outputPhase) {
		for (const finding of findings) recordHygieneDetail(fmt(finding));
	} else {
		const lines = findings.map(f => `  - ${compactOutput(fmt(f)).join(' ')}`);
		console.error(`  ${findings.length} ${advisory ? 'advisory finding' : 'error'}${findings.length === 1 ? '' : 's'}:`);
		for (const line of lines) console.error(line);
	}
}

/**
 * Runs one independent finding check and keeps failures from blocking later checks.
 *
 * @param name Check identifier shown in the output.
 * @param detail Human-readable description of the check.
 * @param check Function that collects findings.
 * @param fmt Converts one finding into a human-readable message.
 *
 * @return Findings produced by the check.
 */
function runFindingCheck<T>(name: string, detail: string, check: () => T[], fmt: (finding: T) => string): T[] {
	hygieneHeader(name, detail);
	try {
		const findings = check();
		printFindings(findings, fmt);
		if (findings.length) process.exitCode = 1;
		printCheckStatus(name, findings.length);
		return findings;
	} catch (err) {
		recordHygieneFail(name, err);
		printCheckStatus(name, 1);
		return [];
	}
}

/**
 * Reports missing GitHub data while respecting the caller's strict or advisory mode.
 *
 * @param detail Reason the GitHub report could not be completed.
 * @param blocking Whether the missing data should fail this run.
 */
function reportUnavailableGitHub(detail: string, blocking: boolean): void {
	updateGitHubStage(blocking ? 'failed' : 'skipped', 0);
	if (outputPhase) recordHygieneDetail(detail);
	else console.warn(`  GitHub: ${detail}`);
	if (blocking) {
		process.exitCode = 1;
		printCheckStatus('github', 1);
	} else printSkippedCheckStatus('github');
}

/**
 * Run the optional, read-only GitHub analytics stage.
 *
 * @param cfg hygiene configuration containing repositories and expected settings.
 * @param repos Repository overrides supplied to `hygiene github`.
 * @param explicit Whether GitHub reporting was requested as the command itself.
 * @param warn Whether findings should be reported without setting a failing exit code.
 */
function runGitHubCheck(cfg: HygieneCfg, repos: string[] = [], explicit = false, warn = false): void {
	hygieneHeader('github', 'Reading open issues, Dependabot, code scanning, and secret scanning alerts');
	const tgts = repos.length ? repos : (cfg.github?.repositories ?? [inferGitHubRepo(cfg.root)].filter((r): r is string => Boolean(r)));
	if (!tgts.length) {
		const detail = 'Set github.repositories in hygiene.json or pass --repository owner/name.';
		reportGitHubData = {
			schemaVersion: 1,
			generatedAt: new Date().toISOString(),
			state: 'partial',
			detail,
			repositories: [],
		};
		reportUnavailableGitHub(detail, !warn);
		return;
	}
	if (!hasGitHubAuth()) {
		const detail = 'GitHub CLI is unavailable or unauthenticated; run gh auth login or set GH_TOKEN.';
		reportGitHubData = {
			schemaVersion: 1,
			generatedAt: new Date().toISOString(),
			state: 'skipped',
			detail,
			repositories: [],
		};
		reportUnavailableGitHub(detail, explicit && !warn);
		return;
	}
	try {
		reportGitHubData = buildGitHubReport(tgts, cfg.github?.requiredFeatures);
		const findings = reportGitHubData.repositories.flatMap(r => r.findings);
		const failed = reportGitHubData.state === 'partial';
		updateGitHubStage(failed ? 'failed' : findings.length ? 'findings' : 'passed', findings.length);
		const blockingFindings = findings.some(f => f.category !== 'issue' && f.category !== 'setting');
		if (outputPhase) for (const line of fmtGitHubReport(reportGitHubData)) recordHygieneDetail(line);
		else for (const line of fmtGitHubReport(reportGitHubData)) console.warn(`  ${line}`);
		if (!warn && blockingFindings) process.exitCode = 1;
		if (failed && !warn) process.exitCode = 1;
		printCheckStatus('github', !warn && (blockingFindings || failed) ? 1 : 0);
	} catch (err) {
		const detail = err instanceof Error ? err.message : 'Unknown GitHub report error.';
		reportGitHubData = {
			schemaVersion: 1,
			generatedAt: new Date().toISOString(),
			state: 'partial',
			detail,
			repositories: [],
		};
		reportUnavailableGitHub(detail, !warn);
	}
}

/**
 * Update the JSON summary for the active GitHub report stage.
 *
 * @param status Result state to record.
 * @param findings Number of GitHub findings in the report.
 */
function updateGitHubStage(status: HygieneJsonReport['checks'][number]['status'], findings: number): void {
	const stage = reportStages?.get('github');
	if (stage) {
		stage.status = status;
		stage.findings = findings;
	}
}

// hygiene-ignore single-use -- Keep the documented inferGitHubRepo declaration so its parameter and return contract remains attached.
/**
 * Infer the current repository slug from its GitHub origin remote.
 *
 * @param root Repository root to inspect.
 *
 * @return The owner/name slug, or undefined for a non-GitHub remote.
 */
function inferGitHubRepo(root: string): string | undefined {
	return spawnSync('git', ['config', '--get', 'remote.origin.url'], {
		cwd: root,
		encoding: 'utf8',
		stdio: ['ignore', 'pipe', 'ignore'],
	})
		.stdout.trim()
		.match(/(?:github\.com[:/])([^/]+\/[^/]+?)(?:\.git)?$/i)?.[1];
}

// hygiene-ignore single-use -- Keep the documented runGenericChecks declaration so its parameter and return contract remains attached.
/**
 * Runs configured generic repository checks as part of the full hygiene command.
 *
 * @param cfg hygiene configuration selecting enabled generic checks and their policies.
 * @param fullCfg Full authored scope for architecture checks that must include unchanged files.
 * @param analysis Optional shared analysis context for regex checks in the same run.
 *
 * @return Nothing; blocking generic findings are reflected in the process exit code.
 */
function runGenericChecks(cfg: HygieneCfg, fullCfg: HygieneCfg, analysis?: HygieneAnalysis): void {
	const checks: [string, () => readonly GenericFinding[]][] = [];
	if (hygieneCheckEnabled(cfg, 'accessibility')) checks.push(['accessibility', () => accessibilityFindings(cfg, analysis)]);
	if (hygieneCheckEnabled(cfg, 'display-name')) checks.push(['display-name', () => displayNameFindings(cfg, analysis)]);
	if (cfg.performancePatterns && hygieneCheckEnabled(cfg, 'performance-patterns')) checks.push(['performance-patterns', () => performancePatternFindings(cfg, analysis)]);
	if (cfg.documentation?.cmdRoots?.length && hygieneCheckEnabled(cfg, 'documented-cmds')) checks.push(['documented-cmds', () => docCmdFindings(cfg)]);
	if (cfg.security && hygieneCheckEnabled(cfg, 'security')) checks.push(['security', () => securityFindings(cfg)]);
	if (cfg.repeatedClasses && hygieneCheckEnabled(cfg, 'repeated-classes')) checks.push(['repeated-classes', () => repeatedClassFindings(cfg, analysis)]);
	if (cfg.regexDedup && hygieneCheckEnabled(cfg, 'regex-dedup')) checks.push(['regex-dedup', () => regexFindings(cfg, analysis)]);
	if (cfg.uiPatterns && hygieneCheckEnabled(cfg, 'ui-patterns')) checks.push(['ui-patterns', () => uiPatternFindings(cfg, analysis)]);
	if (cfg.cssArchitecture && hygieneCheckEnabled(cfg, 'css-architecture')) checks.push(['css-architecture', () => cssArchitectureFindings(fullCfg)]);
	if (cfg.nonNativeArchitecture && hygieneCheckEnabled(cfg, 'non-native-architecture'))
		checks.push(['non-native-architecture', () => nonNativeArchitectureFindings(fullCfg, Boolean(cfg.cssArchitecture && hygieneCheckEnabled(cfg, 'css-architecture')))]);
	if (hygieneCheckEnabled(cfg, 'mapped-form-fields')) checks.push(['mapped-form-fields', () => mappedFormFieldsFindings(cfg)]);
	checks.push(['error-boundaries', () => errBoundaryFindings(cfg)]);
	for (const [name, check] of checks) {
		hygieneHeader(name, `Checking ${name.replace(G_REGEX(), ' ')}`);
		try {
			const findings = check();
			const advisory = name === 'performance-patterns' || name === 'ui-patterns';
			printFindings(
				findings,
				f =>
					`${'file' in f ? `${f.file}: ` : ''}${'message' in f ? `${'line' in f ? `${f.line}:${f.column} ` : ''}${f.message}` : 'component' in f ? `${f.line}:${f.column} ${f.component}: ${f.recommendation}` : 'method' in f ? `${f.line}:${f.column} ${f.method}(${f.receiver}): ${f.recommendation}` : 'cmd' in f ? `${f.line}: ${f.recommendation} (${f.cmd})` : 'value' in f ? `${f.count}x ${f.value} (${f.locations.join(', ')})` : 'source' in f ? `${f.count}x ${f.source} (${f.locations.join(', ')})` : 'pattern' in f ? `${f.pattern}: ${f.recommendation}` : 'controls' in f ? `${f.line}:${f.column} ${f.controls} sibling controls: ${f.reason}` : ''}`,
				advisory,
			);
			printCheckStatus(name, advisory ? 0 : findings.length);
			if (findings.length && !advisory) process.exitCode = 1;
		} catch (err) {
			recordHygieneFail(name, err);
			printCheckStatus(name, 1);
		}
	}
}

/**
 * Runs the configured Tailwind canonical-class check and records its CLI report stage.
 *
 * @param cfg hygiene configuration containing the Tailwind stylesheet and source roots.
 * @param fix Whether to write Tailwind's canonical class suggestions.
 *
 * @return Promise resolving when the diagnostic or autofix completes.
 */
function runTailwindCanonicalCheck(cfg: HygieneCfg, fix: boolean): Promise<void> {
	hygieneHeader('tailwind-canonical', `${fix ? 'Fixing and checking' : 'Checking'} canonical Tailwind classes`);
	let skipped = false;
	return runTailwindCanonical(cfg, fix, {
		quiet: Boolean(outputPhase),
		onFinding: recordHygieneDetail,
		onSkip: () => {
			skipped = true;
		},
	}).then(
		() => (skipped ? printSkippedCheckStatus('tailwind-canonical') : printCheckStatus('tailwind-canonical', 0)),
		(e: unknown) => {
			const stage = reportStages?.get('tailwind-canonical');
			if (stage) {
				stage.status = 'failed';
				stage.findings = Number(/failed with (\d+) suggestion/.exec(e instanceof Error ? e.message : '')?.[1] ?? 0);
			}
			throw e;
		},
	);
}

/**
 * Renames safe repository-local declarations and repairs matching references.
 *
 * @param cfg hygiene configuration defining source scope and naming protections.
 * @param all Whether to apply changes to every configured source file.
 *
 * @return Nothing; safe naming changes are written to source files.
 */
function fixNames(cfg: HygieneCfg, all: boolean): void {
	// TypeScript's parser does not understand Astro frontmatter. Keep Astro in
	// reporting/import scope, but never apply symbol renames to it.
	const allowed = new Set(
		filesFor(cfg, all).filter(
			f => !isProtectedPath(f, cfg.protectedPathParts) && !isProtectedFilename(f, cfg.protectedFilenames) && !f.endsWith('.astro') && !hasGenSrcHeader(readFileSync(f, 'utf8')),
		),
	);
	let program = ts.createProgram({
		rootNames: srcFiles(cfg).filter(f => C_M_JS_TS_X_CLASS_2.test(f)),
		options: {
			allowNonTsExtensions: true,
			allowJs: true,
			checkJs: false,
			jsx: ts.JsxEmit.Preserve,
			module: ts.ModuleKind.ESNext,
			moduleResolution: ts.ModuleResolutionKind.Bundler,
			skipLibCheck: true,
			target: ts.ScriptTarget.ESNext,
		},
	});
	let checker = program.getTypeChecker();
	// Import repair writes source files. Rebuild the AST afterward so every
	// subsequent text span is anchored to the current file contents.
	repairMissingImports(cfg, program, checker);
	program = ts.createProgram({
		rootNames: srcFiles(cfg).filter(f => C_M_JS_TS_X_CLASS_2.test(f)),
		options: {
			allowNonTsExtensions: true,
			allowJs: true,
			checkJs: false,
			jsx: ts.JsxEmit.Preserve,
			module: ts.ModuleKind.ESNext,
			moduleResolution: ts.ModuleResolutionKind.Bundler,
			skipLibCheck: true,
			target: ts.ScriptTarget.ESNext,
		},
	});
	checker = program.getTypeChecker();
	/**
	 * Identifies lowercase JSX element names that are intrinsic HTML tags.
	 *
	 * @param n Identifier or source value currently being analyzed.
	 *
	 * @return Whether the identifier names an intrinsic lowercase JSX tag.
	 */
	const isIntrinsicJsxTag = (n: ts.Identifier): boolean => {
		return (ts.isJsxOpeningLikeElement(n.parent) || ts.isJsxClosingElement(n.parent)) && n.parent.tagName === n && n.text.length > 0 && n.text[0] === n.text[0]!.toLowerCase();
	};
	// hygiene-ignore single-use -- Keep the documented canonical declaration so its parameter and return contract remains attached.
	/**
	 * Resolves an aliased symbol to its underlying declaration symbol.
	 *
	 * @param symbol TypeScript symbol to resolve when checking for aliases.
	 *
	 * @return The underlying symbol, or `undefined` when no symbol was found.
	 */
	const canonical = (symbol: ts.Symbol | undefined): ts.Symbol | undefined => (symbol && symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol);
	/**
	 * Gets the symbol bound to an identifier, including shorthand assignments.
	 *
	 * @param n Identifier or source value currently being analyzed.
	 *
	 * @return The bound symbol, when TypeScript can resolve one.
	 */
	const idSymbol = (n: ts.Identifier): ts.Symbol | undefined =>
		canonical(ts.isShorthandPropertyAssignment(n.parent) ? (checker.getShorthandAssignmentValueSymbol(n.parent) ?? checker.getSymbolAtLocation(n)) : checker.getSymbolAtLocation(n));
	/**
	 * Identifies identifiers used as property names rather than references.
	 *
	 * @param n Identifier or source value currently being analyzed.
	 *
	 * @return Whether the identifier is used as a property key or member name.
	 */
	const isPropName = (n: ts.Identifier): boolean =>
		(ts.isPropertyAccessExpression(n.parent) && n.parent.name === n) ||
		(ts.isQualifiedName(n.parent) && n.parent.right === n) ||
		((ts.isPropertyAssignment(n.parent) || ts.isMethodDeclaration(n.parent) || ts.isMethodSignature(n.parent)) && n.parent.name === n);
	/**
	 * Checks whether the initializer already references this declaration.
	 *
	 * @param n Identifier or source value currently being analyzed.
	 *
	 * @return Whether the initializer references the declaration being renamed.
	 */
	const hasInitShadow = (n: ts.Identifier): boolean => {
		if (!ts.isVariableDeclaration(n.parent) || !n.parent.initializer) return false;
		// hygiene-ignore single-use -- Resolve the declared symbol once before recursively inspecting initializer references.
		const tgt = checker.getSymbolAtLocation(n);
		let found = false;
		/**
		 * Collects identifiers and namespace property accesses used by a module.
		 *
		 * @param child Child syntax-tree node within the current initializer.
		 */
		const visit = (child: ts.Node): void => {
			if (found || child === n) return;
			if (ts.isIdentifier(child) && !isPropName(child) && child.text === n.text && checker.getSymbolAtLocation(child) === tgt) found = true;
			ts.forEachChild(child, visit);
		};
		visit(n.parent.initializer);
		return found;
	};
	/**
	 * Detects same-spelled initializer references that resolve to another declaration.
	 *
	 * @param n Identifier or source value currently being analyzed.
	 *
	 * @return Whether the initializer has a same-spelled reference to another symbol.
	 */
	const hasInitRefToOtherSymbol = (n: ts.Identifier): boolean => {
		if (!ts.isVariableDeclaration(n.parent) || !n.parent.initializer) return false;
		// hygiene-ignore single-use -- Resolve the declared symbol once before recursively checking differently bound references.
		const tgt = checker.getSymbolAtLocation(n);
		let found = false;
		/**
		 * Searches an initializer for a reference to the declared identifier.
		 *
		 * @param child Child syntax-tree node within the current initializer.
		 */
		const visit = (child: ts.Node): void => {
			if (found || child === n) return;
			if (ts.isIdentifier(child) && !isPropName(child) && child.text === n.text && checker.getSymbolAtLocation(child) !== tgt) found = true;
			ts.forEachChild(child, visit);
		};
		visit(n.parent.initializer);
		return found;
	};
	/**
	 * Checks whether a proposed name conflicts with an initializer declaration.
	 *
	 * @param n Identifier or source value currently being analyzed.
	 * @param suggestion Concise identifier spelling proposed by the naming rule.
	 *
	 * @return Whether the initializer contains a declaration that would collide with the suggestion.
	 */
	const hasInitRenameCollision = (n: ts.Identifier, suggestion: string): boolean => {
		if (!ts.isVariableDeclaration(n.parent) || !n.parent.initializer) return false;
		let found = false;
		/**
		 * Searches an initializer for a reference that resolves to a different symbol.
		 *
		 * @param child Child syntax-tree node within the current initializer.
		 */
		const visit = (child: ts.Node): void => {
			if (found) return;
			if (ts.isIdentifier(child) && !isPropName(child)) {
				const symbol = checker.getSymbolAtLocation(child);
				for (const dec of symbol?.declarations ?? []) {
					const name = 'name' in dec && ts.isIdentifier(dec.name as ts.Node) ? (dec.name as ts.Identifier) : undefined;
					if (name && name !== n && renameDec(name) === suggestion) {
						found = true;
						return;
					}
				}
			}
			ts.forEachChild(child, visit);
		};
		visit(n.parent.initializer);
		return found;
	};
	/**
	 * Checks module consumers for a conflicting initializer binding.
	 *
	 * @param n Identifier or source value currently being analyzed.
	 * @param suggestion Concise identifier spelling proposed by the naming rule.
	 *
	 * @return Whether a consumer initializer already binds the suggested name to the target.
	 */
	const hasInitConsumerCollision = (n: ts.Identifier, suggestion: string): boolean => {
		const tgt = checker.getSymbolAtLocation(n);
		if (!tgt) return false;
		const src = n.getSourceFile();
		if (!allowed.has(src.fileName)) return false;
		{
			let found = false;
			/**
			 * Checks whether an initializer already uses a proposed replacement name.
			 *
			 * @param n Identifier or source value currently being analyzed.
			 */
			const visit = (n: ts.Node): void => {
				if (found) return;
				if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === suggestion && n.initializer) {
					/**
					 * Searches a candidate initializer for a reference to the target symbol.
					 *
					 * @param child Child syntax-tree node within the current initializer.
					 */
					const check = (child: ts.Node): void => {
						if (found) return;
						if (ts.isIdentifier(child) && checker.getSymbolAtLocation(child) === tgt) found = true;
						ts.forEachChild(child, check);
					};
					check(n.initializer);
				}
				ts.forEachChild(n, visit);
			};
			visit(src);
			if (found) return true;
		}
		return false;
	};
	const protectedNames = new Set([...PROTECTED_IDS, ...(cfg.protectedIdentifiers ?? [])]);
	const exported = new Set<ts.Symbol>();
	for (const src of program.getSourceFiles()) {
		const module = checker.getSymbolAtLocation(src);
		if (module) for (const s of checker.getExportsOfModule(module)) exported.add(s.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(s) : s);
	}
	const replacements = new Map<ts.Symbol, string>();
	const renameSafetyByScope = new Map<ts.Node, { declared: Set<string>; proposals: Map<string, number> }>();
	for (const src of program.getSourceFiles()) {
		if (!allowed.has(src.fileName)) continue;
		/**
		 * Collects safe concise-name proposals for declarations in the source file.
		 *
		 * @param n Identifier or source value currently being analyzed.
		 */
		const inspect = (n: ts.Node): void => {
			if (ts.isIdentifier(n) && isRenamableDec(n)) {
				const scope = decScope(n);
				const safety = renameSafetyByScope.get(scope) ?? {
					declared: new Set<string>(),
					proposals: new Map<string, number>(),
				};
				safety.declared.add(n.text);
				const suggestion = renameDec(n);
				if (
					!n.text.startsWith('_') &&
					!protectedNames.has(n.text) &&
					!parameterRenameCapturesDefault(n, suggestion, checker) &&
					!hasInitShadow(n) &&
					!hasInitRefToOtherSymbol(n) &&
					!hasInitRenameCollision(n, suggestion) &&
					!hasInitConsumerCollision(n, suggestion)
				) {
					if (suggestion !== n.text && !isCallbackDec(n)) safety.proposals.set(suggestion, (safety.proposals.get(suggestion) ?? 0) + 1);
				}
				renameSafetyByScope.set(scope, safety);
			}
			ts.forEachChild(n, inspect);
		};
		inspect(src);
	}
	for (const src of program.getSourceFiles()) {
		if (!allowed.has(src.fileName)) continue;
		/**
		 * Applies eligible symbol renames after checking declaration-scope collisions.
		 *
		 * @param n Identifier or source value currently being analyzed.
		 */
		const inspect = (n: ts.Node): void => {
			if (ts.isIdentifier(n) && isRenamableDec(n) && !n.text.startsWith('_') && !protectedNames.has(n.text) && !hasInitShadow(n) && !hasInitRefToOtherSymbol(n)) {
				const suggestion = renameDec(n);
				if (parameterRenameCapturesDefault(n, suggestion, checker)) return;
				// Reject collisions in this declaration scope below, while allowing
				// the same concise name in an unrelated sibling function scope.
				if (hasInitRenameCollision(n, suggestion) || hasInitConsumerCollision(n, suggestion)) return;
				const safety = renameSafetyByScope.get(decScope(n));
				if (!isCallbackDec(n) && (safety?.declared.has(suggestion) || (safety?.proposals.get(suggestion) ?? 0) > 1)) return;
				const symbol = suggestion === n.text ? undefined : idSymbol(n);
				if (symbol && (!exported.has(symbol) || cfg.renameExports === true)) replacements.set(symbol, suggestion);
			}
			ts.forEachChild(n, inspect);
		};
		inspect(src);
	}
	const edits = new Map<string, ts.TextChange[]>();
	for (const src of program.getSourceFiles()) {
		if (!allowed.has(src.fileName)) continue;
		/**
		 * Collects source edits for references bound to renamed symbols.
		 *
		 * @param n Identifier or source value currently being analyzed.
		 */
		const inspect = (n: ts.Node): void => {
			if (ts.isIdentifier(n) && !isIntrinsicJsxTag(n)) {
				const replacement = replacements.get(idSymbol(n) as ts.Symbol);
				if (replacement && !(src.fileName.endsWith('.astro') && src.text.slice(n.end, n.end + 2) === '={' && src.text.lastIndexOf('---', n.getStart(src)) >= 0)) {
					const fileEdits = edits.get(src.fileName) ?? [];
					fileEdits.push({
						// Identifier `pos` can include a preceding delimiter (for example the
						// opening parenthesis of a call argument). Anchor edits from `end` so
						// expanding a shorthand binding cannot consume adjacent punctuation.
						span: { start: n.getStart(src), length: n.text.length },
						newText:
							!src.fileName.endsWith('.astro') &&
							(ts.isShorthandPropertyAssignment(n.parent) ||
								(ts.isBindingElement(n.parent) && n.parent.name === n && !n.parent.dotDotDotToken && !n.parent.propertyName && ts.isObjectBindingPattern(n.parent.parent)))
								? `${n.text}: ${replacement}`
								: replacement,
					});
					if (ts.isParameter(n.parent) && n.parent.name === n) {
						const docStart = n.parent.parent.getFullStart();
						const doc = src.text.slice(docStart, n.parent.parent.getStart(src));
						const pattern = new RegExp(`(@param\\s+(?:\\{[^}]*\\}\\s*)?)${n.text}\\b`, 'g');
						for (const match of doc.matchAll(pattern))
							fileEdits.push({
								span: {
									start: docStart + match.index! + match[1]!.length,
									length: n.text.length,
								},
								newText: replacement,
							});
					}
					edits.set(src.fileName, fileEdits);
				}
			}
			ts.forEachChild(n, inspect);
		};
		inspect(src);
	}
	for (const [fileName, fileEdits] of edits) {
		const src = readFileSync(fileName, 'utf8');
		const n = fileEdits.sort((a, b) => b.span.start - a.span.start).reduce((t, e) => `${t.slice(0, e.span.start)}${e.newText}${t.slice(e.span.start + e.span.length)}`, src);
		if (n !== src) writeFileSync(fileName, n);
	}
	// Renames have changed the source text, so discard the previous AST before
	// inspecting import spans. Otherwise an import edit can land in the wrong
	// token when a declaration changed length.
	program = ts.createProgram({
		rootNames: srcFiles(cfg).filter(f => C_M_JS_TS_X_CLASS_2.test(f)),
		options: {
			allowNonTsExtensions: true,
			allowJs: true,
			checkJs: false,
			jsx: ts.JsxEmit.Preserve,
			module: ts.ModuleKind.ESNext,
			moduleResolution: ts.ModuleResolutionKind.Bundler,
			skipLibCheck: true,
			target: ts.ScriptTarget.ESNext,
		},
	});
	checker = program.getTypeChecker();
	// Export renames can leave stale named imports when a consumer was already
	// out of sync. Repair only an absent import whose concise spelling is an
	// actual export of the same module; never guess across unrelated symbols.
	for (const src of program.getSourceFiles()) {
		if (!allowed.has(src.fileName)) continue;
		const fileEdits: ts.TextChange[] = [];
		/**
		 * Checks consumers for an existing initializer using the proposed local name.
		 *
		 * @param node Current syntax-tree node being inspected.
		 */
		const visit = (node: ts.Node): void => {
			if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && node.importClause?.namedBindings && ts.isNamedImports(node.importClause.namedBindings)) {
				const module = checker.getSymbolAtLocation(node.moduleSpecifier);
				const exportsByName = new Map((module ? checker.getExportsOfModule(module) : []).map(s => [s.name, s]));
				for (const specifier of node.importClause.namedBindings.elements) {
					const oldName = specifier.propertyName?.text ?? specifier.name.text;
					if (exportsByName.has(oldName)) continue;
					const concise = renameId(oldName);
					// Never guess a replacement for an unresolved module. A local-looking
					// specifier is not evidence that the concise spelling is exported.
					if (concise === oldName || !exportsByName.has(concise)) continue;
					const imported = specifier.propertyName ?? specifier.name;
					fileEdits.push({
						span: {
							start: imported.getStart(src),
							length: imported.text.length,
						},
						newText: concise,
					});
				}
			}
			ts.forEachChild(node, visit);
		};
		visit(src);
		if (fileEdits.length) {
			const srcText = readFileSync(src.fileName, 'utf8');
			const updated = fileEdits.sort((a, b) => b.span.start - a.span.start).reduce((t, e) => `${t.slice(0, e.span.start)}${e.newText}${t.slice(e.span.start + e.span.length)}`, srcText);
			if (updated !== srcText) writeFileSync(src.fileName, updated);
		}
	}
}

/**
 * Runs the core static hygiene checks against one source scope.
 *
 * @param cfg hygiene configuration defining checks, paths, and protections.
 * @param _strict Retained for call compatibility; all findings now fail hygiene.
 * @param all Whether to inspect every configured file instead of changed files.
 * @param analysis Optional analysis context for the selected source scope.
 *
 * @return Findings grouped by import, naming, alias, forwarding, and documentation checks.
 */
export function runHygiene(
	cfg: HygieneCfg,
	_strict = false,
	all = true,
	analysis?: HygieneAnalysis,
): {
	imports: ReturnType<typeof checkImports>;
	naming: ReturnType<typeof namingFindings>;
	aliases: ReturnType<typeof aliasFindings>;
	forwarding: ReturnType<typeof objectForwardingFindings>;
	documentation: ReturnType<typeof docFindings>;
} {
	void _strict;
	const scoped = scopedCfg(cfg, all);
	const ctx = analysis;
	const result = {
		imports: [] as ReturnType<typeof checkImports>,
		naming: [] as ReturnType<typeof namingFindings>,
		aliases: [] as ReturnType<typeof aliasFindings>,
		forwarding: [] as ReturnType<typeof objectForwardingFindings>,
		documentation: [] as ReturnType<typeof docFindings>,
	};
	let duplicateImports: ReturnType<typeof duplicateImportFindings> = [];
	let importGroups: ReturnType<typeof importGroupFindings> = [];
	if (hygieneCheckEnabled(cfg, 'import')) {
		hygieneHeader('imports', 'Checking local import resolution');
		let findings = 0;
		try {
			result.imports = checkImports(scoped);
			printFindings(result.imports, f => `Unresolved import: ${f.importer} -> ${f.specifier}`);
			findings += result.imports.length;
		} catch (error) {
			recordHygieneFail('imports', error);
			findings += 1;
		}
		try {
			duplicateImports = duplicateImportFindings(ctx?.files ?? filesFor(scoped, true));
			printFindings(duplicateImports, f => `Duplicate named import: ${f.file}:${f.line} repeats an import from ${f.module}`);
			findings += duplicateImports.length;
		} catch (error) {
			recordHygieneFail('imports', error);
			findings += 1;
		}
		try {
			importGroups = importGroupFindings(scoped);
			printFindings(importGroups, f => `Import groups: ${f.file}:${f.line}: ${f.reason}`);
			findings += importGroups.length;
		} catch (error) {
			recordHygieneFail('imports', error);
			findings += 1;
		}
		printCheckStatus('imports', findings);
	}
	if (hygieneCheckEnabled(cfg, 'name'))
		result.naming = runFindingCheck(
			'naming',
			'Checking concise, consistent symbol names',
			() => namingFindings(scoped, ctx),
			f => `Naming error: ${f.file}: ${f.name} -> ${f.suggestion}${f.reason ? `; ${f.reason}` : ''}`,
		);
	if (hygieneCheckEnabled(cfg, 'alias'))
		result.aliases = runFindingCheck(
			'aliases',
			'Checking for unnecessary compatibility aliases',
			() => aliasFindings(scoped, ctx),
			f => `Alias: ${f.file}:${f.line} ${f.kind} ${f.name} -> ${f.replacement}`,
		);
	if (hygieneCheckEnabled(cfg, 'forward'))
		result.forwarding = runFindingCheck(
			'forwarding',
			'Checking object-forwarding opportunities',
			() => objectForwardingFindings(scoped, ctx),
			f => `Forwarding error: ${f.file}:${f.line}:${f.column} ${f.callee} repeats ${f.source}.${f.properties.join(', ')}; ${f.recommendation}.`,
		);
	if (hygieneCheckEnabled(cfg, 'document'))
		result.documentation = runFindingCheck(
			'documentation',
			'Checking meaningful file, function, and parameter documentation',
			() => docFindings(scoped, ctx),
			f => `Documentation error: ${f.file}:${f.line}:${f.column} ${f.name}; ${f.reason}.`,
		);
	if (hygieneCheckEnabled(cfg, 'ui-recommendations')) {
		hygieneHeader('ui-recommendations', 'Checking for native controls that should use Terra Styling components');
		const uiRecommendations = uiComponentRecommendations(scoped);
		printFindings(uiRecommendations, f => `UI component error: ${f.file}:${f.line}:${f.column} <${f.element}> should use ${f.component} from '${f.import}'. ${f.reason}`);
		printCheckStatus('ui-recommendations', uiRecommendations.length);
		if (uiRecommendations.length) process.exitCode = 1;
	}
	if (result.imports.length || duplicateImports.length || importGroups.length || result.aliases.length || result.documentation.length > 0 || result.naming.length > 0 || result.forwarding.length > 0)
		process.exitCode = 1;
	return result;
}

/**
 * Applies documentation maintenance and optional formatting to the requested source scope.
 *
 * @param cfg Normalized hygiene configuration for the current repository.
 * @param opts CLI options controlling scope and writes.
 * @param quiet Whether the helper should omit the follow-up core hygiene pass.
 *
 * @return Nothing; maintenance and formatter failures are reflected in the process exit code.
 */
function runDocumentation(cfg: HygieneCfg, opts: HygieneOpts, quiet: boolean): void {
	if (!hygieneCheckEnabled(cfg, 'document')) return;
	hygieneHeader('documentation', 'Checking documentation structure and meaningful descriptions');
	if (!quiet) runHygiene(cfg, opts.strict, opts.all);
}

/**
 * Dispatches one hygiene CLI command after parsing its scope and autofix flags.
 *
 * @param cfg Normalized hygiene configuration for the current repository.
 * @param args CLI arguments to dispatch.
 *
 * @return A completion promise for asynchronous checks, or nothing for synchronous commands.
 */
export function runHygieneCli(cfg: HygieneCfg, args = process.argv.slice(2)): void | Promise<void> {
	validCliArgs(args);
	const reportIdx = args.indexOf('--report-json');
	const reportPath = reportIdx < 0 ? undefined : args[reportIdx + 1];
	const cmdArgs = reportIdx < 0 ? args : args.filter((_, i) => i !== reportIdx && i !== reportIdx + 1);
	if (!reportPath) return dispatchHygieneCli(cfg, cmdArgs);
	reportStages = new Map();
	reportStageName = undefined;
	reportGitHubData = undefined;
	/**
	 * Writes the collected hygiene stage results to the requested JSON report.
	 *
	 */
	const writeReport = (): void => {
		const executed = [...(reportStages?.values() ?? [])].filter(s => {
			if (s.name.includes('/') || s.name.startsWith('recommendation:')) return false;
			if (
				!hygieneCheckEnabled(
					cfg,
					(
						{
							imports: 'import',
							naming: 'name',
							aliases: 'alias',
							forwarding: 'forward',
							documentation: 'document',
							typecheck: 'type',
						} as Record<string, HygieneCheckName>
					)[s.name] ?? ((s.name.startsWith('command:') ? 'command' : s.name) as HygieneCheckName),
				)
			)
				return false;
			if (s.name === 'security' && !cfg.security) return false;
			if (s.name === 'repeated-classes' && !cfg.repeatedClasses) return false;
			if (s.name === 'tailwind-canonical' && !cfg.tailwindCanonical) return false;
			if (s.name === 'css-architecture' && !cfg.cssArchitecture) return false;
			if (s.name === 'regex-dedup' && !cfg.regexDedup) return false;
			if (s.name === 'ui-patterns' && !cfg.uiPatterns) return false;
			return true;
		});
		const capabilities = Object.entries(LANG_CAPABILITIES).flatMap(([l, c]) => [
			...Object.entries(c.checks).map(([n, i]) => ({
				language: l,
				kind: 'check' as const,
				name: n,
				...i,
			})),
			...Object.entries(c.autofixes).map(([n, i]) => ({
				language: l,
				kind: 'autofix' as const,
				name: n,
				...i,
			})),
		]);
		writeFileSync(
			resolve(cfg.root, reportPath),
			`${JSON.stringify(
				{
					schemaVersion: 1,
					generatedAt: new Date().toISOString(),
					command: cmdArgs.find(a => !a.startsWith('-')) ?? 'hygiene',
					scope: cmdArgs.includes('--all') || cmdArgs.includes('hygiene:all') ? 'all' : 'changed',
					checks: [
						...executed,
						...[
							'documentation',
							'format',
							'imports',
							'naming',
							'forwarding',
							'lint',
							'dead-code',
							'typecheck',
							'diff',
							'aliases',
							'security',
							'repeated-classes',
							'tailwind-canonical',
							'css-architecture',
							'regex-dedup',
							'ui-patterns',
							'github',
						]
							.filter(n => !executed.some(s => s.name === n))
							.map(n => ({
								name: n,
								status: 'skipped' as const,
								findings: 0,
							})),
						...capabilities
							.filter(i => i.kind === 'check' && i.status === 'not-applicable')
							.map(i => ({
								name: `${i.language}:${i.name}`,
								status: 'not-applicable' as const,
								findings: 0,
								reason: i.reason,
							})),
					],
					capabilities,
					...(reportGitHubData ? { github: reportGitHubData } : {}),
				} satisfies HygieneJsonReport,
				null,
				2,
			)}\n`,
		);
		reportStages = undefined;
		reportStageName = undefined;
	};
	try {
		const result = dispatchHygieneCli(cfg, cmdArgs);
		if (result instanceof Promise) return result.finally(writeReport);
	} catch (err) {
		writeReport();
		throw err;
	}
	writeReport();
}

// hygiene-ignore single-use -- Keep the documented runFullHygiene declaration so its parameter and return contract remains attached.
/**
 * Runs the full hygiene matrix in package-owned phase order.
 *
 * @param cfg Normalized repository configuration.
 * @param args Validated command arguments.
 * @param opts Scope and write controls parsed by the CLI.
 *
 * @return A promise only when the asynchronous Tailwind check is selected.
 */
function runFullHygiene(cfg: HygieneCfg, args: string[], opts: HygieneOpts): void | Promise<void> {
	process.exitCode = 0;
	hygieneCheckName = undefined;
	hygieneDetails = [];
	const profileResolution = opts.skipCommands ? { checks: [], skipped: [], failed: [] } : resLangProfiles(cfg);
	const profileToolResults = new Map<string, ReturnType<typeof inspectLangProfileTool>>();
	if (!opts.skipCommands) {
		reportSkippedLangChecks(cfg, profileResolution.skipped);
		reportFailedLangChecks(cfg, profileResolution.failed);
	}
	/**
	 * Runs the configured commands assigned to one hygiene phase.
	 *
	 * @param phase Hygiene phase whose configured commands should run.
	 *
	 * @return Number of configured command failures in the phase.
	 */
	const runConfiguredCmds = (phase: HygienePhase): number => runHygienePhase(cfg, phase, profileResolution.checks, profileToolResults);
	/**
	 * Checks whether a configured autofix is enabled for this invocation.
	 *
	 * @param check Hygiene invocation or check being evaluated.
	 *
	 * @return Whether the named autofix is enabled for this run.
	 */
	const fix = (check: HygieneAutofixName): boolean => hygieneAutofixEnabled(cfg, check, opts.fix);
	const scoped = scopedCfg(cfg, opts.all);
	if (opts.fix) {
		outputPhase = 'PREPARING SAFE FIXES';
		console.error('\nPREPARING SAFE FIXES');
		hygieneCheckName = 'Safe Fixes';
		hygieneDetails = [];
		startHygieneSpinner(hygieneCheckName);
	}
	let sFixFailed = false;
	/**
	 * Runs one safe-fix stage and records if that stage failed.
	 *
	 * @param name Name or identifier spelling being checked.
	 * @param action Safe-fix action to run under failure handling.
	 */
	const sFix = (name: string, action: () => void): void => {
		if (!continueAfterFail(name, action)) sFixFailed = true;
	};
	if (fix('duplicateImports') && hygieneCheckEnabled(cfg, 'import'))
		sFix('duplicate imports', () => {
			const removed = fixDuplicateImports(filesFor(cfg, opts.all));
			if (removed && !outputPhase) console.info(`Import fixer: ${removed} repeated declaration${removed === 1 ? '' : 's'} removed.`);
		});
	if (opts.fix && hygieneCheckEnabled(cfg, 'import')) sFix('import groups', () => void fixImportGroups(scoped));
	if (opts.fix && hygieneCheckEnabled(cfg, 'name') && fix('name'))
		sFix('naming', () => {
			if (namingFindings(scopedCfg(cfg, opts.all)).length) fixNames(cfg, opts.all);
		});
	if (fix('accessibility') && hygieneCheckEnabled(cfg, 'accessibility')) sFix('accessibility', () => fixAccessibleNames(scoped));
	if (fix('displayName') && hygieneCheckEnabled(cfg, 'display-name')) sFix('display-name', () => fixDisplayNames(scoped));
	if (fix('documentedCmds') && hygieneCheckEnabled(cfg, 'documented-cmds')) sFix('documented-cmds', () => fixDocCmds(cfg));
	if (fix('forward') && hygieneCheckEnabled(cfg, 'forward'))
		sFix('forwarding', () => {
			const result = fixObjectForwarding(scoped);
			if ((result.fixed || result.skipped) && !outputPhase)
				console.info(`Forwarding fixer: ${result.fixed} exact duplicates removed${result.skipped ? `; ${result.skipped} unsafe cases left unchanged` : ''}.`);
		});
	if (fix('repeatedClasses') && hygieneCheckEnabled(cfg, 'repeated-classes'))
		sFix('repeated-classes', () => {
			const result = fixRepeatedClasses(scoped);
			if ((result.fixed || result.skipped) && !outputPhase) console.info(`Class fixer: ${result.fixed} attributes replaced${result.skipped ? `; ${result.skipped} unsafe cases left unchanged` : ''}.`);
		});
	if (fix('regexDedup') && hygieneCheckEnabled(cfg, 'regex-dedup'))
		sFix('regex-dedup', () => {
			const result = fixRegexDedup(scoped);
			if ((result.fixed || result.skipped) && !outputPhase) console.info(`Regex fixer: ${result.fixed} literals replaced${result.skipped ? `; ${result.skipped} unsafe cases left unchanged` : ''}.`);
		});
	if (fix('lint') && hygieneCheckEnabled(cfg, 'lint')) sFix('lint', () => runLint(cfg, { ...opts, fix: true }, true, true));
	if (opts.fix && hygieneCheckEnabled(cfg, 'alias')) sFix('aliases', () => void aliasFindings(scoped, true));
	if (hygieneCheckEnabled(cfg, 'document'))
		sFix('documentation', () => {
			if (opts.fix && hygieneAutofixEnabled(cfg, 'document', opts.fix)) {
				for (const finding of docFindings(scopedCfg(cfg, opts.all)).filter(
					f =>
						f.name === '<TSDoc opening>' ||
						f.reason === 'add a blank line before this comment section' ||
						f.reason === 'merge duplicate section headings' ||
						f.reason === 'add a COMPONENTS section after imports and before the first component' ||
						f.reason === 'add a CLI section after imports and before the CLI entrypoint' ||
						f.reason === 'add a TESTS section after imports and before the first test' ||
						f.reason === 'group top-level type declarations under populated TYPES or domain sections after imports' ||
						f.reason === 'remove the empty section heading or add its source content' ||
						f.reason === 'remove the IMPORTS heading from a file without static imports' ||
						f.reason === 'add a TYPES section after imports and before Astro prop types' ||
						f.reason === 'add a CONFIG section after imports and types and before Astro values' ||
						f.reason === 'move the CONFIG section after Astro prop types',
				))
					docSrcFile(cfg, resolve(cfg.root, finding.file));
				if (filesFor(cfg, opts.all).length) runDocumentation(cfg, opts, true);
			} else {
				if (docFindings(scopedCfg(cfg, opts.all)).some(f => f.severity === 'error')) runDocumentation(cfg, opts, true);
			}
		});
	if (fix('errorBoundaries'))
		sFix('error-boundaries', () => {
			const fixed = fixErrBoundaries(scopedCfg(cfg, opts.all));
			if (fixed) console.info(`Error-boundary autofix: guarded React roots in ${fixed} file${fixed === 1 ? '' : 's'}.`);
		});
	if (opts.fix && !opts.skipCommands && profileResolution.checks.some(c => c.autofix)) sFix('native language fixes', () => runLangProfileFixes(cfg, profileResolution.checks, profileToolResults));
	if (opts.fix) {
		stopHygieneSpinner();
		console.error(`  ${sFixFailed ? '✗' : '✓'} Safe Fixes`);
		printHygieneDetails();
	}
	outputPhase = undefined;
	beginHygienePhase('Format');
	if (hygieneCheckEnabled(cfg, 'format')) continueAfterFail('format', () => runHygieneFmt(cfg, { ...opts, fix: fix('format') }, opts.all ? [] : filesFor(cfg, false)));
	if (!opts.skipCommands) continueAfterFail('format', () => void runConfiguredCmds('Format'));
	beginHygienePhase('Static hygiene');
	/**
	 * Runs the remaining dead-code, lint, analysis, and documentation checks.
	 *
	 */
	const continueStaticAndLater = (): void => {
		if (hygieneCheckEnabled(cfg, 'dead-code')) {
			let deadCodeChangedFiles: string[] = [];
			continueAfterFail('dead-code', () => {
				deadCodeChangedFiles = runDeadCodeCmd(cfg, hygieneAutofixEnabled(cfg, 'dead-code', opts.fix), opts.all);
			});
			if (deadCodeChangedFiles.length && hygieneCheckEnabled(cfg, 'format')) {
				// hygiene-ignore single-use -- Snapshot the earlier format failure before rerunning format after dead-code fixes.
				const fmtFailedBeforeDeadCode = reportStages?.get('format')?.status === 'failed';
				continueAfterFail('format', () => runHygieneFmt(cfg, { ...opts, fix: true }, deadCodeChangedFiles));
				if (fmtFailedBeforeDeadCode) {
					const fmtStage = reportStages?.get('format');
					if (fmtStage) fmtStage.status = 'failed';
				}
			}
		}
		if (hygieneCheckEnabled(cfg, 'lint')) continueAfterFail('lint', () => runLint(cfg, { ...opts, fix: false }, true, true));
		hygieneHeader('source-analysis', '');
		let analysis: HygieneAnalysis | undefined;
		try {
			analysis = createHygieneAnalysis(scoped);
			printCheckStatus('source-analysis', 0);
		} catch (err) {
			recordHygieneFail('source-analysis', err);
			printCheckStatus('source-analysis', 1);
		}
		continueAfterFail('static checks', () => runGenericChecks(scoped, cfg, analysis));
		continueAfterFail('static checks', () => void runHygiene(cfg, opts.strict, opts.all, analysis));
		if (!opts.skipCommands) continueAfterFail('static hygiene', () => void runConfiguredCmds('Static hygiene'));
		if (!opts.skipRecommendations) continueAfterFail('recommendations', () => runRecommendationCmds(cfg));
		beginHygienePhase('Tests');
		if (!opts.skipCommands) continueAfterFail('tests', () => void runConfiguredCmds('Tests'));
		beginHygienePhase('Framework / type checks');
		if (hygieneCheckEnabled(cfg, 'type') && (cfg.tools?.tsc || cfg.typecheckCommand))
			continueAfterFail('typecheck', () => {
				runTypecheck(cfg);
				if (cfg.typecheckExtensions?.length && !cfg.typecheckRoots?.length && !cfg.typecheckCommand) runProjectTypecheck(cfg);
			});
		if (!opts.skipCommands) continueAfterFail('framework checks', () => void runConfiguredCmds('Framework / type checks'));
		beginHygienePhase('Build');
		if (!opts.skipCommands) continueAfterFail('build', () => void runConfiguredCmds('Build'));
		beginHygienePhase('Repository health');
		if (!opts.skipCommands) continueAfterFail('repository health', () => void runConfiguredCmds('Repository health'));
		if (hygieneCheckEnabled(cfg, 'diff') && !hasCfgdGitDiffCheck(cfg))
			continueAfterFail('diff', () =>
				(function runDiffCheck(cfg: HygieneCfg): void {
					hygieneHeader('diff', 'Checking Git whitespace and patch errors');
					const status = run(cfg, 'git', ['-c', 'core.pager=cat', 'diff', '--check']);
					if (status) process.exitCode = status;
					printCheckStatus('diff', status ? 1 : 0);
				})(cfg),
			);
		if (hygieneCheckEnabled(cfg, 'github') && cfg.github?.repositories?.length) continueAfterFail('github', () => runGitHubCheck(cfg, [], false, args.includes('--warn')));
		console.error(`\n${process.exitCode ? '✗' : '✓'} Hygiene complete`);
		outputPhase = undefined;
	};
	if (cfg.tailwindCanonical && hygieneCheckEnabled(cfg, 'tailwind-canonical'))
		return runTailwindCanonicalCheck(cfg, fix('tailwindCanonical'))
			.catch((e: unknown) => {
				recordHygieneFail('tailwind-canonical', e);
				printCheckStatus('tailwind-canonical', 1);
			})
			.then(continueStaticAndLater);
	continueStaticAndLater();
}

/**
 * Route validated arguments to the requested hygiene command.
 *
 * @param cfg Normalized repository hygiene configuration.
 * @param args Validated CLI arguments.
 *
 * @return A completion promise for asynchronous checks, or nothing for synchronous commands.
 */
function dispatchHygieneCli(cfg: HygieneCfg, args: string[]): void | Promise<void> {
	validCliArgs(args);
	if (args.includes('--version') || args.includes('-v')) {
		console.info((JSON.parse(readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../package.json'), 'utf8')) as { version: string }).version);
		return;
	}
	if (args.includes('--help') || args.includes('-h')) {
		console.info('Usage: hygiene <command> [options]');
		console.info(
			'Commands include hygiene, history, github, document, format, lint, knip, types, single-use, dead-code, tailwind-canonical, security, error-boundaries, ui-recommendations, mapped-form-fields, non-native-architecture, css-architecture, and domain.',
		);
		console.info(
			'Options: --all, --warn, --fix, --safe-fix, --strict, --skip-commands, --skip-recommendations, --report-json <path>, --repository owner/name; history also accepts --branch <name> and --base-sha <sha>.',
		);
		return;
	}
	const cmd = args.find(a => !a.startsWith('-')) ?? 'hygiene';
	const opts: HygieneOpts = {
		fix: !args.includes('--warn') && (args.includes('--fix') || args.includes('--safe-fix')),
		all: args.includes('--all') || cmd === 'hygiene:all',
		strict: args.includes('--strict'),
		skipCommands: args.includes('--skip-commands'),
		skipRecommendations: args.includes('--skip-recommendations'),
	};
	/**
	 * Checks whether a configured autofix is enabled for this invocation.
	 *
	 * @param check Hygiene invocation or check being evaluated.
	 *
	 * @return Whether the named autofix is enabled for this run.
	 */
	const fix = (check: HygieneAutofixName): boolean => hygieneAutofixEnabled(cfg, check, opts.fix);
	if (
		cfg.tailwindCanonical &&
		hygieneCheckEnabled(cfg, 'tailwind-canonical') &&
		!['hygiene', 'hygiene:all', 'hygiene:baseline'].includes(cmd) &&
		['imports', 'hygiene:patterns', 'types:architecture'].includes(cmd)
	)
		return runTailwindCanonicalCheck(cfg, fix('tailwindCanonical')).then(() => {
			return dispatchHygieneCli(
				{
					...cfg,
					enabledChecks: { ...cfg.enabledChecks, 'tailwind-canonical': false },
				},
				args,
			);
		});
	if (cmd === 'github') {
		runGitHubCheck(
			cfg,
			(function optVals(args: string[], flag: string): string[] {
				return args.flatMap((a, i) => (a === flag && args[i + 1] ? [args[i + 1]!] : []));
			})(args, '--repository'),
			true,
			args.includes('--warn'),
		);
		return;
	}
	if (cmd === 'document' || cmd === 'maintain') {
		runDocumentation(cfg, opts, args.includes('--quiet'));
		if (hygieneCheckEnabled(cfg, 'format')) runHygieneFmt(cfg, { ...opts, fix: fix('format') }, args.slice(1));
		return;
	}
	if (cmd === 'format') {
		if (!hygieneCheckEnabled(cfg, 'format')) return;
		runHygieneFmt(cfg, { ...opts, fix: fix('format') }, args.slice(1));
		return;
	}
	if (cmd === 'naming') {
		if (hygieneCheckEnabled(cfg, 'name') && fix('name')) fixNames(cfg, opts.all);
		runHygiene(cfg, opts.strict, opts.all);
		return;
	}
	if (cmd === 'domain') {
		const name = args[args.indexOf('domain') + 1];
		if (!name) throw new Error('Pass a hygiene domain name.');
		runCfgdCmd(cfg, name);
		return;
	}
	if (cmd === 'single-use') {
		runDeadCodeCmd(cfg, hygieneAutofixEnabled(cfg, 'dead-code', opts.fix), opts.all);
		return;
	}
	if (cmd === 'dead-code') {
		runDeadCodeCmd(cfg, hygieneAutofixEnabled(cfg, 'dead-code', opts.fix), opts.all);
		return;
	}
	if (cmd === 'tailwind-canonical') {
		if (!hygieneCheckEnabled(cfg, 'tailwind-canonical') || !cfg.tailwindCanonical) return;
		return runTailwindCanonicalCheck(cfg, fix('tailwindCanonical'));
	}
	if (cmd === 'css-architecture') {
		if (!cfg.cssArchitecture || !hygieneCheckEnabled(cfg, 'css-architecture')) return;
		const findings = cssArchitectureFindings(cfg);
		hygieneHeader(cmd, 'Checking the single authored globals.css and component-owned Tailwind policy');
		printFindings(findings, finding => finding.file + ':' + finding.line + ':' + finding.column + ' ' + finding.message);
		printCheckStatus(cmd, findings.length);
		if (findings.length) process.exitCode = 1;
		return;
	}
	if (cmd === 'non-native-architecture') {
		if (!cfg.nonNativeArchitecture || !hygieneCheckEnabled(cfg, 'non-native-architecture')) return;
		const findings = nonNativeArchitectureFindings(cfg);
		hygieneHeader(cmd, 'Checking component-first source and flat styles directory');
		printFindings(findings, finding => `${finding.file}:${finding.line} ${finding.message}`);
		if (findings.length) process.exitCode = 1;
		return;
	}
	if (cmd === 'security' || cmd === 'repeated-classes' || cmd === 'regex-dedup' || cmd === 'ui-patterns' || cmd === 'mapped-form-fields') {
		if (cmd === 'repeated-classes' && fix('repeatedClasses')) {
			const result = fixRepeatedClasses(cfg);
			console.info(`  fixed ${result.fixed} class attributes${result.skipped ? `; ${result.skipped} unsafe cases left unchanged` : ''}`);
		}
		if (cmd === 'regex-dedup' && fix('regexDedup')) {
			const result = fixRegexDedup(cfg);
			console.info(`  fixed ${result.fixed} regex literals${result.skipped ? `; ${result.skipped} unsafe cases left unchanged` : ''}`);
		}
		if (cmd === 'security' || cmd === 'ui-patterns' || cmd === 'mapped-form-fields') {
			const findings = cmd === 'security' ? securityFindings(cfg) : cmd === 'ui-patterns' ? uiPatternFindings(cfg) : mappedFormFieldsFindings(cfg);
			hygieneHeader(cmd, `Checking ${cmd.replace(G_REGEX(), ' ')}`);
			printFindings(
				findings as readonly GenericFinding[],
				f =>
					`${'file' in f ? `${f.file}: ` : ''}${'message' in f ? f.message : 'component' in f ? `${f.line}:${f.column} ${f.component}: ${f.recommendation}` : 'method' in f ? `${f.line}:${f.column} ${f.method}(${f.receiver}): ${f.recommendation}` : 'cmd' in f ? `${f.line}: ${f.recommendation} (${f.cmd})` : 'value' in f ? `${f.count}x ${f.value} (${f.locations.join(', ')})` : 'source' in f ? `${f.count}x ${f.source} (${f.locations.join(', ')})` : 'pattern' in f ? `${f.pattern}: ${f.recommendation}` : ''}`,
				cmd === 'ui-patterns',
			);
			if (findings.length && cmd !== 'ui-patterns') process.exitCode = 1;
			return;
		}
		const findings = cmd === 'repeated-classes' ? repeatedClassFindings(cfg) : regexFindings(cfg);
		hygieneHeader(cmd, `Checking ${cmd.replace(G_REGEX(), ' ')}`);
		printFindings(
			findings as readonly GenericFinding[],
			f =>
				`${'file' in f ? `${f.file}: ` : ''}${'message' in f ? f.message : 'component' in f ? `${f.line}:${f.column} ${f.component}: ${f.recommendation}` : 'method' in f ? `${f.line}:${f.column} ${f.method}(${f.receiver}): ${f.recommendation}` : 'cmd' in f ? `${f.line}: ${f.recommendation} (${f.cmd})` : 'value' in f ? `${f.count}x ${f.value} (${f.locations.join(', ')})` : 'source' in f ? `${f.count}x ${f.source} (${f.locations.join(', ')})` : 'controls' in f ? `${f.line}:${f.column} ${f.controls} sibling controls: ${f.reason}` : 'pattern' in f ? f.pattern : ''}`,
		);
		if (findings.length) process.exitCode = 1;
		return;
	}
	if (cmd === 'ui-recommendations') {
		const findings = uiComponentRecommendations(cfg);
		console.error(`UI component findings (${findings.length})`);
		for (const finding of findings) {
			console.error(
				`  [ERROR] ${finding.file}:${finding.line}:${finding.column} <${finding.element}> should use ${finding.variant ? `<${finding.component} variant="${finding.variant}">` : `<${finding.component}>`} (import from '${finding.import}') — ${finding.reason}`,
			);
		}
		console.error(
			'Agent follow-up: scan the complete selected source scope for className props on Terra shared components, including existing call sites. Replace styling already covered by variants, sizes, or named props; keep layout and intentional one-off classes. Check component APIs—this native-control scan does not detect redundant classes.',
		);
		if (findings.length) process.exitCode = 1;
		return;
	}
	if (cmd === 'error-boundaries') {
		if (fix('errorBoundaries')) {
			const fixed = fixErrBoundaries(scopedCfg(cfg, opts.all));
			if (fixed) console.info(`Error-boundary autofix: guarded React roots in ${fixed} file${fixed === 1 ? '' : 's'}.`);
		}
		const findings = errBoundaryFindings(scopedCfg(cfg, opts.all));
		console.error(`React error-boundary findings (${findings.length})`);
		for (const finding of findings) console.error(`  [ERROR] ${finding.file}:${finding.line}:${finding.column} ${finding.message}`);
		if (findings.length) process.exitCode = 1;
		return;
	}
	if (cfg.hygieneCommands?.some(c => c.name === cmd)) {
		runCfgdCmd(cfg, cmd);
		return;
	}
	if (cmd === 'lint') return hygieneCheckEnabled(cfg, 'lint') ? runLint(cfg, { ...opts, fix: fix('lint') }) : undefined;
	if (cmd === 'knip') {
		runDeadCodeCmd(cfg, hygieneAutofixEnabled(cfg, 'dead-code', opts.fix), opts.all);
		return;
	}
	if (cmd === 'types') {
		if (!hygieneCheckEnabled(cfg, 'type')) return;
		runTypecheck(cfg, opts.all ? [] : filesFor(cfg, false));
		if (cfg.typecheckExtensions?.length && !cfg.typecheckRoots?.length) runProjectTypecheck(cfg);
		return;
	}
	if (cmd === 'imports' || cmd === 'hygiene:patterns' || cmd === 'types:architecture') {
		runHygiene(cfg, opts.strict, opts.all);
		return;
	}
	if (cmd === 'hygiene' || cmd === 'hygiene:all' || cmd === 'hygiene:baseline') return runFullHygiene(cfg, args, opts);
}

// hygiene-ignore single-use -- Keep the documented acquireHygieneLock declaration so its parameter and return contract remains attached.
/**
 * Prevents two fixing runs from writing the same checkout at once.
 *
 * @param root Repository root to lock.
 *
 * @return A callback that releases the lock.
 */
function acquireHygieneLock(root: string): () => void {
	const lockDir = join(tmpdir(), `hygiene-${createHash('sha256').update(root).digest('hex').slice(0, 24)}.lock`);
	for (let attempt = 0; attempt < 2; attempt++) {
		try {
			mkdirSync(lockDir);
			writeFileSync(join(lockDir, 'pid'), String(process.pid));
			return () => {
				const ownerFile = join(lockDir, 'pid');
				if (existsSync(ownerFile) && readFileSync(ownerFile, 'utf8') === String(process.pid)) rmSync(lockDir, { recursive: true, force: true });
			};
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
			let owner: number;
			try {
				owner = Number(readFileSync(join(lockDir, 'pid'), 'utf8'));
				if (owner > 0) process.kill(owner, 0);
			} catch (probe) {
				if ((probe as NodeJS.ErrnoException).code !== 'ESRCH')
					throw new Error(`Hygiene is already running for ${root}.`, {
						cause: probe,
					});
				rmSync(lockDir, { recursive: true, force: true });
				continue;
			}
			throw new Error(`Hygiene is already running for ${root} (PID ${owner}).`, { cause: err });
		}
	}
	throw new Error(`Could not acquire the Hygiene lock for ${root}.`);
}

/**
 * Captures new parser errors and restores only files damaged by an autofix.
 *
 * @param cfg hygiene configuration whose source files need protection.
 *
 * @return A callback that checks and restores damaged files.
 */
export function syntaxGuard(cfg: HygieneCfg): () => void {
	const exts = /\.(?:cjs|cts|js|jsx|mjs|mts|ts|tsx)$/;
	const before = snapshotFiles(
		cfg,
		srcFiles(cfg).filter(p => exts.test(p)),
	);
	const errs = (path: string, src: string): string[] => {
		return (
			ts.createSourceFile(
				path,
				src,
				ts.ScriptTarget.Latest,
				true,
				/\.tsx$/.test(path) ? ts.ScriptKind.TSX : /\.jsx$/.test(path) ? ts.ScriptKind.JSX : /\.[cm]?ts$/.test(path) ? ts.ScriptKind.TS : ts.ScriptKind.JS,
			) as ts.SourceFile & { parseDiagnostics: readonly ts.Diagnostic[] }
		).parseDiagnostics.map(d => `${d.code}:${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`);
	};
	return () => {
		for (const [path, orig] of before) {
			if (!existsSync(path)) continue;
			const curr = readFileSync(path, 'utf8');
			if (curr === orig) continue;
			const prior = errs(path, orig);
			const introduced = errs(path, curr).filter(m => !prior.includes(m));
			if (!introduced.length) continue;
			writeFileSync(path, orig);
			process.exitCode = 1;
			console.error(`Hygiene restored ${relative(cfg.root, path)} after an autofix introduced syntax errors: ${introduced.join('; ')}`);
		}
	};
}

/**
 * Loads the repository configuration and runs the CLI in one boundary call.
 *
 * @param file Optional path to the hygiene configuration file.
 * @param args CLI arguments passed to the dispatcher.
 *
 * @return A completion promise for asynchronous checks, or nothing for synchronous commands.
 */
export function runHygieneFromCfg(file?: string, args = process.argv.slice(2)): void | Promise<void> {
	validCliArgs(args);
	if (args.some(a => ['--version', '-v', '--help', '-h'].includes(a))) {
		runHygieneCli({} as HygieneCfg, args);
		return;
	}
	const reportIdx = args.indexOf('--report-json');
	const cmd = args.find((a, i) => (reportIdx < 0 || i !== reportIdx + 1) && !a.startsWith('-')) ?? 'hygiene';
	if (cmd === 'history') {
		const reportPath = reportIdx < 0 ? undefined : args[reportIdx + 1];
		if (!reportPath) throw new Error('hygiene history requires --report-json <path>.');
		const branch = optVal(args, '--branch');
		const baseSha = optVal(args, '--base-sha');
		writeHistReport(process.cwd(), reportPath, {
			...(branch ? { branch } : {}),
			...(baseSha ? { baseSha } : {}),
		});
		return;
	}
	const cfg = loadHygieneCfg(file);
	if (new Set(['hygiene', 'hygiene:all', 'hygiene:baseline', 'document', 'maintain', 'dead-code', 'knip', 'lint', 'naming', 'single-use']).has(cmd) && hygieneCheckEnabled(cfg, 'lint')) {
		if (!findEslintCfg(cfg.root, cfg.configRoot))
			throw new Error(
				`ESLint flat config is required for ${cmd}. Add eslint.config.js, eslint.config.mjs, or eslint.config.ts at ${cfg.root} or ${cfg.configRoot ?? resolve(cfg.root, 'config')} before running Terra Hygiene.`,
			);
	}
	if (args.includes('--warn')) {
		const result = runHygieneCli(cfg, args);
		if (result instanceof Promise)
			return result.finally(() => {
				process.exitCode = 0;
			});
		process.exitCode = 0;
		return;
	}
	if (!new Set(['hygiene', 'hygiene:all', 'hygiene:baseline']).has(cmd)) return runHygieneCli(cfg, args);
	const release = acquireHygieneLock(cfg.root);
	let valid: () => void;
	try {
		valid = syntaxGuard(cfg);
		const result = runHygieneCli(cfg, args);
		const finish = (): void => {
			try {
				valid();
			} finally {
				release();
			}
		};
		if (result instanceof Promise) return result.finally(finish);
		finish();
		return;
	} catch (err) {
		release();
		throw err;
	}
}

/**
 * Reject unknown commands and flags before loading configuration or invoking a fixer.
 *
 * @param args CLI arguments to validate before configuration or source changes.
 */
function validCliArgs(args: string[]): void {
	const reportIdx = args.indexOf('--report-json');
	if (reportIdx >= 0 && (!args[reportIdx + 1] || args[reportIdx + 1].startsWith('-') || args.lastIndexOf('--report-json') !== reportIdx)) throw new Error('--report-json requires one output path.');
	for (const flag of ['--branch', '--base-sha', '--repository']) {
		const idx = args.indexOf(flag);
		if (flag === '--repository') {
			for (const occurrence of args.flatMap((a, i) => (a === flag ? [i] : []))) {
				if (!args[occurrence + 1] || args[occurrence + 1].startsWith('-')) throw new Error(`${flag} requires an owner/name value.`);
			}
		} else if (idx >= 0 && (!args[idx + 1] || args[idx + 1].startsWith('-') || args.lastIndexOf(flag) !== idx)) throw new Error(`${flag} requires one value.`);
	}
	const cmdArgs = args.filter((_, i) => i !== reportIdx + 1 || reportIdx < 0);
	const cmd = cmdArgs.find(a => !a.startsWith('-')) ?? 'hygiene';
	const unknownFlags = cmdArgs.filter(a => a.startsWith('-') && !CLI_FLAGS.has(a));
	if (!CLI_CMDS.has(cmd) || unknownFlags.length) throw new Error(`Unknown hygiene CLI arguments: ${[...(!CLI_CMDS.has(cmd) ? [cmd] : []), ...unknownFlags].join(', ')}`);
}

/**
 * Read a single value following a validated CLI flag.
 *
 * @param args CLI arguments.
 * @param flag Flag whose following value is returned.
 *
 * @return The flag value, or undefined when the flag was not supplied.
 */
function optVal(args: string[], flag: string): string | undefined {
	const idx = args.indexOf(flag);
	return idx < 0 ? undefined : args[idx + 1];
}

/**
 * Runs Prettier after applying the hygiene package's safe structural formatting pass.
 *
 * @param cfg hygiene configuration defining formatter, scope, and print-width settings.
 * @param optsOrArgs Typed options or legacy CLI-style arguments.
 * @param args Additional CLI arguments when typed options are supplied.
 *
 * @return Nothing; formatter failures are reflected in the process exit code.
 */
export function runHygieneFmt(
	cfg: HygieneCfg,
	optsOrArgs: HygieneOpts | string[] = {
		fix: true,
		all: false,
		strict: false,
	},
	args: string[] = [],
): void {
	const legacyArgs = Array.isArray(optsOrArgs);
	const opts = legacyArgs
		? {
				fix: optsOrArgs.includes('--write') || !optsOrArgs.includes('--check'),
				all: optsOrArgs.includes('--all'),
				strict: false,
			}
		: optsOrArgs;
	const suppliedArgs = (legacyArgs ? optsOrArgs : args).filter(a => !['--all', '--warn', '--fix', '--safe-fix', '--strict'].includes(a));
	const suppliedTgts = suppliedArgs.filter((a, i) => a !== 'warn' || suppliedArgs[i - 1] !== '--log-level').filter(a => !a.startsWith('-'));
	const authoredTgts = (tgts: string[]): string[] =>
		tgts.filter(t => {
			const file = resolve(cfg.root, t);
			return !existsSync(file) || !statSync(file).isFile() || !hasGenSrcHeader(readFileSync(file, 'utf8'));
		});
	const fmtSuppliedTgts = suppliedTgts.flatMap(t => {
		if (/[?*{}[\]!]/u.test(t)) return [t];
		const absolute = resolve(cfg.root, t);
		if (existsSync(absolute) && statSync(absolute).isDirectory()) return authoredTgts(filesFor(cfg, opts.all).filter(f => resolve(f).startsWith(`${absolute}${sep}`)));
		return authoredTgts([t]);
	});
	const tgts = authoredTgts(fmtSuppliedTgts.length > 0 || suppliedTgts.length > 0 ? fmtSuppliedTgts : authoredTgts(filesFor(cfg, opts.all)));
	if (!tgts.length) return;
	const flags = [
		...(suppliedArgs.includes('--write') || suppliedArgs.includes('--check') ? [] : [opts.fix ? '--write' : '--check']),
		...(suppliedArgs.some(a => a.startsWith('--ignore-unknown')) ? [] : ['--ignore-unknown']),
		...(opts.fix && !(suppliedArgs.includes('--log-level') || suppliedArgs.some(a => a.startsWith('--log-level='))) ? ['--log-level=warn'] : []),
		...suppliedArgs.filter(a => !suppliedTgts.includes(a)),
		...tgts,
	].filter(a => a.startsWith('-'));
	hygieneHeader('format', `${opts.fix ? 'Fixing' : 'Checking'} formatting in ${tgts.length} source files`);
	const before = opts.fix ? snapshotFiles(cfg, tgts) : undefined;
	const fmt = toolPath(cfg, cfg.tools?.prettier, 'prettier');
	if (
		opts.fix &&
		spawnSync(fmt, ['--version'], {
			cwd: cfg.root,
			stdio: 'ignore',
			env: process.env,
		}).status === 0
	) {
		// Explicit formatter targets are already the authoritative scope. Avoid
		// querying Git for a temporary/non-repository fixture when collapsing its
		// structural sources before Prettier.
		// Generated files stay out of Prettier and its structural rewrites.
		const knownFiles = (fmtSuppliedTgts.length ? srcFiles(cfg) : filesFor(cfg, opts.all)).filter(f => !hasGenSrcHeader(readFileSync(f, 'utf8')));
		const directTgts = fmtSuppliedTgts.map(t => resolve(cfg.root, t));
		const collapseTgts = directTgts.length ? knownFiles.filter(f => directTgts.some(t => resolve(f) === t || resolve(f).startsWith(`${t}${sep}`))) : knownFiles;
		for (const file of collapseTgts) {
			const src = readFileSync(file, 'utf8');
			const spaced = normSectionCommentSpacing(src);
			if (spaced !== src) writeFileSync(file, spaced);
			if (!C_M_JS_TS_REGEX.test(file)) continue;
			collapseInlineIfs(file);
			collapseTypesAndObjects(file);
		}
	} else if (opts.fix) {
		const message = 'Prettier is unavailable; skipped object and type compaction.';
		if (outputPhase) recordHygieneDetail(message);
		else console.error(`  ${message}`);
	}
	let failed = false;
	let completed = 0;
	hygieneProgress('Prettier', completed, tgts.length);
	const prettierCfg = [
		'.prettierrc',
		'.prettierrc.json',
		'.prettierrc.yml',
		'.prettierrc.yaml',
		'.prettierrc.mjs',
		'.prettierrc.cjs',
		'prettier.config.js',
		'prettier.config.mjs',
		'prettier.config.cjs',
	]
		.flatMap(n => [resolve(cfg.configRoot ?? resolve(cfg.root, 'config'), n), resolve(cfg.root, n)])
		.find(p => existsSync(p));
	const prettierIgnore = [resolve(cfg.configRoot ?? resolve(cfg.root, 'config'), '.prettierignore'), resolve(cfg.root, '.prettierignore')].find(p => existsSync(p));
	const cfgArgs = [
		...(!flags.some(f => f === '--config' || f.startsWith('--config=')) && prettierCfg ? ['--config', prettierCfg] : []),
		...(!flags.some(f => f === '--ignore-path' || f.startsWith('--ignore-path=')) && prettierIgnore ? ['--ignore-path', prettierIgnore] : []),
	];
	const tgtBatches = argBatches(tgts);
	for (const tgtBatch of tgtBatches) {
		const status = run(cfg, fmt, [...flags, ...cfgArgs, ...tgtBatch], {
			quietSuccess: true,
		});
		completed += tgtBatch.length;
		hygieneProgress('Prettier', completed, tgts.length);
		if (status) {
			failed = true;
			process.exitCode = status;
		}
	}
	if (opts.fix && !failed && !flags.includes('--check')) {
		const checkFlags = [...flags.filter(f => f !== '--write'), '--check'];
		for (const tgtBatch of tgtBatches) {
			const checkArgs = [...checkFlags, ...cfgArgs, ...tgtBatch];
			const check = spawnSync(fmt, checkArgs, {
				cwd: cfg.root,
				stdio: 'ignore',
				env: process.env,
				maxBuffer: TOOL_OUTPUT_MAX_BUFFER,
			});
			if (!check.error && check.status === 0) continue;
			// Some Prettier plugins need a second write after structural transforms before output is stable.
			const retryStatus = run(cfg, fmt, [...flags, ...cfgArgs, ...tgtBatch], {
				quietSuccess: true,
			});
			if (retryStatus) {
				failed = true;
				process.exitCode = retryStatus;
				continue;
			}
			const verifiedStatus = run(cfg, fmt, checkArgs, { quietSuccess: true });
			if (verifiedStatus) {
				failed = true;
				process.exitCode = verifiedStatus;
			}
		}
	}
	if (failed && before) {
		for (const [file, orig] of before) {
			const path = resolve(cfg.root, file);
			if (existsSync(path) && readFileSync(path, 'utf8') !== orig) writeFileSync(path, orig);
		}
		const message = 'Prettier failed; restored source files because formatting did not complete.';
		if (outputPhase) recordHygieneDetail(message);
		else console.error(`  ${message}`);
	}
	if (before && !outputPhase) console.error(`  fixed ${changedFileCount(cfg, tgts, before)} files`);
	printCheckStatus('format', failed ? 1 : 0);
}

/**
 * Runs a configured TypeScript typecheck over either supplied files or the configured project.
 *
 * @param cfg hygiene configuration containing compiler, root, and extension settings.
 * @param args Optional source files to typecheck in a scoped invocation.
 *
 * @return Nothing; compiler failures are reflected in the process exit code.
 */
export function runTypecheck(cfg: HygieneCfg, args: string[] = []): void {
	if (cfg.typecheckCommand) {
		if (!args.length) runProjectTypecheck(cfg);
		return;
	}
	const tsc = cfg.tools?.tsc ?? 'tsc';
	// prettier-ignore
	const suppliedFiles = cfg.typecheckExtensions?.length
		? args.filter((f) => cfg.typecheckExtensions?.includes(f.slice(f.lastIndexOf('.'))) && (!cfg.typecheckRoots?.length || cfg.typecheckRoots.some((r) => f.startsWith(`${r}/`) || f.startsWith(`${r}\\`))),)
		: args;
	if (args.length && !suppliedFiles.length) return;
	// prettier-ignore
	const typecheckFiles = cfg.typecheckExtensions?.length
		? srcFiles(cfg).filter((f) => cfg.typecheckExtensions?.includes(f.slice(f.lastIndexOf('.'))) && (!cfg.typecheckRoots?.length || cfg.typecheckRoots.some((r) => f.startsWith(`${r}/`) || f.startsWith(`${r}\\`))),)
		: [];
	hygieneHeader('typecheck', `Checking ${args.length ? 'the selected source files' : 'the configured TypeScript project'}`);
	const result = spawnSync(
		toolPath(cfg, tsc, 'tsc'),
		typecheckFiles.length
			? [
					'--noEmit',
					'--allowJs',
					'--checkJs',
					'--strict',
					'--skipLibCheck',
					'--module',
					'ESNext',
					'--moduleResolution',
					'Bundler',
					'--target',
					'ESNext',
					'--allowImportingTsExtensions',
					...(args.length ? suppliedFiles : typecheckFiles),
				]
			: ['--noEmit', '-p', projectTsconfig(cfg)],
		{
			cwd: cfg.root,
			stdio: ['inherit', 'pipe', 'pipe'],
			maxBuffer: TOOL_OUTPUT_MAX_BUFFER,
		},
	);
	const status = result.status ?? 1;
	if (status) {
		const output = [...compactOutput(result.stdout?.toString() ?? ''), ...compactOutput(result.stderr?.toString() ?? '')];
		if (outputPhase) {
			recordHygieneDetail(`${toolPath(cfg, tsc, 'tsc')} failed (exit ${status})`);
			for (const line of output) recordHygieneDetail(line);
		} else {
			printChildOutput(result.stdout);
			printChildOutput(result.stderr);
		}
	}
	if (status) process.exitCode = 1;
	printCheckStatus('typecheck', status ? 1 : 0);
}
if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
	setHygieneProgressSuppressed(true);
	Promise.resolve(runHygieneFromCfg()).catch((e: unknown) => {
		stopHygieneSpinner();
		console.error(e instanceof Error ? e.message : e);
		process.exitCode = 1;
	});
}
