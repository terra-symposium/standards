/**
 * packages/hygiene/src/capabilities/imports/lib/import-groups.ts
 * Checks and repairs import groups according to the names imported by a file.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import ts from 'typescript';
import { readFileSync, writeFileSync } from 'node:fs';
import { extname } from 'node:path';
import { displayPath, srcFiles } from '@terra-symposium/hygiene/core';

// TYPES
import type { HygieneCfg } from '@terra-symposium/hygiene/core';

/*//////////////////////////////////////////////////
TYPES
//////////////////////////////////////////////////*/

/**
 * Canonical semantic groups used to order imports in a source file.
 */
type ImportGroup = (typeof GROUPS)[number];

/**
 * A reported source location and reason for a noncanonical import section.
 */
export type ImportGroupFinding = { file: string; line: number; reason: string };

/*//////////////////////////////////////////////////
CONFIG
//////////////////////////////////////////////////*/

const GROUPS = ['API', 'COMPONENTS', 'DATA', 'STYLES', 'TYPES'] as const;
const SRC_EXTS = new Set(['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.mts', '.cts', '.astro']);

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

/**
 * Classifies one imported binding by its local name and type-only status.
 *
 * @param name Local binding name, including any import alias.
 * @param typeOnly Whether the binding is declared with a type-only modifier.
 *
 * @return The canonical group for the binding.
 */
function group(name: string, typeOnly: boolean): ImportGroup {
	if (typeOnly) return 'TYPES';
	if (/^[A-Z][A-Z0-9_]*$/u.test(name)) return 'DATA';
	return /^[A-Z]/u.test(name) ? 'COMPONENTS' : 'API';
}

/**
 * Splits a declaration into semantic groups while retaining aliases and type modifiers.
 *
 * @param dec Parsed import declaration to classify.
 * @param parsed Source file that owns the declaration.
 *
 * @return The grouped declarations and their canonical categories.
 */
function decParts(dec: ts.ImportDeclaration, parsed: ts.SourceFile): { category: ImportGroup; text: string }[] {
	if (ts.isStringLiteral(dec.moduleSpecifier) && dec.moduleSpecifier.text.endsWith('.css')) return [{ category: 'STYLES', text: dec.getText(parsed) }];
	const clause = dec.importClause;
	if (!clause) return [{ category: 'API', text: dec.getText(parsed) }];
	const groups = new Map<ImportGroup, ts.ImportSpecifier[]>();
	if (clause.namedBindings && ts.isNamedImports(clause.namedBindings))
		for (const binding of clause.namedBindings.elements) {
			const category = group(binding.name.text, clause.isTypeOnly || binding.isTypeOnly);
			groups.set(category, [...(groups.get(category) ?? []), binding]);
		}
	const defaultGroup = clause.name && group(clause.name.text, clause.isTypeOnly);
	const namespaceGroup = clause.namedBindings && ts.isNamespaceImport(clause.namedBindings) && group(clause.namedBindings.name.text, clause.isTypeOnly);
	const categories = new Set<ImportGroup>([...groups.keys(), ...(defaultGroup ? [defaultGroup] : []), ...(namespaceGroup ? [namespaceGroup] : [])]);
	if (categories.size <= 1 && !(groups.has('TYPES') && !clause.isTypeOnly)) return [{ category: [...categories][0] ?? 'API', text: dec.getText(parsed) }];
	const printer = ts.createPrinter({ newLine: ts.NewLineKind.LineFeed });
	return [...categories].map(category => {
		const bindings = groups.get(category);
		// hygiene-ignore single-use -- Keep mutually exclusive named and namespace binding assembly explicit before the factory call.
		const named = bindings
			? ts.factory.createNamedImports(bindings.map(binding => (category === 'TYPES' ? ts.factory.updateImportSpecifier(binding, false, binding.propertyName, binding.name) : binding)))
			: namespaceGroup === category
				? clause.namedBindings
				: undefined;
		// hygiene-ignore single-use -- Keep the constructed import node named until the printer receives it.
		const part = ts.factory.createImportDeclaration(
			undefined,
			ts.factory.createImportClause(clause.isTypeOnly || category === 'TYPES', defaultGroup === category ? clause.name : undefined, named),
			dec.moduleSpecifier,
			dec.attributes,
		);
		return { category, text: printer.printNode(ts.EmitHint.Unspecified, part, parsed) };
	});
}

/**
 * Detects comments inside a declaration before a printer-based split could discard them.
 *
 * @param src Declaration text to scan.
 *
 * @return Whether the declaration contains a comment token.
 */
function containsComment(src: string): boolean {
	const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, ts.LanguageVariant.Standard, src);
	for (let token = scanner.scan(); token !== ts.SyntaxKind.EndOfFileToken; token = scanner.scan())
		if (token === ts.SyntaxKind.SingleLineCommentTrivia || token === ts.SyntaxKind.MultiLineCommentTrivia) return true;
	return false;
}

