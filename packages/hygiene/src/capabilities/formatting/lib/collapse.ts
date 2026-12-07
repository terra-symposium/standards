/**
 * packages/hygiene/src/capabilities/formatting/lib/collapse.ts
 * Collapses multi-line string literals into single-line ones.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import ts from 'typescript';
import { extname } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import { srcKind } from '@terra-symposium/hygiene/core';

/*//////////////////////////////////////////////////
CONFIG
//////////////////////////////////////////////////*/

// hygiene-ignore single-use -- Reuse this extension set for every collapse call instead of allocating it per file.
const SUPPORTED = new Set(['.cjs', '.cts', '.js', '.jsx', '.mjs', '.mts', '.ts', '.tsx']);

/**
 * Captures non-whitespace tokens so a layout rewrite cannot change source code.
 *
 * @param text Source text to tokenize.
 * @param variant Language variant for the TypeScript scanner.
 *
 * @return The token kinds and original token text.
 */
// @terra-test-source standards.hygiene.formatting.collapse.tokenize
function srcTokens(text: string, variant: ts.LanguageVariant): string[] {
	const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, variant, text);
	const tokens: string[] = [];
	for (let kind = scanner.scan(); kind !== ts.SyntaxKind.EndOfFileToken; kind = scanner.scan()) {
		if (kind === ts.SyntaxKind.WhitespaceTrivia || kind === ts.SyntaxKind.NewLineTrivia) continue;
		tokens.push(`${kind}:${scanner.getTokenText()}`);
	}
	return tokens;
}

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

// hygiene-ignore single-use -- Keep the documented candidateSpan declaration so its parameter and return contract remains attached.
/**
 * Finds the body span of an object, type literal, mapped type, or interface that can be collapsed safely.
 *
 * @param n AST node being considered for whitespace collapsing.
 * @param src Original source text used to locate interface braces.
 *
 * @return Collapsible source span, or `undefined` when the node is unsupported or contains JSX.
 */
// @terra-test-source standards.hygiene.formatting.collapse.candidate-span
function candidateSpan(n: ts.Node, src: string): { start: number; end: number } | undefined {
	if (ts.isObjectLiteralExpression(n)) {
		let containsJsx = false;

		// @terra-test-source standards.hygiene.formatting.collapse.find-jsx
		const findJsx = (c: ts.Node): void => {
			if (ts.isJsxElement(c) || ts.isJsxSelfClosingElement(c) || ts.isJsxFragment(c)) {
				containsJsx = true;
				return;
			}
			ts.forEachChild(c, findJsx);
		};
		ts.forEachChild(n, findJsx);
		if (containsJsx) return undefined;
		return { start: n.getStart(), end: n.end };
	}
	if (ts.isTypeLiteralNode(n) || ts.isMappedTypeNode(n)) return { start: n.getStart(), end: n.end };
	if (ts.isInterfaceDeclaration(n)) {
		const start = src.indexOf('{', n.name.end);
		const end = src.lastIndexOf('}', n.end - 1);
		if (start >= 0 && end >= start) return { start, end: end + 1 };
	}
	return undefined;
}

/*//////////////////////////////////////////////////
EXPORTS
//////////////////////////////////////////////////*/

/**
 * Collapses whitespace inside object and type bodies so Prettier alone decides whether they exceed print width.
 *
 * @param fileName Absolute path to the source file to rewrite.
 *
 * @return `true` when an eligible object or type body was collapsed; otherwise `false`.
 */
