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
import ts from "typescript";

/*//////////////////////////////////////////////////
TYPES
//////////////////////////////////////////////////*/

/**
 * Source offsets and category for a standalone section heading comment.
 */
export type SectionCommentRange = {
  start: number;
  end: number;
  kind: "banner" | "group";
};

/**
 * Finds standalone comment section headings in source order.
 *
 * @param src Source text to inspect.

 * @returns Offsets of banner comments and uppercase single-line section labels.
 */
export function sectionCommentRanges(src: string): SectionCommentRange[] {
  const jsx =
    /<\/[A-Z][\w.:-]*\s*>|<[A-Z][\w.:-]*\s+(?:[^>]*?)>|<[A-Z][\w.:-]*\s*\/>|<\/>|<\/[a-z][\w.:-]*\s*>|<[a-z][\w.:-]*\s+(?:[^>]*?)>|<[a-z][\w.:-]*\s*\/>/u.test(
      src,
    );
  const scriptKind = jsx ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const scanner = ts.createScanner(
    ts.ScriptTarget.Latest,
    false,
    jsx ? ts.LanguageVariant.JSX : ts.LanguageVariant.Standard,
    src,
  );
  const comments: { start: number; end: number }[] = [];
  while (scanner.scan() !== ts.SyntaxKind.EndOfFileToken) {
    const token = scanner.getToken();
    if (
      token !== ts.SyntaxKind.SingleLineCommentTrivia &&
      token !== ts.SyntaxKind.MultiLineCommentTrivia
    )
      continue;
    comments.push({ start: scanner.getTokenPos(), end: scanner.getTextPos() });
  }
  const parsed = ts.createSourceFile(
    "source.tsx",
    src,
    ts.ScriptTarget.Latest,
    true,
    scriptKind,
  );
  const literals: { start: number; end: number }[] = [];
  function collectLiterals(node: ts.Node): void {
    if (
      ts.isStringLiteralLike(node) ||
      ts.isRegularExpressionLiteral(node) ||
      ts.isJsxText(node) ||
      node.kind === ts.SyntaxKind.TemplateHead ||
      node.kind === ts.SyntaxKind.TemplateMiddle ||
      node.kind === ts.SyntaxKind.TemplateTail
    )
      literals.push({ start: node.getStart(parsed), end: node.getEnd() });
    ts.forEachChild(node, collectLiterals);
  }
  collectLiterals(parsed);
  const candidates = new Map<number, { start: number; end: number }>();
  for (const { start, end } of comments) {
    if (!literals.some((range) => start >= range.start && start < range.end))
      candidates.set(start, { start, end });
  }
  const sectionPattern =
    /\/\*\/{3,}[ \t]*\r?\n[ \t]*[A-Z][A-Z0-9 &/_-]*[ \t]*\r?\n\/{3,}\*\/|\/\/[ \t]+[A-Z][A-Z0-9 &/_-]*[ \t]*(?=\r?$)/gmu;
  for (const match of src.matchAll(sectionPattern)) {
    const start = match.index!;
    const end = start + match[0].length;
    if (literals.some((range) => start >= range.start && start < range.end))
      continue;
    if (comments.some((range) => range.start < start && range.end >= end))
      continue;
    candidates.set(start, { start, end });
  }
  const ranges: SectionCommentRange[] = [];
  for (const { start, end } of [...candidates.values()].sort(
    (l, r) => l.start - r.start,
  )) {
    const text = src.slice(start, end);
    if (!(
      /^\/\/\s+[A-Z][A-Z0-9 &/_-]*\s*$/u.test(text) ||
      /^\/\*\/{3,}[ \t]*\r?\n[ \t]*[A-Z][A-Z0-9 &/_-]*[ \t]*\r?\n\/{3,}\*\/$/u.test(
        text,
      )
    ))
      continue;
    const lineStart = src.lastIndexOf("\n", start - 1) + 1;
    if (src.slice(lineStart, start).trim()) continue;
    const prevLineEnd = lineStart - 1;
    // hygiene-ignore single-use -- Keep the previous line start named to distinguish source offsets.
    const prevLineStart = src.lastIndexOf("\n", prevLineEnd - 1) + 1;
    if (
      /^\/\//u.test(text) &&
      src.slice(prevLineStart, prevLineEnd).trim().endsWith("(")
    )
      continue;
    ranges.push({
      start,
      end,
      kind: text.startsWith("/*") ? "banner" : "group",
    });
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
export function needsBlankLineBeforeSection(
  src: string,
  start: number,
): boolean {
  const lineStart = src.lastIndexOf("\n", start - 1) + 1;
  if (lineStart === 0) return false;
  const prevLineEnd = lineStart - 1;
  // hygiene-ignore single-use -- Keep the previous line start named while checking section spacing.
  const prevLineStart = src.lastIndexOf("\n", prevLineEnd - 1) + 1;
  const prev = src.slice(prevLineStart, prevLineEnd).trim();
  if (!prev || prev.endsWith("{") || prev.endsWith("(")) return false;
  const precedingSection = sectionCommentRanges(src)
    .filter((r) => r.end <= prevLineEnd)
    .at(-1);
  return (
    !precedingSection || !!src.slice(precedingSection.end, lineStart).trim()
  );
}

/**
 * Checks whether a section heading is separated from the source below it.
 *
 * @param src Source text containing the section heading.
 * @param end Comment end offset for the heading.

 * @returns Whether a blank line is missing after the heading.
 */
export function needsBlankLineAfterSection(src: string, end: number): boolean {
  const newline = src.indexOf("\n", end);
  if (newline < 0) return false;
  const nextLineStart = newline + 1;
  const nextLineEnd = src.indexOf("\n", nextLineStart);
  return !!src
    .slice(nextLineStart, nextLineEnd < 0 ? src.length : nextLineEnd)
    .trim();
}

/**
 * Checks whether a single-line comment group is incorrectly followed by a blank line.
 *
 * @param src Source text containing the comment group.
 * @param end Comment end offset for the group.

 * @returns Whether a blank line immediately follows the group.
 */
export function hasBlankLineAfterGroup(src: string, end: number): boolean {
  const newline = src.indexOf("\n", end);
  if (newline < 0) return false;
  const nextLineStart = newline + 1;
  const nextLineEnd = src.indexOf("\n", nextLineStart);
  return !src
    .slice(nextLineStart, nextLineEnd < 0 ? src.length : nextLineEnd)
    .trim();
}

/**
 * Adds one blank line before standalone section comments when source above is not already separated.
 *
 * @param src Source text to format.

 * @returns Formatted source, or the original text when section spacing is already correct.
 */
export function normSectionCommentSpacing(src: string): string {
  const newline = src.includes("\r\n") ? "\r\n" : "\n";
  let fmt = src;
  for (const { start, end, kind } of sectionCommentRanges(src).reverse()) {
    if (kind === "banner" && needsBlankLineAfterSection(fmt, end)) {
      const lineEnd = fmt.indexOf("\n", end);
      fmt = `${fmt.slice(0, lineEnd + 1)}${newline}${fmt.slice(lineEnd + 1)}`;
    } else if (kind === "group" && hasBlankLineAfterGroup(fmt, end)) {
      let lineEnd = fmt.indexOf("\n", end);
      let nextLineStart = lineEnd + 1;
      while (nextLineStart < fmt.length) {
        lineEnd = fmt.indexOf("\n", nextLineStart);
        // hygiene-ignore single-use -- Keep the line end named while removing empty lines safely.
        const nextLineEnd = lineEnd < 0 ? fmt.length : lineEnd;
        if (fmt.slice(nextLineStart, nextLineEnd).trim()) break;
        fmt = `${fmt.slice(0, nextLineStart)}${fmt.slice(lineEnd < 0 ? fmt.length : lineEnd + 1)}`;
        lineEnd = fmt.indexOf("\n", end);
        nextLineStart = lineEnd + 1;
      }
    }
    if (needsBlankLineBeforeSection(fmt, start)) {
      const lineStart = fmt.lastIndexOf("\n", start - 1) + 1;
      fmt = `${fmt.slice(0, lineStart)}${newline}${fmt.slice(lineStart)}`;
    }
  }
  return fmt;
}
