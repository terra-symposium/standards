/**
 * packages/hygiene/src/capabilities/languages/lib/language-profiles.ts
 * Built-in language profiles that connect repository sources to native hygiene tools.
 * Profiles are data records so future languages can reuse the command runner without
 * adding another parser or rewriting the JavaScript and TypeScript analysis.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { srcFiles } from '@terra-symposium/hygiene/core';

// TYPES
import type { HygieneAutofixName, HygieneCfg, HygieneCheckName } from '@terra-symposium/hygiene/core';

/*//////////////////////////////////////////////////
TYPES
//////////////////////////////////////////////////*/

/**
 * Tool executable and the minimum version a profile has been checked against.
 */
export type LangProfileTool = { command: string; versionArgs: string[]; minimumVersion: [number, number, number]; install: string };

/**
 * One native command supplied by a language profile.
 */
export type LangProfileCheck = {
	name: string;
	phase: 'Format' | 'Static hygiene' | 'Tests' | 'Framework / type checks' | 'Build' | 'Repository health';
	command: string;
	args: string[];
	hygieneChecks: HygieneCheckName[];
	autofix?: { name: LangAutofixName; command: string; args: string[] };
	tool?: LangProfileTool;
	fileExtensions?: string[];
	requiredFile?: string;
	requiresCompiledClasses?: boolean;
};

/**
 * Fixed aggregate phase that owns a profile check.
 */
export type LangHygienePhase = LangProfileCheck['phase'];

/**
 * Autofixes available to language profiles; authored TSDoc remains a manual documentation check.
 */
type LangAutofixName = Exclude<HygieneAutofixName, 'document'>;

/**
 * A profile check omitted because its source or optional project configuration is absent.
 */
export type SkippedLangCheck = { name: string; profileId: string; reason: string };

/**
 * Resolved native checks and skip explanations for the selected profiles.
 */
export type LangProfileResolution = { checks: (LangProfileCheck & { profileId: LangProfileId; files: string[] })[]; skipped: SkippedLangCheck[]; failed: SkippedLangCheck[] };

/**
 * Support status and explanation for one Hygiene capability in a language profile.
 */
export type LangCapability = { status: 'supported' | 'not-applicable'; provider: string; reason?: string };

/**
 * Union of the profile identifiers distributed by this package.
 */
export type LangProfileId = (typeof LANG_PROFILE_IDS)[number];

/**
 * Profile command after source discovery and placeholder expansion.
 */
export type ResolvedLangCheck = LangProfileCheck & { profileId: LangProfileId; files: string[] };

/**
 * Built-in check names that every language must explicitly support or explain as inapplicable.
 */
export const HYGIENE_CAPABILITY_CHECKS: readonly HygieneCheckName[] = [
	'document',
	'format',
	'import',
	'name',
	'forward',
	'accessibility',
	'display-name',
	'performance-patterns',
	'documented-cmds',
	'lint',
	'knip',
	'dead-code',
	'type',
	'recommend',
	'command',
	'diff',
	'alias',
	'security',
	'repeated-classes',
	'tailwind-canonical',
	'regex-dedup',
	'ui-patterns',
	'ui-recommendations',
	'non-native-architecture',
	'css-architecture',
	'github',
];

/**
 * Built-in autofixes that every language must explicitly support or explain as inapplicable.
 */
export const HYGIENE_CAPABILITY_AUTOFIXES: readonly LangAutofixName[] = [
	'duplicateImports',
	'format',
	'name',
	'lint',
	'knip',
	'dead-code',
	'alias',
	'forward',
	'repeatedClasses',
	'tailwindCanonical',
	'regexDedup',
	'accessibility',
	'displayName',
	'documentedCmds',
];

/**
 * Creates a capability entry implemented by shared runner behavior.
 *
 * @param provider Runner feature that supplies the check.
 *
 * @return A supported capability record.
 */
const shared = (provider = 'Terra Hygiene shared runner'): LangCapability => ({ status: 'supported', provider });
/**
 * Creates a capability entry implemented by a language-native tool.
 *
 * @param provider Native tool or configured command that supplies the check.
 *
 * @return A supported capability record.
 */
const native = (provider: string): LangCapability => ({ status: 'supported', provider });
/**
 * Creates an explicit capability entry for a check outside the language's scope.
 *
 * @param reason Why the check does not apply to this language.
 *
 * @return A not-applicable capability record.
 */
