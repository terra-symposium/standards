/**
 * packages/hygiene/src/capabilities/patterns/lib/non-native-architecture.ts
 * Enforces component-first source and a single flat stylesheet directory.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, extname, relative, resolve, sep } from 'node:path';
import { embeddedStyleSrcFiles } from './embedded-styles.js';

// TYPES
import type { HygieneCfg } from '@terra-symposium/hygiene/core';
const R_N_U_REGEX = /\r?\n/u;
const HYGIENE_IGNORE_S_NON_NATIVE_ARCHITECTURE_S_S_S_U_REGEX = /hygiene-ignore\s+non-native-architecture\s+--\s+\S/u;

/*//////////////////////////////////////////////////
TYPES
//////////////////////////////////////////////////*/

/**
 * One prohibited native element or misplaced stylesheet in configured source.
 */
export type NonNativeArchitectureFinding = { file: string; line: number; message: string };

/*//////////////////////////////////////////////////
CONSTANTS
//////////////////////////////////////////////////*/

const PRUNED_DIR_NAMES = new Set([
	'.astro',
	'.cache',
	'.git',
	'.netlify',
	'.next',
	'.output',
	'.turbo',
	'.vercel',
	'.vite',
	'build',
	'coverage',
	'dist',
	'node_modules',
	'out',
	'results',
	'test-results',
]);

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

/**
 * Returns whether a repository-relative path is excluded by configured or generated-output rules.
 *
 * @param path Repository-relative path to test.
 * @param configured Configured directory basenames or repository-relative directory paths.
 *
 * @return Whether the path falls inside a skipped directory.
 */
function isSkippedPath(path: string, configured: readonly string[]): boolean {
	const segments = path.split('/');
	if (segments.some(s => PRUNED_DIR_NAMES.has(s))) return true;
	return configured.some(e => {
		const norm = e.replaceAll('\\', '/').replace(/^\.\//u, '').replace(/\/$/u, '');
		return norm && (path === norm || path.startsWith(`${norm}/`) || segments.includes(norm));
	});
}

/**
 * Finds a reasoned rule-exemption comment immediately before a native element.
 *
 * @param text Complete source text containing the candidate element.
 * @param index Start offset of the candidate element.
 *
 * @return Whether the immediately preceding line contains a reasoned exemption.
 */
function hasNearbyIgnore(text: string, index: number): boolean {
	return HYGIENE_IGNORE_S_NON_NATIVE_ARCHITECTURE_S_S_S_U_REGEX.test(text.slice(0, index).trimEnd().split(R_N_U_REGEX).at(-1) ?? '');
}

/**
 * Recursively returns authored file paths while pruning generated and dependency trees.
 *
 * @param root Absolute project root used to render portable file paths.
 * @param dir Absolute directory currently being scanned.
 * @param skipped Configured repository-relative directories excluded by the consumer.
 *
 * @return Repository-relative file paths inside the selected tree.
 */
function walkFiles(root: string, dir: string, skipped: readonly string[]): string[] {
	const files: string[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const absolute = resolve(dir, entry.name);
		const path = relative(root, absolute).split(sep).join('/');
		if (entry.isDirectory()) {
			if (!isSkippedPath(path, skipped)) files.push(...walkFiles(root, absolute, skipped));
		} else if (entry.isFile()) files.push(path);
	}
	return files;
}

/**
 * Reports inline native tags and misplaced stylesheets under the configured repository root.
 *
 * @param cfg Repository scope and non-native architecture settings.
 * @param delegateStyles CSS architecture is also executing in the same aggregate invocation.
 *
 * @return Findings requiring a Terra component, external stylesheet, or file move.
 */
export function nonNativeArchitectureFindings(cfg: HygieneCfg, delegateStyles = false): NonNativeArchitectureFinding[] {
	const settings = cfg.nonNativeArchitecture;
	if (!settings) return [];
	const root = resolve(cfg.root);
	const stylesDir = resolve(root, settings.stylesDirectory ?? 'src/styles');
	const stylesPath = relative(root, stylesDir).split(sep).join('/');
	const srcExts = new Set(settings.sourceExtensions ?? ['.astro', '.html', '.htm', '.jsx', '.mdx', '.tsx']);
	const stylesheetExts = new Set(settings.stylesheetExtensions ?? ['.css', '.less', '.sass', '.scss', '.styl']);
	const skipped = [...(cfg.skippedDirectories ?? []), ...(settings.ignoredDirectories ?? [])];
	const skippedFiles = new Set([...(cfg.skippedFiles ?? []).map(f => resolve(f)), ...(settings.ignoredFiles ?? []).map(f => resolve(root, f))]);
	const tagPatterns = [
		{ name: 'style', expression: new RegExp('<' + 'style\\b', 'g') },
		{ name: 'script', expression: new RegExp('<' + 'script\\b', 'g') },
		{ name: 'dialog', expression: new RegExp('<' + 'dialog\\b', 'g') },
	];
	const findings: NonNativeArchitectureFinding[] = [];
	const delegatedStyles = new Set(delegateStyles && cfg.cssArchitecture && cfg.enabledChecks?.['css-architecture'] !== false ? embeddedStyleSrcFiles(cfg) : []);

	for (const file of walkFiles(root, root, skipped)) {
		const absolute = resolve(root, file);
		if (skippedFiles.has(absolute)) continue;
		const ext = extname(file).toLowerCase();
		if (stylesheetExts.has(ext)) {
			if (dirname(absolute) !== stylesDir) {
				findings.push({ file, line: 1, message: `Stylesheets must live directly in ${stylesPath}/; move this file into that flat directory.` });
			}
			continue;
		}
		if (!srcExts.has(ext)) continue;
		const text = readFileSync(absolute, 'utf8');
		if ((ext === '.html' || ext === '.htm') && !HYGIENE_IGNORE_S_NON_NATIVE_ARCHITECTURE_S_S_S_U_REGEX.test(text)) {
			findings.push({ file, line: 1, message: 'Native HTML page files are prohibited; implement this route with Astro or a component.' });
		}
		for (const { name, expression: expr } of tagPatterns) {
			// The stricter syntax-aware CSS check owns style elements in these exact authored files.
			if (name === 'style' && delegatedStyles.has(absolute)) continue;
			for (const match of text.matchAll(expr)) {
				if (hasNearbyIgnore(text, match.index)) continue;
				findings.push({
					file,
					line: text.slice(0, match.index).split(R_N_U_REGEX).length,
					message: `<${name}> is prohibited; use a Terra component or an external component/action module. Add an immediately preceding reasoned hygiene-ignore comment only when a native element is required.`,
				});
			}
		}
	}

	return findings.sort((l, r) => l.file.localeCompare(r.file) || l.line - r.line);
}
