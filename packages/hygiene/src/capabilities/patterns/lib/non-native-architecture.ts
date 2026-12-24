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

// TYPES
import type { HygieneCfg } from '@terra-symposium/hygiene/core';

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

const DEFAULT_SOURCE_EXTENSIONS = new Set(['.astro', '.html', '.htm', '.jsx', '.mdx', '.tsx']);
const DEFAULT_STYLESHEET_EXTENSIONS = new Set(['.css', '.less', '.sass', '.scss', '.styl']);
const PRUNED_DIRECTORY_NAMES = new Set([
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
	if (segments.some(segment => PRUNED_DIRECTORY_NAMES.has(segment))) return true;
	return configured.some(entry => {
		const normalized = entry.replaceAll('\\', '/').replace(/^\.\//u, '').replace(/\/$/u, '');
		return normalized && (path === normalized || path.startsWith(`${normalized}/`) || segments.includes(normalized));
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
	const precedingLine = text.slice(0, index).trimEnd().split(/\r?\n/u).at(-1) ?? '';
	return /hygiene-ignore\s+non-native-architecture\s+--\s+\S/u.test(precedingLine);
}

/**
 * Recursively returns authored file paths while pruning generated and dependency trees.
 *
 * @param root Absolute project root used to render portable file paths.
 * @param directory Absolute directory currently being scanned.
	 * @param skipped Configured repository-relative directories excluded by the consumer.
 *
 * @return Repository-relative file paths inside the selected tree.
 */
function walkFiles(root: string, directory: string, skipped: readonly string[]): string[] {
	const files: string[] = [];
	for (const entry of readdirSync(directory, { withFileTypes: true })) {
		const absolute = resolve(directory, entry.name);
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
 *
 * @return Findings requiring a Terra component, external stylesheet, or file move.
 */
export function nonNativeArchitectureFindings(cfg: HygieneCfg): NonNativeArchitectureFinding[] {
	const settings = cfg.nonNativeArchitecture;
	if (!settings) return [];
	const root = resolve(cfg.root);
	const stylesDirectory = resolve(root, settings.stylesDirectory ?? 'src/styles');
	const stylesPath = relative(root, stylesDirectory).split(sep).join('/');
	const sourceExtensions = new Set(settings.sourceExtensions ?? DEFAULT_SOURCE_EXTENSIONS);
	const stylesheetExtensions = new Set(settings.stylesheetExtensions ?? DEFAULT_STYLESHEET_EXTENSIONS);
	const skipped = [...(cfg.skippedDirectories ?? []), ...(settings.ignoredDirectories ?? [])];
	const skippedFiles = new Set([
		...(cfg.skippedFiles ?? []).map(file => resolve(file)),
		...(settings.ignoredFiles ?? []).map(file => resolve(root, file)),
	]);
	const tagPatterns = [
		{ name: 'style', expression: new RegExp('<' + 'style\\b', 'g') },
		{ name: 'script', expression: new RegExp('<' + 'script\\b', 'g') },
		{ name: 'dialog', expression: new RegExp('<' + 'dialog\\b', 'g') },
	];
	const findings: NonNativeArchitectureFinding[] = [];

	for (const file of walkFiles(root, root, skipped)) {
		const absolute = resolve(root, file);
		if (skippedFiles.has(absolute)) continue;
		const extension = extname(file).toLowerCase();
		if (stylesheetExtensions.has(extension)) {
			if (dirname(absolute) !== stylesDirectory) {
				findings.push({ file, line: 1, message: `Stylesheets must live directly in ${stylesPath}/; move this file into that flat directory.` });
			}
			continue;
		}
		if (!sourceExtensions.has(extension)) continue;
		const text = readFileSync(absolute, 'utf8');
		if ((extension === '.html' || extension === '.htm') && !/hygiene-ignore\s+non-native-architecture\s+--\s+\S/u.test(text)) {
			findings.push({ file, line: 1, message: 'Native HTML page files are prohibited; implement this route with Astro or a component.' });
		}
		for (const { name, expression } of tagPatterns) {
			for (const match of text.matchAll(expression)) {
				if (hasNearbyIgnore(text, match.index)) continue;
				const before = text.slice(0, match.index);
				const line = before.split(/\r?\n/u).length;
				findings.push({
					file,
					line,
					message: `<${name}> is prohibited; use a Terra component or an external component/action module. Add an immediately preceding reasoned hygiene-ignore comment only when a native element is required.`,
				});
			}
		}
	}

	return findings.sort((left, right) => left.file.localeCompare(right.file) || left.line - right.line);
}