const notApplicable = (reason: string): LangCapability => ({ status: 'not-applicable', provider: 'none', reason });
const NO_NATIVE_FIX = 'No safe language-native autofix is provided for this check.';
const COMMON_SHARED_CHECKS: HygieneCheckName[] = ['documented-cmds', 'recommend', 'command', 'diff', 'github', 'non-native-architecture'];
const NOT_APPLICABLE_CHECK_REASONS: Partial<Record<HygieneCheckName, string>> = {
	forward: 'Object-forwarding analysis follows JavaScript and TypeScript syntax.',
	accessibility: 'Accessible-name analysis applies to JSX/TSX and UI framework semantics.',
	'display-name': 'Display-name analysis applies to JavaScript and TypeScript UI components.',
	knip: 'Knip analyzes JavaScript and TypeScript package exports and dependency graphs.',
	alias: 'Alias simplification follows JavaScript and TypeScript syntax.',
	'repeated-classes': 'Repeated-class analysis scans JSX/TSX class attributes.',
	'css-architecture': 'CSS architecture applies to UI projects with authored stylesheets.',
	'tailwind-canonical': 'Canonical class checks require a Tailwind UI project and its configured stylesheets.',
	'regex-dedup': 'Regex deduplication follows JavaScript and TypeScript regular-expression syntax.',
	'ui-patterns': 'UI pattern analysis applies to JavaScript and TypeScript UI components.',
	'ui-recommendations': 'UI recommendations analyze JavaScript and TypeScript UI components.',
};
// hygiene-ignore single-use -- Resolve the Checkstyle configuration path once from this module URL.
const CHECKSTYLE_CFG = fileURLToPath(new URL('../../hygiene-configs/checkstyle.xml', import.meta.url));
// hygiene-ignore single-use -- Resolve the PMD configuration path once from this module URL.
const PMD_CFG = fileURLToPath(new URL('../../hygiene-configs/pmd-rules.xml', import.meta.url));
const NATIVE_CHECKS: Record<LangProfileId, Partial<Record<HygieneCheckName, string>>> = {
	c: {
		document: 'Clang AST comment analysis',
		format: 'clang-format',
		import: 'clang-tidy misc-include-cleaner',
		name: 'clang-tidy readability checks',
		'performance-patterns': 'clang-tidy performance checks',
		lint: 'clang-tidy bugprone/readability checks',
		'dead-code': 'Clang Static Analyzer',
		type: 'Clang Static Analyzer and configured build',
		security: 'clang-tidy cert and analyzer checks',
	},
	java: {
		document: 'Checkstyle JavadocMethod',
		format: 'google-java-format',
		import: 'PMD import rules',
		name: 'PMD and Checkstyle',
		'performance-patterns': 'PMD performance rules',
		lint: 'PMD',
		'dead-code': 'PMD unused-code rules',
		type: 'configured Maven/Gradle build and SpotBugs',
		security: 'SpotBugs and PMD security rules',
	},
	python: {
		document: 'interrogate and pydoclint',
		format: 'Ruff formatter',
		import: 'Ruff import rules',
		name: 'Ruff naming rules',
		'performance-patterns': 'Ruff performance rules',
		lint: 'Ruff',
		'dead-code': 'Vulture',
		type: 'mypy',
		security: 'Bandit and Ruff security rules',
	},
};
const NATIVE_AUTOFIXES: Record<LangProfileId, Partial<Record<LangAutofixName, string>>> = {
	c: { format: 'clang-format -i' },
	java: { format: 'google-java-format --replace' },
	python: { format: 'Ruff formatter and Ruff --fix' },
};

/**
 * Full check and autofix disposition for every built-in language.
 */
