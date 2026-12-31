/**
 * packages/hygiene/src/capabilities/patterns/lib/embedded-styles.ts
 * Locates authored native style elements without confusing examples or JavaScript strings for rendered stylesheets.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { readFileSync } from 'node:fs';
import { extname } from 'node:path';
import ts from 'typescript';
import { displayPath, srcFiles } from '@terra-symposium/hygiene/core';

// TYPES
import type { HygieneCfg } from '@terra-symposium/hygiene/core';

/*//////////////////////////////////////////////////
TYPES
//////////////////////////////////////////////////*/

/**
 * The source location of one actual authored style element.
 */
type EmbeddedStyleLocation = { file: string; line: number; column: number };

/*//////////////////////////////////////////////////
CONSTANTS
//////////////////////////////////////////////////*/

const TEMPLATE_EXTS = new Set(['.astro', '.html', '.htm', '.svelte', '.vue', '.mdx']);
const RAW_TEXT_TAGS = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes', 'plaintext']);

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

/**
 * Collects native style elements from the existing TypeScript JSX syntax tree.
 *
 * @param root Parsed node or source file.
 * @param parsed Source file used to resolve exact opening element offsets.
 * @param offset Offset of virtual expression text in the original source.
 * @param starts Original offsets of actual style elements.
 */
function collectJsxStyles(root: ts.Node, parsed: ts.SourceFile, offset: number, starts: Set<number>): void {
	if (ts.isJsxElement(root)) {
		const tag = root.openingElement.tagName;
		if (ts.isIdentifier(tag) && tag.text === 'style') {
			starts.add(offset + root.openingElement.getStart(parsed));
			return;
		}
	}
	if (ts.isJsxSelfClosingElement(root) && ts.isIdentifier(root.tagName) && root.tagName.text === 'style') {
		starts.add(offset + root.getStart(parsed));
		return;
	}
	// Visit each child while retaining the original expression offset.
	ts.forEachChild(root, child => collectJsxStyles(child, parsed, offset, starts));
}

/**
 * Uses the TypeScript syntax parser for an embedded template expression so strings, comments and JSX retain their actual meaning.
 *
 * @param src Full authored template.
 * @param start Original offset of its opening brace.
 * @param starts Original offsets of actual style elements.
 *
 * @return Offset immediately after the complete expression, or its opening brace if incomplete.
 */
