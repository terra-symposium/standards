/**
 * packages/hygiene/src/capabilities/core/config.ts
 * Loads and normalizes repository hygiene configuration.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { basename, dirname, resolve } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';

// TYPES
import type { HygieneCfg, HygieneScope } from './types.js';

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

/**
 * Loads the shared hygiene.json file and resolves its repository source scope.
 *
 * @param file Optional path to hygiene.json; otherwise the working directory and its config folder are checked.
 *
 * @return Parsed configuration with absolute root and source-root paths.
 */
export function loadHygieneCfg(file?: string): HygieneCfg {
	const defaultCfg = resolve(process.cwd(), 'hygiene.json');
	const path = resolve(file ?? (existsSync(defaultCfg) ? defaultCfg : resolve(process.cwd(), 'config/hygiene.json')));
	const raw = JSON.parse(readFileSync(path, 'utf8')) as Omit<HygieneCfg, 'root' | 'configRoot'> & { root?: string; configRoot?: string };
	const cfgDir = dirname(path);
	const implicitRoot = basename(cfgDir) === 'config' ? dirname(cfgDir) : cfgDir;
	const root = raw.root ? resolve(implicitRoot, raw.root) : implicitRoot;
	return {
		...raw,
		root,
		configRoot: raw.configRoot ? resolve(root, raw.configRoot) : cfgDir === implicitRoot ? resolve(root, 'config') : cfgDir,
		sourceRoots: (raw.sourceRoots ?? []).map(
			// @terra-test-source standards.hygiene.core.config.load-hygiene-cfg.source-roots
			p => resolve(root, p),
		),
		includeRoots: (raw.includeRoots ?? []).map(
			// @terra-test-source standards.hygiene.core.config.load-hygiene-cfg.include-roots
			p => resolve(root, p),
		),
		skippedDirectories: raw.skippedDirectories ?? [],
		skippedFiles: raw.skippedFiles ?? [],
		extensions: raw.cssArchitecture && raw.enabledChecks?.['css-architecture'] !== false ? [...new Set([...(raw.extensions ?? []), '.css'])] : (raw.extensions ?? []),
	};
}

/**
 * Resolves the shared scope fields accepted by every capability API.
 *
 * @param cfg Resolved configuration whose source-scope fields are shared with capability packages.
 *
 * @return The source root, include roots, skipped paths, and supported extensions.
 */
export function hygieneScope(cfg: HygieneCfg): HygieneScope {
	return {
		root: cfg.root,
		sourceRoots: cfg.sourceRoots,
		includeRoots: cfg.includeRoots,
		skippedDirectories: cfg.skippedDirectories,
		skippedFiles: cfg.skippedFiles,
		extensions: cfg.extensions,
	};
}

// @terra-test-source standards.hygiene.core.config.check-enabled
/**
 * Applies the aggregate runner's default and opt-in check semantics to a capability CLI.
 *
 * @param cfg Resolved configuration containing global and per-check enable switches.
 * @param check hygiene check whose enabled state is being queried.
 *
 * @return Whether the selected capability should run under this configuration.
 */
export function capabilityCheckEnabled(
	cfg: HygieneCfg,
	check:
		| 'document'
		| 'format'
		| 'import'
		| 'name'
		| 'forward'
		| 'accessibility'
		| 'display-name'
		| 'performance-patterns'
		| 'documented-cmds'
		| 'lint'
		| 'knip'
		| 'dead-code'
		| 'type'
		| 'recommend'
		| 'command'
		| 'diff'
		| 'alias'
		| 'security'
		| 'repeated-classes'
		| 'tailwind-canonical'
		| 'regex-dedup'
		| 'ui-patterns'
		| 'ui-recommendations'
		| 'mapped-form-fields'
		| 'non-native-architecture'
		| 'css-architecture'
		| 'error-boundaries'
		| 'github',
): boolean {
	if (check === 'error-boundaries') return true;
	if (check === 'accessibility' || check === 'display-name' || check === 'documented-cmds') return cfg.enabledChecks?.[check] === true;
	return cfg.enabledChecks?.[check] !== false;
}

// @terra-test-source standards.hygiene.core.config.autofix-enabled
/**
 * Applies hygiene.json autofix opt-outs together with the CLI's write mode.
 *
 * @param cfg Resolved configuration containing per-fixer opt-outs.
 * @param fix Autofix name whose configured state is being queried.
 * @param cliFix Whether the caller requested write mode for this invocation.
 *
 * @return Whether the selected fixer may write changes.
 */
export function capabilityAutofixEnabled(
	cfg: HygieneCfg,
	fix:
		| 'format'
		| 'name'
		| 'lint'
		| 'knip'
		| 'dead-code'
		| 'alias'
		| 'forward'
		| 'repeatedClasses'
		| 'tailwindCanonical'
		| 'regexDedup'
		| 'accessibility'
		| 'displayName'
		| 'documentedCmds'
		| 'duplicateImports'
		| 'errorBoundaries',
	cliFix = true,
): boolean {
	if (fix === 'errorBoundaries') return cliFix;
	return cliFix && cfg.autofix?.[fix] !== false;
}

/**
 * Checks the global command switch and per-command opt-out used by repository profiles.
 *
 * @param cfg Resolved configuration containing the global command switch and command opt-outs.
 * @param name Configured repository command being checked.
 *
 * @return Whether the selected command should run.
 */
export function capabilityCmdEnabled(cfg: HygieneCfg, name: string): boolean {
	return capabilityCheckEnabled(cfg, 'command') && cfg.enabledCommands?.[name] !== false;
}