export const LANG_CAPABILITIES: Record<'js-ts' | LangProfileId, { checks: Record<HygieneCheckName, LangCapability>; autofixes: Record<LangAutofixName, LangCapability> }> = {
	'js-ts': {
		checks: Object.fromEntries(HYGIENE_CAPABILITY_CHECKS.map(n => [n, shared(n === 'document' ? 'Terra Hygiene JS/TS documentation analyzer' : 'Terra Hygiene JS/TS analyzer')])) as Record<
			HygieneCheckName,
			LangCapability
		>,
		autofixes: Object.fromEntries(HYGIENE_CAPABILITY_AUTOFIXES.map(n => [n, n === 'documentedCmds' ? shared() : shared('Terra Hygiene JS/TS fixer')])) as Record<LangAutofixName, LangCapability>,
	},
	c: {
		checks: Object.fromEntries(
			HYGIENE_CAPABILITY_CHECKS.map(n => [
				n,
				COMMON_SHARED_CHECKS.includes(n)
					? shared()
					: NATIVE_CHECKS.c[n]
						? native(NATIVE_CHECKS.c[n]!)
						: notApplicable(NOT_APPLICABLE_CHECK_REASONS[n] ?? 'No C-native equivalent is supplied for this JavaScript and TypeScript source check.'),
			]),
		) as Record<HygieneCheckName, LangCapability>,
		autofixes: Object.fromEntries(
			HYGIENE_CAPABILITY_AUTOFIXES.map(n => [n, n === 'documentedCmds' ? shared() : NATIVE_AUTOFIXES.c[n] ? native(NATIVE_AUTOFIXES.c[n]!) : notApplicable(NO_NATIVE_FIX)]),
		) as Record<LangAutofixName, LangCapability>,
	},
	java: {
		checks: Object.fromEntries(
			HYGIENE_CAPABILITY_CHECKS.map(n => [
				n,
				COMMON_SHARED_CHECKS.includes(n)
					? shared()
					: NATIVE_CHECKS.java[n]
						? native(NATIVE_CHECKS.java[n]!)
						: notApplicable(NOT_APPLICABLE_CHECK_REASONS[n] ?? 'No Java-native equivalent is supplied for this JavaScript and TypeScript source check.'),
			]),
		) as Record<HygieneCheckName, LangCapability>,
		autofixes: Object.fromEntries(
			HYGIENE_CAPABILITY_AUTOFIXES.map(n => [n, n === 'documentedCmds' ? shared() : NATIVE_AUTOFIXES.java[n] ? native(NATIVE_AUTOFIXES.java[n]!) : notApplicable(NO_NATIVE_FIX)]),
		) as Record<LangAutofixName, LangCapability>,
	},
	python: {
		checks: Object.fromEntries(
			HYGIENE_CAPABILITY_CHECKS.map(n => [
				n,
				COMMON_SHARED_CHECKS.includes(n)
					? shared()
					: NATIVE_CHECKS.python[n]
						? native(NATIVE_CHECKS.python[n]!)
						: notApplicable(NOT_APPLICABLE_CHECK_REASONS[n] ?? 'No Python-native equivalent is supplied for this JavaScript and TypeScript source check.'),
			]),
		) as Record<HygieneCheckName, LangCapability>,
		autofixes: Object.fromEntries(
			HYGIENE_CAPABILITY_AUTOFIXES.map(n => [n, n === 'documentedCmds' ? shared() : NATIVE_AUTOFIXES.python[n] ? native(NATIVE_AUTOFIXES.python[n]!) : notApplicable(NO_NATIVE_FIX)]),
		) as Record<LangAutofixName, LangCapability>,
	},
};

/*//////////////////////////////////////////////////
DATA
//////////////////////////////////////////////////*/

/**
 * Installed profile identifiers accepted by `hygiene.json`.
 */
export const LANG_PROFILE_IDS = ['c', 'java', 'python'] as const;

/**
 * Opinionated starter checks and install guidance, kept as data for easy extension.
 */