function exprEnd(src: string, start: number, starts: Set<number>): number {
	// Svelte's closing directive is markup rather than a JavaScript regular expression.
	const directive = /^\{\/[a-z]+\s*\}/u.exec(src.slice(start));
	if (directive) return start + directive[0].length;
	const parsed = ts.createSourceFile('embedded-expression.tsx', src.slice(start), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
	const block = parsed.statements[0];
	if (!block || !ts.isBlock(block) || src[start + block.end - 1] !== '}') return start + 1;
	collectJsxStyles(block, parsed, start, starts);
	return start + block.end;
}

/**
 * Skips a quoted attribute and expression content while locating the end of an authored markup tag.
 *
 * @param src Full authored template.
 * @param start Offset immediately after the tag name.
 * @param exprs Whether the template language permits JavaScript expressions.
 * @param starts Original offsets of actual style elements.
 *
 * @return Offset immediately after the tag, or the source end for incomplete markup.
 */
function tagEnd(src: string, start: number, exprs: boolean, starts: Set<number>): number {
	let curr = start;
	while (curr < src.length) {
		const ch = src[curr];
		if (ch === '>') return curr + 1;
		if (ch === '"' || ch === "'") {
			const end = src.indexOf(ch, curr + 1);
			curr = end === -1 ? src.length : end + 1;
		} else if (exprs && ch === '{') curr = exprEnd(src, curr, starts);
		else curr++;
	}
	return curr;
}

/**
 * Skips raw-text elements using the close-tag boundary rather than parsing their JavaScript or CSS bodies as JSX.
 *
 * @param src Full authored template.
 * @param start Offset after the opening tag.
 * @param tag Known raw-text element name.
 *
 * @return Offset after the matching close tag, or the source end.
 */
function rawTextEnd(src: string, start: number, tag: string): number {
	if (tag === 'plaintext') return src.length;
	const close = new RegExp('</' + tag + '\\s*>', 'giu');
	close.lastIndex = start;
	const match = close.exec(src);
	return match ? match.index + match[0].length : src.length;
}

/**
 * Skips a fenced Markdown code example, or an inline code span, in an MDX template.
 *
 * @param src Full authored template.
 * @param start Current source offset.
 *
 * @return End of an actual code example, or the original position.
 */
function mdxCodeEnd(src: string, start: number): number {
	if (start === 0 || src[start - 1] === '\n') {
		const opening = /^ {0,3}(`{3,}|~{3,})[^\r\n]*(?:\r?\n|$)/u.exec(src.slice(start));
		if (opening) {
			const fence = opening[1]!;
			let curr = start + opening[0].length;
			while (curr < src.length) {
				const end = src.indexOf('\n', curr);
				const lineEnd = end === -1 ? src.length : end + 1;
				const closing = /^ {0,3}(`{3,}|~{3,})[ \t]*(?:\r?\n|$)/u.exec(src.slice(curr, lineEnd))?.[1];
				if (closing && closing[0] === fence[0] && closing.length >= fence.length) return lineEnd;
				curr = lineEnd;
			}
			return src.length;
		}
	}
	if (src[start] !== '`') return start;
	const delimiter = /^`+/u.exec(src.slice(start))![0];
	let end = src.indexOf(delimiter, start + delimiter.length);
	while (end !== -1) {
		if (src[end - 1] !== '`' && src[end + delimiter.length] !== '`') return end + delimiter.length;
		end = src.indexOf(delimiter, end + delimiter.length);
	}
	return start;
}

/**
 * Consumes an MDX top-level ESM declaration with the TypeScript parser, preserving actual JSX in its initializer.
 *
 * @param src Full MDX source.
 * @param start Current source offset.
 * @param starts Original offsets of actual style elements.
 *
 * @return End of a parsed ESM declaration, or the existing position.
 */
function mdxEsmEnd(src: string, start: number, starts: Set<number>): number {
	if (start !== 0 && src[start - 1] !== '\n') return start;
	if (!/^(?:import|export)\s/u.test(src.slice(start))) return start;
	const parsed = ts.createSourceFile('embedded-module.tsx', src.slice(start), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
	const statement = parsed.statements[0];
	if (
		!statement ||
		!(
			ts.isImportDeclaration(statement) ||
			ts.isExportDeclaration(statement) ||
			ts.isExportAssignment(statement) ||
			(ts.canHaveModifiers(statement) && ts.getModifiers(statement)?.some(m => m.kind === ts.SyntaxKind.ExportKeyword))
		)
	)
		return start;
	collectJsxStyles(statement, parsed, start, starts);
	return start + statement.end;
}

/**
 * Locates authored markup elements while respecting raw-text, comment, attribute and template-expression boundaries.
 *
 * @param src Full HTML, Astro, Svelte, Vue or MDX source.
 * @param ext Source extension selecting HTML versus framework template syntax.
 * @param starts Original offsets of actual style elements.
 */
function collectTemplateStyles(src: string, ext: string, starts: Set<number>): void {
	const html = ext === '.html' || ext === '.htm';
	const front = ext === '.astro' ? /^\uFEFF?---[ \t]*\r?\n[\s\S]*?^---[ \t]*(?:\r?\n|$)/mu.exec(src) : null;
	let curr = front?.index === 0 ? front[0].length : 0;
	while (curr < src.length) {
		if (ext === '.mdx') {
			const codeEnd = Math.max(mdxCodeEnd(src, curr), mdxEsmEnd(src, curr, starts));
			if (codeEnd !== curr) {
				curr = codeEnd;
				continue;
			}
		}
		if (src.startsWith('<!--', curr)) {
			const end = src.indexOf('-->', curr + 4);
			curr = end === -1 ? src.length : end + 3;
			continue;
		}
		if (src.startsWith('<![CDATA[', curr)) {
			const end = src.indexOf(']]>', curr + 9);
			curr = end === -1 ? src.length : end + 3;
			continue;
		}
		if (src.startsWith('<!', curr) || src.startsWith('<?', curr)) {
			curr = tagEnd(src, curr + 2, false, starts);
			continue;
		}
		if (!html && src[curr] === '{') {
			curr = exprEnd(src, curr, starts);
			continue;
		}
		if (src[curr] !== '<') {
			curr++;
			continue;
		}
		const tag = /^<(\/?)([a-z][\w:.-]*)(?=[\s/>])/iu.exec(src.slice(curr));
		if (!tag) {
			curr++;
			continue;
		}
		const start = curr;
		const name = html ? tag[2]!.toLowerCase() : tag[2]!;
		curr = tagEnd(src, curr + tag[0].length, !html, starts);
		if (tag[1]) continue;
		if (name === 'style') starts.add(start);
		if (RAW_TEXT_TAGS.has(name) && !/\/\s*>$/u.test(src.slice(start, curr))) curr = rawTextEnd(src, curr, name);
	}
}

/**
 * Returns source files covered by the embedded-styles policy using shared authored-source exclusions.
 *
 * @param cfg Repository source scope.
 *
 * @return Deduplicated absolute authored markup/JSX source paths.
 */
export function embeddedStyleSrcFiles(cfg: HygieneCfg): string[] {
	return [...new Set(srcFiles({ ...cfg, extensions: [...TEMPLATE_EXTS, '.tsx', '.jsx', '.js', '.mjs'] }))];
}

/**
 * Finds actual authored style elements in supported native templates and JSX without inspecting example strings.
 *
 * @param cfg Full configured authored source scope.
 *
 * @return Source locations independent of declaration-level exceptions.
 */
export function embeddedStyleLocations(cfg: HygieneCfg): EmbeddedStyleLocation[] {
	const locations: EmbeddedStyleLocation[] = [];
	for (const file of embeddedStyleSrcFiles(cfg)) {
		const src = readFileSync(file, 'utf8');
		if (!/<style(?=[\s/>])/iu.test(src)) continue;
		const starts = new Set<number>();
		const ext = extname(file);
		if (TEMPLATE_EXTS.has(ext)) collectTemplateStyles(src, ext, starts);
		else {
			const parsed = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ext === '.tsx' ? ts.ScriptKind.TSX : ts.ScriptKind.JSX);
			collectJsxStyles(parsed, parsed, 0, starts);
		}
		for (const start of starts) {
			const lines = src.slice(0, start).split(/\r\n|\r|\n/u);
			locations.push({ file: displayPath(cfg, file), line: lines.length, column: (lines.at(-1)?.length ?? 0) + 1 });
		}
	}
	return locations;
}
