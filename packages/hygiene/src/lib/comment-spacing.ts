/**
 * packages/hygiene/src/lib/comment-spacing.ts
 *
 * Identifies structural section comments and inserts the blank line that
 * separates each section from the source above it.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import ts from 'typescript';

/**
 * Source offsets and category for a standalone section heading comment.
 */
export type SectionCommentRange = { start: number; end: number; kind: 'banner' | 'group' };

/**
 * Finds standalone comment section headings in source order.
 *
 * @param src Source text to inspect.

 * @returns Offsets of banner comments and uppercase single-line section labels.
 */
export function sectionCommentRanges(src: string): SectionCommentRange[] {
	// hygiene-ignore single-use -- Keep the parsed source file named while collecting comment ranges.
	const srcFile = ts.createSourceFile('source.tsx', src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
	const comments = new Map<number, { start: number; end: number }>();
	function collectComments(node: ts.Node): void {
		for (const range of [...(ts.getLeadingCommentRanges(src, node.getFullStart()) ?? []), ...(ts.getTrailingCommentRanges(src, node.end) ?? [])]) {
			comments.set(range.pos, { start: range.pos, end: range.end });
		}
		ts.forEachChild(node, collectComments);
	}
	collectComments(srcFile);
	const ranges: SectionCommentRange[] = [];
	for (const { start, end } of [...comments.values()].sort((l, r) => l.start - r.start)) {
		const text = src.slice(start, end);
		if (!(/^\/\/\s+[A-Z][A-Z0-9 &/_-]*\s*$/u.test(text) || /^\/\*\/{3,}[ \t]*\r?\n[ \t]*[A-Z][A-Z0-9 &/_-]*[ \t]*\r?\n\/{3,}\*\/$/u.test(text))) continue;
		const lineStart = src.lastIndexOf('\n', start - 1) + 1;
		if (src.slice(lineStart, start).trim()) continue;
		const prevLineEnd = lineStart - 1;
		// hygiene-ignore single-use -- Keep the previous line start named to distinguish source offsets.
		const prevLineStart = src.lastIndexOf('\n', prevLineEnd - 1) + 1;
		if (/^\/\//u.test(text) && src.slice(prevLineStart, prevLineEnd).trim().endsWith('(')) continue;
		ranges.push({ start, end, kind: text.startsWith('/*') ? 'banner' : 'group' });
	}
	return ranges;
}

/**
 * Checks whether a section heading follows source that should be separated from it.
 *
 * @param src Source text containing the section heading.
 * @param start Comment offset for the heading.

 * @returns Whether a blank line is missing before the heading.
 */
export function needsBlankLineBeforeSection(src: string, start: number): boolean {
	const lineStart = src.lastIndexOf('\n', start - 1) + 1;
	if (lineStart === 0) return false;
	const prevLineEnd = lineStart - 1;
	// hygiene-ignore single-use -- Keep the previous line start named while checking section spacing.
	const prevLineStart = src.lastIndexOf('\n', prevLineEnd - 1) + 1;
	const prev = src.slice(prevLineStart, prevLineEnd).trim();
	if (!prev || prev.endsWith('{') || prev.endsWith('(')) return false;
	const precedingSection = sectionCommentRanges(src)
		.filter(r => r.end <= prevLineEnd)
		.at(-1);
	return !precedingSection || !!src.slice(precedingSection.end, lineStart).trim();
}

/**
 * Checks whether a section heading is separated from the source below it.
 *
 * @param src Source text containing the section heading.
 * @param end Comment end offset for the heading.

 * @returns Whether a blank line is missing after the heading.
 */
export function needsBlankLineAfterSection(src: string, end: number): boolean {
	const newline = src.indexOf('\n', end);
	if (newline < 0) return false;
	const nextLineStart = newline + 1;
	const nextLineEnd = src.indexOf('\n', nextLineStart);
	return !!src.slice(nextLineStart, nextLineEnd < 0 ? src.length : nextLineEnd).trim();
}

/**
 * Checks whether a single-line comment group is incorrectly followed by a blank line.
 *
 * @param src Source text containing the comment group.
 * @param end Comment end offset for the group.

 * @returns Whether a blank line immediately follows the group.
 */
export function hasBlankLineAfterGroup(src: string, end: number): boolean {
	const newline = src.indexOf('\n', end);
	if (newline < 0) return false;
	const nextLineStart = newline + 1;
	const nextLineEnd = src.indexOf('\n', nextLineStart);
	return !src.slice(nextLineStart, nextLineEnd < 0 ? src.length : nextLineEnd).trim();
}

/**
 * Adds one blank line before standalone section comments when source above is not already separated.
 *
 * @param src Source text to format.

 * @returns Formatted source, or the original text when section spacing is already correct.
 */
export function normSectionCommentSpacing(src: string): string {
	const newline = src.includes('\r\n') ? '\r\n' : '\n';
	let fmt = src;
	for (const { start, end, kind } of sectionCommentRanges(src).reverse()) {
		if (kind === 'banner' && needsBlankLineAfterSection(fmt, end)) {
			const lineEnd = fmt.indexOf('\n', end);
			fmt = `${fmt.slice(0, lineEnd + 1)}${newline}${fmt.slice(lineEnd + 1)}`;
		} else if (kind === 'group' && hasBlankLineAfterGroup(fmt, end)) {
			let lineEnd = fmt.indexOf('\n', end);
			let nextLineStart = lineEnd + 1;
			while (nextLineStart < fmt.length) {
				lineEnd = fmt.indexOf('\n', nextLineStart);
				// hygiene-ignore single-use -- Keep the line end named while removing empty lines safely.
				const nextLineEnd = lineEnd < 0 ? fmt.length : lineEnd;
				if (fmt.slice(nextLineStart, nextLineEnd).trim()) break;
				fmt = `${fmt.slice(0, nextLineStart)}${fmt.slice(lineEnd < 0 ? fmt.length : lineEnd + 1)}`;
				lineEnd = fmt.indexOf('\n', end);
				nextLineStart = lineEnd + 1;
			}
		}
		if (needsBlankLineBeforeSection(fmt, start)) {
			const lineStart = fmt.lastIndexOf('\n', start - 1) + 1;
			fmt = `${fmt.slice(0, lineStart)}${newline}${fmt.slice(lineStart)}`;
		}
	}
	return fmt;
}