export const LANG_PROFILES: readonly { id: LangProfileId; sourceExtensions: string[]; checks: LangProfileCheck[] }[] = [
	{
		id: 'c',
		sourceExtensions: ['.c', '.h'],
		checks: [
			{
				name: 'c-format',
				phase: 'Format',
				command: 'clang-format',
				args: ['--dry-run', '--Werror', '{files}'],
				hygieneChecks: ['format'],
				autofix: { name: 'format', command: 'clang-format', args: ['-i', '{files}'] },
				fileExtensions: ['.c', '.h'],
				tool: {
					command: 'clang-format',
					versionArgs: ['--version'],
					minimumVersion: [14, 0, 0],
					install: 'Install LLVM/Clang with your system package manager (for example, `brew install llvm` or `sudo apt-get install clang-format`).',
				},
			},
			{
				name: 'c-static-analysis',
				phase: 'Static hygiene',
				command: 'clang',
				args: ['--analyze', '-std=c11', '-Wall', '-Wextra', '-pedantic', '{files}'],
				hygieneChecks: ['type', 'dead-code', 'security'],
				fileExtensions: ['.c'],
				tool: {
					command: 'clang',
					versionArgs: ['--version'],
					minimumVersion: [14, 0, 0],
					install: 'Install LLVM/Clang with your system package manager (for example, `brew install llvm` or `sudo apt-get install clang`).',
				},
			},
			{
				name: 'c-clang-tidy',
				phase: 'Static hygiene',
				command: 'clang-tidy',
				args: [
					'--checks=-*,bugprone-*,cert-*,clang-analyzer-*,misc-include-cleaner,performance-*,readability-*',
					// Keep core analyzer defects fatal while legacy CERT, bugprone, and platform checks stay visible.
					'--warnings-as-errors=clang-analyzer-core-*',
					'{files}',
					'--',
					'-std=c11',
					'-Wall',
					'-Wextra',
					'-pedantic',
				],
				hygieneChecks: ['import', 'name', 'performance-patterns', 'lint', 'security'],
				fileExtensions: ['.c'],
				tool: {
					command: 'clang-tidy',
					versionArgs: ['--version'],
					minimumVersion: [14, 0, 0],
					install: 'Install LLVM/Clang with your system package manager (for example, `brew install llvm` or `sudo apt-get install clang-tidy`).',
				},
			},
		],
	},
	{
		id: 'java',
		sourceExtensions: ['.java'],
		checks: [
			{
				name: 'java-format',
				phase: 'Format',
				command: 'google-java-format',
				args: ['--dry-run', '--set-exit-if-changed', '{files}'],
				hygieneChecks: ['format'],
				autofix: { name: 'format', command: 'google-java-format', args: ['--replace', '{files}'] },
				tool: {
					command: 'google-java-format',
					versionArgs: ['--version'],
					minimumVersion: [1, 14, 0],
					install: 'On macOS, run `brew install google-java-format`; use a JDK at least as new as the Java source version.',
				},
			},
			{
				name: 'java-checkstyle',
				phase: 'Static hygiene',
				command: 'checkstyle',
				args: ['-c', CHECKSTYLE_CFG, '{files}'],
				hygieneChecks: ['document', 'import', 'name', 'lint'],
				tool: {
					command: 'checkstyle',
					versionArgs: ['--version'],
					minimumVersion: [10, 0, 0],
					install: 'On macOS, run `brew install checkstyle`; use the repository’s Maven or Gradle integration on other platforms.',
				},
			},
			{
				name: 'java-pmd',
				phase: 'Static hygiene',
				command: 'pmd',
				args: ['check', '-d', '{files}', '-R', PMD_CFG, '-f', 'text'],
				hygieneChecks: ['import', 'name', 'performance-patterns', 'lint', 'dead-code', 'security'],
				tool: { command: 'pmd', versionArgs: ['--version'], minimumVersion: [7, 0, 0], install: 'Install PMD 7 or add the PMD Maven/Gradle plugin to the repository.' },
			},
			{
				name: 'java-spotbugs',
				phase: 'Repository health',
				command: 'spotbugs',
				args: ['-textui', '-effort:max', '-low', '{classes}'],
				hygieneChecks: ['type', 'security'],
				requiresCompiledClasses: true,
				tool: { command: 'spotbugs', versionArgs: ['-version'], minimumVersion: [4, 8, 0], install: 'Install SpotBugs or configure the repository SpotBugs Maven/Gradle command.' },
			},
		],
	},
	{
		id: 'python',
		sourceExtensions: ['.py', '.pyi'],
		checks: [
			{
				name: 'python-format',
				phase: 'Format',
				command: 'ruff',
				args: ['format', '--check', '{files}'],
				hygieneChecks: ['format'],
				autofix: { name: 'format', command: 'ruff', args: ['format', '{files}'] },
				tool: { command: 'ruff', versionArgs: ['--version'], minimumVersion: [0, 1, 0], install: 'Add Ruff to the project with `uv add --dev ruff` or install it with `python -m pip install ruff`.' },
			},
			{
				name: 'python-lint',
				phase: 'Static hygiene',
				command: 'ruff',
				args: ['check', '--select=E,F,I,N,UP,B,PERF,S', '{files}'],
				hygieneChecks: ['import', 'name', 'performance-patterns', 'lint', 'security'],
				autofix: { name: 'lint', command: 'ruff', args: ['check', '--fix', '--select=E,F,I,N,UP,B,PERF,S', '{files}'] },
				tool: { command: 'ruff', versionArgs: ['--version'], minimumVersion: [0, 1, 0], install: 'Add Ruff to the project with `uv add --dev ruff` or install it with `python -m pip install ruff`.' },
			},
			{
				name: 'python-mypy',
				phase: 'Framework / type checks',
				command: 'mypy',
				args: ['{files}'],
				hygieneChecks: ['type'],
				tool: { command: 'mypy', versionArgs: ['--version'], minimumVersion: [1, 0, 0], install: 'Add mypy to the project with `uv add --dev mypy` or install it with `python -m pip install mypy`.' },
			},
			{
				name: 'python-bandit',
				phase: 'Static hygiene',
				command: 'bandit',
				args: ['-q', '{files}'],
				hygieneChecks: ['security'],
				tool: {
					command: 'bandit',
					versionArgs: ['--version'],
					minimumVersion: [1, 7, 0],
					install: 'Add Bandit to the project with `uv add --dev bandit` or install it with `python -m pip install bandit`.',
				},
			},
			{
				name: 'python-vulture',
				phase: 'Static hygiene',
				command: 'vulture',
				args: ['--min-confidence=80', '{files}'],
				hygieneChecks: ['dead-code'],
				tool: {
					command: 'vulture',
					versionArgs: ['--version'],
					minimumVersion: [2, 0, 0],
					install: 'Add Vulture to the project with `uv add --dev vulture` or install it with `python -m pip install vulture`.',
				},
			},
			{
				name: 'python-docstring-coverage',
				phase: 'Static hygiene',
				command: 'interrogate',
				args: ['--style=google', '--fail-under=100', '{files}'],
				hygieneChecks: ['document'],
				fileExtensions: ['.py', '.pyi'],
				tool: {
					command: 'interrogate',
					versionArgs: ['--version'],
					minimumVersion: [1, 7, 0],
					install: 'Add interrogate to the project with `uv add --dev interrogate` or install it with `python -m pip install interrogate`.',
				},
			},
			{
				name: 'python-docstring-signatures',
				phase: 'Static hygiene',
				command: 'pydoclint',
				args: ['--style=google', '--skip-checking-short-docstrings=False', '{files}'],
				hygieneChecks: ['document'],
				fileExtensions: ['.py', '.pyi'],
				tool: {
					command: 'pydoclint',
					versionArgs: ['--version'],
					minimumVersion: [0, 11, 0],
					install: 'Add pydoclint to the project with `uv add --dev pydoclint` or install it with `python -m pip install pydoclint`.',
				},
			},
		],
	},
];

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