/**
 * Builds the expected import region and determines whether it can be rewritten safely.
 *
 * @param file Source filename used to select the parser mode.
 * @param src Full source text containing the imports section.
 *
 * @return The import section boundaries and expected text, or `undefined` when no section is present.
 */
function importSection(file: string, src: string): { start: number; end: number; expected: string; safe: boolean; line: number } | undefined {
	const astro = extname(file) === '.astro';
	const opening = astro ? /^---\s*\r?\n/u.exec(src) : undefined;
	if (astro && !opening) return undefined;
	const offset = opening?.[0].length ?? 0;
	const close = astro ? src.indexOf('\n---', offset) : -1;
	if (astro && close < 0) return undefined;
	const body = astro ? src.slice(offset, close) : src;
	const banner = /\/\*\/{3,}\s*\r?\n\s*IMPORTS\s*\r?\n\/{3,}\*\//u.exec(body);
	if (!banner || banner.index === undefined) return undefined;
	const start = offset + banner.index + banner[0].length;
	const nextBanner = /\/\*\/{3,}\s*\r?\n\s*[A-Z][A-Z0-9 &/_-]*\s*\r?\n\/{3,}\*\//gu;
	nextBanner.lastIndex = start - offset;
	// hygiene-ignore single-use -- Keep the regex match named while calculating the source boundary.
	const next = nextBanner.exec(body);
	const boundary = offset + (next?.index ?? body.length);
	const parsed = ts.createSourceFile(file, body, ts.ScriptTarget.Latest, true, extname(file) === '.tsx' ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
	const imports = parsed.statements.filter((node): node is ts.ImportDeclaration => ts.isImportDeclaration(node) && offset + node.getStart(parsed) >= start && offset + node.getEnd() <= boundary);
	if (!imports.length) return undefined;
	// hygiene-ignore single-use -- Keep the last import end named to define the replacement range.
	const end = offset + imports.at(-1)!.getEnd();
	const byGroup = new Map<ImportGroup, string[]>(GROUPS.map(val => [val, []]));
	let safe = true;
	let prev = start;
	for (const dec of imports) {
		// hygiene-ignore single-use -- Keep the declaration start named while preserving its attached comments.
		const decStart = offset + dec.getStart(parsed);
		const comments = src
			.slice(prev, decStart)
			.replace(/^\s*\/\/ [A-Z][A-Z0-9 &/_-]*\s*$/gmu, '')
			.trim();
		if (comments && !/^(?:\/\/|\/\*)/u.test(comments)) safe = false;
		const parts = decParts(dec, parsed);
		if ((parts.length !== 1 || parts[0]!.text !== dec.getText(parsed)) && containsComment(dec.getText(parsed))) safe = false;
		for (const [index, part] of parts.entries()) byGroup.get(part.category)!.push((index === 0 && comments ? `${comments}\n` : '') + part.text);
		prev = offset + dec.getEnd();
	}
	// A non-comment token between declarations must never be swallowed by the fixer.
	// hygiene-ignore single-use -- Keep expected output named for the final safety comparison.
	const expected =
		'\n\n' +
		GROUPS.filter(val => byGroup.get(val)!.length)
			.map(val => `// ${val}\n${byGroup.get(val)!.join('\n')}`)
			.join('\n\n');
	return { start, end, expected, safe, line: src.slice(0, start).split('\n').length };
}

/*//////////////////////////////////////////////////
API
//////////////////////////////////////////////////*/

/**
 * Reports missing or misplaced import groups across configured source files.
 *
 * @param cfg Repository hygiene configuration that defines the source roots.
 *
 * @return Findings for import sections that differ from the canonical grouping.
 */
export function importGroupFindings(cfg: HygieneCfg): ImportGroupFinding[] {
	return srcFiles(cfg).flatMap(file => {
		if (!SRC_EXTS.has(extname(file))) return [];
		const src = readFileSync(file, 'utf8');
		const section = importSection(file, src);
		if (!section || src.slice(section.start, section.end) === section.expected) return [];
		return [
			{
				file: displayPath(cfg, file),
				line: section.line,
				reason: section.safe ? 'group imports by binding name and CSS module path under API, COMPONENTS, DATA, STYLES, and TYPES' : 'import group needs manual review because it contains comments',
			},
		];
	});
}

/**
 * Rewrites safe import regions across the configured source files.
 *
 * @param cfg Repository hygiene configuration that defines the source roots.
 *
 * @return Number of files whose imports were rewritten.
 */
export function fixImportGroups(cfg: HygieneCfg): number {
	let fixed = 0;
	for (const file of srcFiles(cfg)) {
		if (!SRC_EXTS.has(extname(file))) continue;
		const src = readFileSync(file, 'utf8');
		const section = importSection(file, src);
		if (!section?.safe || src.slice(section.start, section.end) === section.expected) continue;
		writeFileSync(file, src.slice(0, section.start) + section.expected + src.slice(section.end));
		fixed++;
	}
	return fixed;
}