// @terra-test-source standards.hygiene.formatting.collapse.rewrite-file
export function collapseTypesAndObjects(fileName: string): boolean {
	// ENVIRONMENT
	if (!SUPPORTED.has(extname(fileName))) return false;
	const orig = readFileSync(fileName, 'utf8');
	const parsed = ts.createSourceFile(fileName, orig, ts.ScriptTarget.Latest, true, srcKind(fileName)) as ts.SourceFile & { parseDiagnostics: readonly ts.Diagnostic[] };
	const edits: { start: number; end: number; text: string }[] = [];

	// hygiene-ignore single-use -- Keep the documented collapse declaration so its parameter and return contract remains attached.
	/**
	 * Compacts one multiline node while preserving literal spans and refusing comments.
	 *
	 * @param n Parsed syntax node whose text may be collapsed.
	 * @param start Offset of the node text within the containing source file.
	 * @param text Exact source text covered by the node.
	 *
	 * @return Collapsed node text, or `undefined` when no safe rewrite is available.
	 */
	// @terra-test-source standards.hygiene.formatting.collapse.collapse-span
	const collapse = (n: ts.Node, start: number, text: string): string | undefined => {
		if (!/[\r\n]/.test(text)) return undefined;
		const protectedRanges: { start: number; end: number }[] = [];

		// @terra-test-source standards.hygiene.formatting.collapse.protect-literals
		const protectLiterals = (c: ts.Node): void => {
			if (
				ts.isStringLiteral(c) ||
				ts.isRegularExpressionLiteral(c) ||
				ts.isNoSubstitutionTemplateLiteral(c) ||
				ts.isTemplateHead(c) ||
				ts.isTemplateMiddle(c) ||
				ts.isTemplateTail(c) ||
				ts.isJsxText(c)
			) {
				protectedRanges.push({
					start: c.getStart(parsed) - start,
					end: c.end - start,
				});
				return;
			}
			ts.forEachChild(c, protectLiterals);
		};
		protectLiterals(n);
		/**
		 * Checks whether a source offset falls within a protected literal.
		 *
		 * @param pos Offset relative to the candidate node text.
		 *
		 * @return Whether the offset belongs to a string, template, regex, or JSX text span.
		 */
		// @terra-test-source standards.hygiene.formatting.collapse.is-protected
		const isProtected = (pos: number): boolean => protectedRanges.some(/* @terra-test-source standards.hygiene.formatting.collapse.range-is-protected */ r => pos >= r.start && pos < r.end);
		const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, parsed.languageVariant, text);
		let result = '';
		let whitespace = false;
		for (let token = scanner.scan(); token !== ts.SyntaxKind.EndOfFileToken; token = scanner.scan()) {
			const tokenStart = scanner.getTokenPos();
			if ((token === ts.SyntaxKind.SingleLineCommentTrivia || token === ts.SyntaxKind.MultiLineCommentTrivia) && !isProtected(tokenStart)) return undefined;
			if (token === ts.SyntaxKind.WhitespaceTrivia || token === ts.SyntaxKind.NewLineTrivia) {
				if (isProtected(tokenStart)) {
					if (whitespace && result && !result.endsWith(' ')) result += ' ';
					result += scanner.getTokenText();
					whitespace = false;
					continue;
				}
				whitespace = true;
				continue;
			}
			if (whitespace && result && !result.endsWith(' ')) result += ' ';
			result += scanner.getTokenText();
			whitespace = false;
		}
		return result;
	};

	// ANALYSE
	// @terra-test-source standards.hygiene.formatting.collapse.visit
	const visit = (n: ts.Node): void => {
		const span = candidateSpan(n, orig);
		if (span) {
			const text = collapse(n, span.start, orig.slice(span.start, span.end));
			if (text !== undefined) {
				edits.push({ ...span, text });
				return;
			}
		}
		ts.forEachChild(n, visit);
	};
	visit(parsed);
	if (!edits.length) return false;
	const n = edits
		.sort(/* @terra-test-source standards.hygiene.formatting.collapse.sort-edits */ (a, b) => b.start - a.start)
		.reduce(/* @terra-test-source standards.hygiene.formatting.collapse.apply-edit */ (t, e) => `${t.slice(0, e.start)}${e.text}${t.slice(e.end)}`, orig);
	if (n === orig) return false;
	if (JSON.stringify(srcTokens(orig, parsed.languageVariant)) !== JSON.stringify(srcTokens(n, parsed.languageVariant))) return false;
	// @terra-test-source standards.hygiene.formatting.collapse.diagnostics
	const diagnostics = (file: typeof parsed): string[] =>
		file.parseDiagnostics.map(/* @terra-test-source standards.hygiene.formatting.collapse.format-diagnostic */ d => `${d.code}:${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`);
	const prior = diagnostics(parsed);
	if (
		diagnostics(ts.createSourceFile(fileName, n, ts.ScriptTarget.Latest, true, srcKind(fileName)) as typeof parsed).some(
			/* @terra-test-source standards.hygiene.formatting.collapse.diagnostic-check */ m => !prior.includes(m),
		)
	)
		return false;
	writeFileSync(fileName, n);
	return true;
}