/**
 * Checks whether a string names one of the profiles shipped by this package.
 *
 * @param id Profile identifier read from configuration.
 *
 * @return `true` when the identifier is a built-in profile.
 */
export function isLangProfileId(id: string): id is LangProfileId {
	return LANG_PROFILE_IDS.includes(id as LangProfileId);
}

/**
 * Resolves selected profiles against configured source roots and per-check file scopes.
 *
 * @param cfg Normalized repository configuration.
 *
 * @return Native commands that have source files, plus explicit skip reasons.
 */
export function resLangProfiles(cfg: HygieneCfg): LangProfileResolution {
	const result: LangProfileResolution = { checks: [], skipped: [], failed: [] };
	for (const profileId of cfg.languageProfiles ?? []) {
		const profile = LANG_PROFILES.find(c => c.id === profileId);
		if (!profile) continue;
		const candidateFiles = srcFiles({
			...cfg,
			extensions: profile.sourceExtensions,
			skippedDirectories: [...new Set([...(cfg.skippedDirectories ?? []), '.venv', 'venv', '__pycache__', '.tox', '.ruff_cache', '.pytest_cache', '.gradle', 'target', 'vendor', 'generated', 'out'])],
		});
		if (!candidateFiles.length) {
			for (const check of profile.checks) result.skipped.push({ name: check.name, profileId, reason: `no ${profileId} source files were found` });
			continue;
		}
		for (const check of profile.checks) {
			if (check.hygieneChecks.includes('document') && !profileHygieneCheckEnabled(cfg, 'document')) continue;
			if (check.requiredFile && !existsSync(resolve(cfg.root, check.requiredFile))) {
				result.failed.push({ name: check.name, profileId, reason: `required configuration ${check.requiredFile} is absent` });
				continue;
			}
			const files = check.fileExtensions ? candidateFiles.filter(f => check.fileExtensions!.some(e => f.endsWith(e))) : candidateFiles;
			if (check.args.includes('{files}') && !files.length) {
				result.skipped.push({ name: check.name, profileId, reason: 'no files matched this check' });
				continue;
			}
			result.checks.push({ ...check, args: check.args.flatMap(a => (a === '{files}' ? files : a === '{files-comma}' ? [files.join(',')] : [a])), profileId, files });
		}
	}
	// A configured source extension opts into that language's documentation checks; languageProfiles selects the full suite.
	if (profileHygieneCheckEnabled(cfg, 'document')) {
		for (const profile of LANG_PROFILES) {
			if (cfg.languageProfiles?.includes(profile.id)) continue;
			const exts = profile.sourceExtensions.filter(e => cfg.extensions.includes(e));
			if (!exts.length) continue;
			const files = srcFiles({ ...cfg, extensions: exts, skippedDirectories: [...(cfg.skippedDirectories ?? []), 'generated', 'vendor', 'target', 'out'] });
			if (!files.length) continue;
			for (const check of profile.checks.filter(c => c.hygieneChecks.includes('document'))) {
				if (check.requiredFile && !existsSync(resolve(cfg.root, check.requiredFile))) {
					result.failed.push({ name: check.name, profileId: profile.id, reason: `required configuration ${check.requiredFile} is absent` });
					continue;
				}
				const checkFiles = check.fileExtensions ? files.filter(f => check.fileExtensions!.some(e => f.endsWith(e))) : files;
				result.checks.push({
					...check,
					args: check.args.flatMap(a => (a === '{files}' ? checkFiles : a === '{files-comma}' ? [checkFiles.join(',')] : [a])),
					profileId: profile.id,
					files: checkFiles,
				});
			}
		}
	}
	return result;
}

/**
 * Applies the runner's opt-in defaults without importing its runtime module.
 *
 * @param cfg Normalized project hygiene configuration.
 * @param check hygiene check whose enablement should be evaluated.
 *
 * @return Whether the profile check should run under the configured toggle.
 */
function profileHygieneCheckEnabled(cfg: HygieneCfg, check: HygieneCheckName): boolean {
	if (check === 'accessibility' || check === 'display-name' || check === 'documented-cmds') return cfg.enabledChecks?.[check] === true;
	return cfg.enabledChecks?.[check] !== false;
}

/**
 * Confirms a profile tool exists and meets its declared minimum version.
 *
 * @param tool Tool requirement declared by a profile.
 * @param cwd Repository root used to run the version probe.
 *
 * @return Detected version on success, or an actionable prerequisite failure.
 */
export function inspectLangProfileTool(tool: LangProfileTool, cwd: string): { version?: string; error?: string } {
	const result = spawnSync(tool.command, tool.versionArgs, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
	if (result.error) return { error: `Required tool "${tool.command}" is unavailable. ${tool.install}` };
	if (result.status !== 0) return { error: `Could not read the version of "${tool.command}". ${tool.install}` };
	const detected = (function parseVer(output: string): [number, number, number] | undefined {
		const match = output.match(/(?:^|\D)(\d+)\.(\d+)(?:\.(\d+))?/u);
		if (!match) return undefined;
		return [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)];
	})(`${result.stdout ?? ''}\n${result.stderr ?? ''}`);
	if (!detected) return { error: `Could not parse the version reported by "${tool.command}". ${tool.install}` };
	if (
		(function compVers(detected: [number, number, number], min: [number, number, number]): number {
			for (let index = 0; index < detected.length; index++) {
				if (detected[index] !== min[index]) return detected[index]! - min[index]!;
			}
			return 0;
		})(detected, tool.minimumVersion) < 0
	)
		return { error: `"${tool.command}" ${detected.join('.')} is below the supported minimum ${tool.minimumVersion.join('.')}. ${tool.install}` };
	return { version: detected.join('.') };
}
