/**
 * packages/hygiene/src/capabilities/documentation/lib/documentation.ts
 * Reports source-documentation findings and checks Markdown command fences.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import ts from "typescript";
import {
  hasBlankLineAfterGroup,
  needsBlankLineAfterSection,
  needsBlankLineBeforeSection,
  normSectionCommentSpacing,
  sectionCommentRanges,
} from "../../../lib/comment-spacing.js";
import { displayPath, srcFiles } from "@terra-symposium/hygiene/core";
import { dirname, extname, relative, resolve, sep } from "node:path";
import {
  existsSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";

// TYPES
import type {
  HygieneAnalysis,
  HygieneCfg,
} from "@terra-symposium/hygiene/core";
const S_A_Z_A_Z0_9_S_U_REGEX = /^\/\/\s+([A-Z][A-Z0-9 &/_-]*)\s*$/u;

const TESTS_TESTS_U_REGEX = /(?:^|\/)(?:__tests__|tests?)(?:\/|$)/u;
const TEST_SPEC_CM_JT_SX_U_REGEX = /\.(?:test|spec)\.[cm]?[jt]sx?$/u;
const DESCRIBE_IT_SUITE_TEST_U_REGEX = /^(?:describe|it|suite|test)$/u;
const TEST_RUNNER_MODULE_U_REGEX =
  /^(?:node:test|bun:test|vitest|@playwright\/test|ava)$/u;
// hygiene-ignore single-use -- Keep recognized function-phase labels as a named policy set for the scope detector.
const FN_PHASE_SECTIONS = new Set([
  "STATES",
  "INIT",
  "CONFIG",
  "PROCESSING",
  "RENDER",
]);

/**
 * Identifies a phase heading scoped to a function body.
 *
 * @param offset Comment offset in the source file.
 * @param label Section label from the comment text.
 * @param parsed Parsed source tree containing the comment.
 *
 * @return Whether the heading is a recognized function phase marker.
 */
function isFnPhaseSection(
  offset: number,
  label: string,
  parsed: ts.SourceFile,
): boolean {
  if (!FN_PHASE_SECTIONS.has(label)) return false;
  let found = false;
  const visit = (node: ts.Node): void => {
    if (found || ts.isJSDoc(node)) return;
    const body = ts.isFunctionLike(node)
      ? (node as ts.FunctionLikeDeclaration & { body?: ts.Block }).body
      : undefined;
    if (body && offset > body.getStart(parsed) && offset < body.getEnd()) {
      found = true;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(parsed);
  return found;
}

/*//////////////////////////////////////////////////
TYPES
//////////////////////////////////////////////////*/

/**
 * Documentation requirements that select which declarations need source comments.
 */
export type DocRequirements = NonNullable<
  NonNullable<HygieneCfg["documentation"]>["required"]
>;

/**
 * A repeated named import reported within one source file.
 */
export type DuplicateImportFinding = {
  file: string;
  line: number;
  module: string;
};

/**
 * One missing, malformed, or detached source-documentation item.
 */
export type DocFinding = {
  file: string;
  line: number;
  column: number;
  name: string;
  kind:
    | "file"
    | "summary"
    | "param"
    | "return"
    | "tag"
    | "type"
    | "function"
    | "inline"
    | "orphan"
    | "section";
  reason: string;
  severity: "error";
};

/**
 * Source offsets and exact comment text for one TSDoc block.
 */
type TSDocBlock = { start: number; end: number; text: string };

/**
 * Character offset and normalized text for one parsed TSDoc line.
 */
type TSDocLine = { offset: number; text: string };

/**
 * Clang AST fields used to inspect C declarations and their Doxygen comments.
 */
type CNode = {
  kind?: string;
  name?: string;
  text?: string;
  param?: string;
  loc?: {
    offset?: number;
    line?: number;
    file?: string;
    includedFrom?: { file?: string };
  };
  type?: { qualType?: string };
  inner?: CNode[];
};

/**
 * Finds the first test declaration, including locally aliased test APIs.
 *
 * @param parsed Test source parsed by TypeScript.
 *
 * @return The outer statement containing the first test call.
 */
function firstTestStatement(parsed: ts.SourceFile): ts.Statement | undefined {
  const testNames = new Set(["describe", "it", "suite", "test"]);
  const importedTestNames = new Set<string>();
  const shadowedTestNames = new Set<string>();
  const testNamespaces = new Set<string>();
  for (const statement of parsed.statements) {
    if (
      ts.isImportDeclaration(statement) &&
      ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      if (!TEST_RUNNER_MODULE_U_REGEX.test(statement.moduleSpecifier.text)) {
        const bindings = statement.importClause?.namedBindings;
        if (statement.importClause?.name)
          shadowedTestNames.add(statement.importClause.name.text);
        if (bindings && ts.isNamespaceImport(bindings))
          shadowedTestNames.add(bindings.name.text);
        if (bindings && ts.isNamedImports(bindings))
          for (const specifier of bindings.elements)
            shadowedTestNames.add(specifier.name.text);
        continue;
      }
      if (statement.importClause?.name)
        testNames.add(statement.importClause.name.text);
      const bindings = statement.importClause?.namedBindings;
      if (bindings && ts.isNamespaceImport(bindings))
        testNamespaces.add(bindings.name.text);
      if (bindings && ts.isNamedImports(bindings)) {
        for (const specifier of bindings.elements) {
          if (
            DESCRIBE_IT_SUITE_TEST_U_REGEX.test(
              specifier.propertyName?.text ?? specifier.name.text,
            )
          ) {
            testNames.add(specifier.name.text);
            importedTestNames.add(specifier.name.text);
          }
        }
      }
      continue;
    }
    if (!ts.isVariableStatement(statement)) continue;
    for (const dec of statement.declarationList.declarations) {
      if (
        !dec.initializer ||
        !ts.isCallExpression(dec.initializer) ||
        !ts.isIdentifier(dec.initializer.expression) ||
        dec.initializer.expression.text !== "require"
      )
        continue;
      const [moduleArg] = dec.initializer.arguments;
      if (
        !moduleArg ||
        !ts.isStringLiteralLike(moduleArg) ||
        !TEST_RUNNER_MODULE_U_REGEX.test(moduleArg.text)
      )
        continue;
      if (ts.isIdentifier(dec.name)) {
        testNames.add(dec.name.text);
        importedTestNames.add(dec.name.text);
        testNamespaces.add(dec.name.text);
      } else if (ts.isObjectBindingPattern(dec.name)) {
        for (const element of dec.name.elements) {
          if (
            DESCRIBE_IT_SUITE_TEST_U_REGEX.test(
              element.propertyName && ts.isIdentifier(element.propertyName)
                ? element.propertyName.text
                : element.name.getText(parsed),
            )
          ) {
            testNames.add(element.name.getText(parsed));
            importedTestNames.add(element.name.getText(parsed));
          }
        }
      }
    }
  }
  for (const name of shadowedTestNames)
    if (!importedTestNames.has(name)) testNames.delete(name);
  const isTestCall = (node: ts.Node): boolean => {
    if (!ts.isCallExpression(node)) return false;
    let expr: ts.Expression = node.expression;
    while (ts.isPropertyAccessExpression(expr) || ts.isCallExpression(expr)) {
      if (
        ts.isPropertyAccessExpression(expr) &&
        ts.isIdentifier(expr.expression) &&
        testNamespaces.has(expr.expression.text) &&
        DESCRIBE_IT_SUITE_TEST_U_REGEX.test(expr.name.text)
      )
        return true;
      expr = expr.expression;
    }
    return ts.isIdentifier(expr) && testNames.has(expr.text);
  };
  return parsed.statements.find((statement) => {
    let found = false;
    const visit = (node: ts.Node): void => {
      if (found) return;
      if (isTestCall(node)) {
        found = true;
        return;
      }
      ts.forEachChild(node, visit);
    };
    visit(statement);
    return found;
  });
}

const A_Z_U_REGEX = /^[A-Z]/u;
const CLASS_3_T_R_N_T_A_Z_A_Z0_9_T_R_N_3_U_REGEX =
  /^\/\*\/{3,}[ \t]*\r?\n[ \t]*([A-Z][A-Z0-9 &/_-]*)[ \t]*\r?\n\/{3,}\*\/$/u;
const CLASS_3_T_R_N_T_IMPORTS_T_R_N_3_U_REGEX =
  /^\/\*\/{3,}[ \t]*\r?\n[ \t]*IMPORTS[ \t]*\r?\n\/{3,}\*\/$/u;
const S_S_0_240_BSRC_U_REGEX = /^\/\*\*[\s\S]{0,240}?\bsrc\//u;

/*//////////////////////////////////////////////////
REGEX
//////////////////////////////////////////////////*/

const R_N_U_REGEX = /^\/\*\*\r?\n/u;
const S_TYPE_SATISFIES_B_U_REGEX = /^\/\*\*\s*@(?:type|satisfies)\b/u;
const N_REGEX = /(?<=\n)/;
const R_N_END_REGEX = /\r?\n$/;

const TYPE_S_REGEX = /^type\s+/;

const R_N_REGEX = /\r?\n/;

const S_ONLY_REGEX = /^\s*$/;
// hygiene-ignore single-use -- Keep the documented S_S_G_REGEX declaration so its parameter and return contract remains attached.
/**
 * Creates a fresh matcher for complete TSDoc comment blocks.
 *
 * @return Global regular expression that matches TSDoc comment blocks.
 */
const S_S_G_REGEX = () => /\/\*\*[\s\S]*?\*\//g;

const S_REGEX = /^\s*/;
const S_CLASS_3 = /^\s*\* ?/;
const UFEFF_REGEX = /^\uFEFF/;
const C_M_JS_JSX_TS_TSX_REGEX =
  /(?:^|[\\/])[^\\/]+\.(?:c|m)?(?:js|jsx|ts|tsx)$/;
const S_CLASS_5 = /^\{[^}]+\}\s*/;
const SUPPORTED = new Set([
  ".cjs",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".mts",
  ".ts",
  ".tsx",
]);
const IMPORT_SUPPORTED = new Set([...SUPPORTED, ".astro"]);

const PNPM_FENCE = /^\s*```(?:sh|bash|zsh|shell)\s*$/i;
const FENCE_CLOSE = /^\s*```\s*$/;
const PNPM_DIR_FLAG =
  /^(\s*(?:\$\s*)?pnpm)\s+(?:-C|--prefix)(\s+)("[^"]+"|'[^']+'|\S+)(.*)$/;

/**
 * Finds obsolete pnpm directory flags in configured Markdown shell fences.
 *
 * @param cfg hygiene configuration containing documentation command roots.
 *
 * @return Deprecated pnpm directory commands found in configured Markdown.
 */
export function docCmdFindings(
  cfg: HygieneCfg,
): { file: string; line: number; cmd: string; recommendation: string }[] {
  const roots =
    cfg.documentation?.cmdRoots?.map((p) => resolve(cfg.root, p)) ?? [];
  if (!roots.length) return [];
  return srcFiles({
    ...cfg,
    sourceRoots: roots,
    extensions: [".md", ".mdx"],
  }).flatMap((f) => {
    let inShellFence = false;
    return readFileSync(f, "utf8")
      .split(N_REGEX)
      .flatMap((s, i) => {
        const line = s.replace(R_N_END_REGEX, "");
        if (!inShellFence) {
          if (PNPM_FENCE.test(line)) inShellFence = true;
          return [];
        }
        if (FENCE_CLOSE.test(line)) {
          inShellFence = false;
          return [];
        }
        return PNPM_DIR_FLAG.exec(line)
          ? [
              {
                file: displayPath(cfg, f),
                line: i + 1,
                cmd: line.trim(),
                recommendation: "replace the pnpm directory flag with --dir",
              },
            ]
          : [];
      });
  });
}

/**
 * Replaces only known deprecated pnpm directory flags in configured Markdown shell fences.
 *
 * @param cfg hygiene configuration containing documentation command roots.
 *
 * @return Number of deprecated commands replaced.
 */
export function fixDocCmds(cfg: HygieneCfg): number {
  const roots =
    cfg.documentation?.cmdRoots?.map((p) => resolve(cfg.root, p)) ?? [];
  if (!roots.length) return 0;
  let fixed = 0;
  for (const file of srcFiles({
    ...cfg,
    sourceRoots: roots,
    extensions: [".md", ".mdx"],
  })) {
    const src = readFileSync(file, "utf8");
    let inShellFence = false;
    const updated = src
      .split(N_REGEX)
      .map((s) => {
        const line = s.replace(R_N_END_REGEX, "");
        if (!inShellFence) {
          if (PNPM_FENCE.test(line)) inShellFence = true;
          return s;
        }
        if (FENCE_CLOSE.test(line)) {
          inShellFence = false;
          return s;
        }
        const match = PNPM_DIR_FLAG.exec(line);
        if (!match) return s;
        fixed++;
        return `${match[1]} --dir${match[2]}${match[3]}${match[4]}${s.slice(line.length)}`;
      })
      .join("");
    if (src !== updated) writeFileSync(file, updated);
  }
  return fixed;
}

/*//////////////////////////////////////////////////
DOCUMENTATION
//////////////////////////////////////////////////*/

export const DOC_DESC_NOTICE =
  "Ask an agent for meaningful documentation prose; this check only reports missing descriptions and never generates them in bulk.";
const DESC_OPTIONAL_TAGS = new Set([
  "abstract",
  "const",
  "default",
  "event",
  "hideconstructor",
  "internal",
  "package",
  "private",
  "protected",
  "public",
  "readonly",
  "sealed",
  "virtual",
]);

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

// hygiene-ignore single-use -- Keep the documented writeValidatedSrc declaration so its parameter and return contract remains attached.
/**
 * Writes a generated source update through a temporary file after validating
 * that the candidate still has no TypeScript or JavaScript parse errors.
 *
 * @param fileName Source file to replace.
 * @param src Candidate source text to validate and write.
 *
 * @return Nothing; throws before replacing the source when parsing fails.
 */
function writeValidSrc(fileName: string, src: string): boolean {
  try {
    if (/\.d\.[cm]?ts$/.test(fileName)) {
      if (
        (
          ts.createSourceFile(
            fileName,
            src,
            ts.ScriptTarget.Latest,
            true,
            srcKind(fileName),
          ) as ts.SourceFile & { parseDiagnostics: readonly ts.Diagnostic[] }
        ).parseDiagnostics.length
      )
        return false;
    } else {
      if (
        ts.transpileModule(src, {
          fileName,
          reportDiagnostics: true,
          compilerOptions: {
            allowJs: true,
            jsx: ts.JsxEmit.Preserve,
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ESNext,
          },
        }).diagnostics?.length
      )
        return false;
    }
  } catch {
    return false;
  }
  const tmp = `${fileName}.${process.pid}.hygiene.tmp`;
  try {
    writeFileSync(tmp, src);
    renameSync(tmp, fileName);
  } finally {
    try {
      unlinkSync(tmp);
    } catch {
      // The temporary file was renamed successfully.
    }
  }
  return true;
}

/**
 * Selects the TypeScript parser mode for a JavaScript or TypeScript filename.
 *
 * @param fileName Source filename whose extension determines the parser mode.
 *
 * @return TypeScript compiler script kind for the filename.
 */
function srcKind(fileName: string): ts.ScriptKind {
  return /\.[cm]?tsx?$/.test(fileName) && fileName.endsWith("x")
    ? ts.ScriptKind.TSX
    : ts.ScriptKind.TS;
}

/**
 * Selects import source text, extracting Astro frontmatter without parsing its template markup.
 *
 * @param fileName Source path whose extension determines whether frontmatter extraction is needed.
 * @param text Complete source text read from the file.
 *
 * @return Parseable import text, its source offset and line offset, or `undefined` for malformed Astro frontmatter.
 */
function duplicateImportSrc(
  fileName: string,
  text: string,
): { text: string; offset: number; lineOffset: number } | undefined {
  if (extname(fileName) !== ".astro") return { text, offset: 0, lineOffset: 0 };
  const match = text.match(
    /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/u,
  );
  if (!match || match.index === undefined) return undefined;
  const offset = match.index + match[0].indexOf(match[1]);
  return {
    text: match[1],
    offset,
    lineOffset: text.slice(0, offset).split(/\r?\n/u).length - 1,
  };
}

/**
 * Canonical groups used to order and label source imports.
 *
 * @param name Local import name whose casing indicates its category.
 *
 * @return Import group for API, component, or uppercase data names.
 */
function importGroup(name: string): "API" | "COMPONENTS" | "DATA" | "TYPES" {
  if (/^[A-Z][A-Z0-9_]*$/.test(name)) return "DATA";
  if (/^[A-Z]/.test(name)) return "COMPONENTS";
  return "API";
}

/**
 * Finds repeated named bindings that the source maintainer can merge without
 * changing import evaluation order or side-effect-only imports.
 *
 * @param files Configured source files to inspect.
 *
 * @return One finding for each later import declaration that repeats a binding.
 */
export function duplicateImportFindings(
  files: string[],
): DuplicateImportFinding[] {
  const findings: DuplicateImportFinding[] = [];
  for (const file of files) {
    if (!IMPORT_SUPPORTED.has(extname(file))) continue;
    const src = duplicateImportSrc(file, readFileSync(file, "utf8"));
    if (!src) continue;
    const parsed = ts.createSourceFile(
      file,
      src.text,
      ts.ScriptTarget.Latest,
      true,
      srcKind(file),
    );
    const seen = new Set<string>();
    for (const dec of parsed.statements.filter(ts.isImportDeclaration)) {
      if (!dec.importClause || !ts.isStringLiteral(dec.moduleSpecifier))
        continue;
      const keys: string[] = [];
      if (dec.importClause.name)
        keys.push(
          `${dec.moduleSpecifier.text}|${importGroup(dec.importClause.name.text)}|${dec.importClause.isTypeOnly ? "type" : "value"}|default:${dec.importClause.name.text}`,
        );
      if (
        dec.importClause.namedBindings &&
        ts.isNamespaceImport(dec.importClause.namedBindings)
      )
        keys.push(
          `${dec.moduleSpecifier.text}|${importGroup(dec.importClause.namedBindings.name.text)}|${dec.importClause.isTypeOnly ? "type" : "value"}|namespace:${dec.importClause.namedBindings.name.text}`,
        );
      if (
        dec.importClause.namedBindings &&
        ts.isNamedImports(dec.importClause.namedBindings)
      ) {
        for (const el of dec.importClause.namedBindings.elements) {
          const typeOnly = dec.importClause.isTypeOnly || el.isTypeOnly;
          keys.push(
            `${dec.moduleSpecifier.text}|${typeOnly ? "TYPES" : importGroup(el.name.text)}|${typeOnly ? "type" : "value"}|${el.getText(parsed).replace(TYPE_S_REGEX, "")}`,
          );
        }
      }
      if (keys.some((k) => seen.has(k))) {
        const { line } = parsed.getLineAndCharacterOfPosition(
          dec.getStart(parsed),
        );
        findings.push({
          file,
          line: line + src.lineOffset + 1,
          module: dec.moduleSpecifier.text,
        });
      }
      for (const key of keys) seen.add(key);
    }
  }
  return findings;
}

/**
 * Removes repeated, identical import declarations when their standalone lines carry no comments.
 *
 * @param files Configured source files to inspect and update.
 *
 * @return Number of duplicate declarations removed.
 */
export function fixDuplicateImports(files: string[]): number {
  let removed = 0;
  for (const file of files) {
    if (!IMPORT_SUPPORTED.has(extname(file))) continue;
    const text = readFileSync(file, "utf8");
    const src = duplicateImportSrc(file, text);
    if (!src) continue;
    const parsed = ts.createSourceFile(
      file,
      src.text,
      ts.ScriptTarget.Latest,
      true,
      srcKind(file),
    );
    const seen = new Set<string>();
    const edits: { start: number; end: number }[] = [];
    for (const dec of parsed.statements.filter(ts.isImportDeclaration)) {
      if (
        !dec.importClause ||
        !ts.isStringLiteral(dec.moduleSpecifier) ||
        dec.attributes
      )
        continue;
      const signature = dec.getText(parsed);
      if (!seen.has(signature)) {
        seen.add(signature);
        continue;
      }
      if (
        ts.getLeadingCommentRanges(src.text, dec.getFullStart())?.length ||
        ts.getTrailingCommentRanges(src.text, dec.end)?.length
      )
        continue;
      const lineStart =
        src.text.lastIndexOf("\n", dec.getStart(parsed) - 1) + 1;
      const newlineStart = src.text.indexOf("\n", dec.end);
      if (
        src.text.slice(lineStart, dec.getStart(parsed)).trim() ||
        src.text
          .slice(dec.end, newlineStart < 0 ? src.text.length : newlineStart)
          .trim()
      )
        continue;
      edits.push({
        start: src.offset + lineStart,
        end:
          src.offset + (newlineStart < 0 ? src.text.length : newlineStart + 1),
      });
    }
    if (!edits.length) continue;
    const updated = edits
      .sort((l, r) => r.start - l.start)
      .reduce((s, e) => `${s.slice(0, e.start)}${s.slice(e.end)}`, text);
    if (updated === text) continue;
    writeFileSync(file, updated);
    removed += edits.length;
  }
  return removed;
}

/**
 * Retains the historical API without changing source comments or section labels.
 *
 * @param root Repository root retained for compatibility with existing callers.
 * @param fileName Source file retained for compatibility with existing callers.
 *
 * @return Always `false`; source documentation remains agent-authored.
 */
export function maintainSrcFile(root: string, fileName: string): boolean {
  void root;
  void fileName;
  return false;
}

/**
 * Retains the historical cleanup API without deleting source comments or section labels.
 *
 * @param fileName Source file retained for compatibility with existing callers.
 *
 * @return Always `false`; comment cleanup requires an agent review.
 */
export function removeNonCodeComments(fileName: string): boolean {
  void fileName;
  return false;
}

/**
 * Adds Prettier protection to one-line imports that exceed the configured print width.
 *
 * @param fileName Absolute path to the source file whose imports are inspected.
 * @param printWidth Maximum line width before a Prettier ignore marker is inserted.
 *
 * @return `true` when one or more ignore markers were inserted.
 */
export function protectLongImports(
  fileName: string,
  printWidth = 200,
): boolean {
  if (!SUPPORTED.has(extname(fileName))) return false;
  const orig = readFileSync(fileName, "utf8");
  const eol = orig.includes("\r\n") ? "\r\n" : "\n";
  const parsed = ts.createSourceFile(
    fileName,
    orig,
    ts.ScriptTarget.Latest,
    true,
    srcKind(fileName),
  );
  const lineStarts = parsed.getLineStarts();
  const insertions = new Set<number>();
  for (const n of parsed.statements.filter(ts.isImportDeclaration)) {
    const lineStart =
      lineStarts[
        parsed.getLineAndCharacterOfPosition(n.getStart(parsed)).line
      ] ?? 0;
    const nline = orig.indexOf("\n", n.end);
    if (
      orig.slice(lineStart, nline < 0 ? orig.length : nline).replace(/\r$/, "")
        .length <= printWidth ||
      orig.slice(lineStart, n.getStart(parsed)).trim()
    )
      continue;
    const prevLineEnd = lineStart > 0 ? lineStart - 1 : -1;
    if (
      orig
        .slice(
          prevLineEnd >= 0 ? orig.lastIndexOf("\n", prevLineEnd - 1) + 1 : 0,
          prevLineEnd + 1,
        )
        .trim() === "// prettier-ignore"
    )
      continue;
    insertions.add(lineStart);
  }
  if (!insertions.size) return false;
  let next = orig;
  for (const offset of [...insertions].sort((a, b) => b - a)) {
    const nLine = orig.indexOf("\n", offset);
    next = `${next.slice(0, offset)}${orig.slice(offset, nLine < 0 ? orig.length : nLine).match(S_REGEX)?.[0] ?? ""}// prettier-ignore${eol}${next.slice(offset)}`;
  }
  return writeValidSrc(fileName, next);
}

/**
 * Selects the TypeScript parser mode used by documentation checks.
 *
 * @param fileName Filename whose extension determines the parser mode.
 *
 * @return TypeScript compiler script kind for the filename.
 */
function docScriptKind(fileName: string): ts.ScriptKind {
  if (/\.[cm]?tsx$/.test(fileName)) return ts.ScriptKind.TSX;
  if (/\.[cm]?jsx$/.test(fileName)) return ts.ScriptKind.JSX;
  if (/\.[cm]?js$/.test(fileName)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

/**
 * Checks whether a filename is supported by the documentation policy.
 *
 * @param fileName Source filename to test.
 *
 * @return `true` for supported JavaScript and TypeScript extensions.
 */
function docSupported(fileName: string): boolean {
  return /\.(?:c|m)?(?:js|jsx|ts|tsx)$/.test(fileName);
}

/**
 * Excludes generated and vendored sources from documentation policy checks.
 *
 * @param cfg hygiene configuration defining the repository root.
 * @param file Absolute source path to classify.
 *
 * @return Whether the file is outside generated and vendor directories.
 */
function docSrcIncluded(cfg: HygieneCfg, file: string): boolean {
  return !relative(cfg.root, file)
    .split(sep)
    .some((d) => ["generated", "vendor", "target", "out"].includes(d));
}

/**
 * Audits Doxygen blocks on C prototypes and definitions using Clang's declaration AST.
 *
 * @param cfg hygiene configuration used to render repository-relative diagnostics.
 * @param file C or header source path passed to Clang for declaration parsing.
 * @param src Source text whose documentation declarations are audited.
 * @param docSignatures Signatures already documented by matching source/header blocks.
 * @param missingTgts Map populated with missing declaration locations for duplicate suppression.
 *
 * @return Findings for missing, malformed, or misordered Doxygen documentation.
 */
function cDocFindings(
  cfg: HygieneCfg,
  file: string,
  src: string,
  docSignatures = new Set<string>(),
  missingTgts = new Map<string, string>(),
): DocFinding[] {
  const parsed = spawnSync(
    cfg.tools?.clang ?? "clang",
    [
      "-x",
      "c",
      "-std=c11",
      "-fsyntax-only",
      "-Wno-everything",
      "-Wno-unknown-pragmas",
      "-Wno-ignored-attributes",
      "-Xclang",
      "-ast-dump=json",
      file,
    ],
    { cwd: cfg.root, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 },
  );
  if (parsed.error || !parsed.stdout)
    return [
      {
        file: displayPath(cfg, file),
        line: 1,
        column: 1,
        name: "clang",
        kind: "function",
        reason: `Clang is required to inspect C documentation: ${parsed.error?.message ?? (parsed.stderr.trim() || "no AST output")}`,
        severity: "error",
      },
    ];
  const decs: {
    name: string;
    signature: string;
    line: number;
    params: string[];
    returnsValue: boolean;
    comment?: CNode;
  }[] = [];
  const walk = (node: CNode): void => {
    if (
      node.kind === "FunctionDecl" &&
      node.name &&
      node.loc?.offset !== undefined &&
      !node.loc.includedFrom &&
      (!node.loc.file || resolve(node.loc.file) === resolve(file))
    ) {
      const children = node.inner ?? [];
      decs.push({
        name: node.name,
        signature: `${node.name}|${node.type?.qualType ?? ""}`,
        line: node.loc.line ?? src.slice(0, node.loc.offset).split("\n").length,
        params: children
          .filter((c) => c.kind === "ParmVarDecl")
          .map((c) => c.name ?? "<unnamed>"),
        returnsValue: !/^void\s*\(/.test(node.type?.qualType ?? ""),
        comment: children.find((c) => c.kind === "FullComment"),
      });
    }
    for (const child of node.inner ?? []) walk(child);
  };
  walk(JSON.parse(parsed.stdout) as CNode);
  const rel = relative(cfg.root, file).split(sep).join("/");
  const author = Object.entries(cfg.documentation?.cAuthors ?? {})
    .filter(([p]) => rel.startsWith(p.replace(/\/$/, "") + "/"))
    .sort(([l], [r]) => r.length - l.length)[0]?.[1];
  const findings: DocFinding[] = [];
  const deduplicated = new Map<string, (typeof decs)[number]>();
  for (const declaration of decs) {
    const prev = deduplicated.get(declaration.signature);
    if (!prev || (!prev.comment && declaration.comment))
      deduplicated.set(declaration.signature, declaration);
  }
  for (const declaration of deduplicated.values()) {
    const comment = declaration.comment
      ? (function parseCComment(node: CNode): {
          summary: string;
          params: { name: string; description: string }[];
          returns?: string;
          authors: string[];
        } {
          const result = {
            summary: "",
            params: [] as { name: string; description: string }[],
            authors: [] as string[],
            returns: undefined as string | undefined,
          };
          const text = (curr: CNode): string =>
            (curr.text ?? "") + (curr.inner ?? []).map(text).join("");
          for (const child of node.inner ?? []) {
            if (child.kind === "ParagraphComment")
              result.summary += text(child);
            if (child.kind === "ParamCommandComment")
              result.params.push({
                name: child.param ?? "",
                description: text(child).trim(),
              });
            if (child.kind === "BlockCommandComment") {
              const val = text(child).trim();
              if (/^brief$/i.test(child.name ?? "")) result.summary += val;
              if (/^returns?$/i.test(child.name ?? "")) result.returns = val;
              if (/^author$/i.test(child.name ?? "")) result.authors.push(val);
            }
          }
          return result;
        })(declaration.comment)
      : undefined;
    const report = (
      name: string,
      kind: DocFinding["kind"],
      reason: string,
    ): void => {
      findings.push({
        file: displayPath(cfg, file),
        line: declaration.line,
        column: 1,
        name,
        kind,
        reason,
        severity: "error",
      });
    };
    if (!comment) {
      missingTgts.set(
        `${displayPath(cfg, file)}|${declaration.line}|${declaration.name}`,
        declaration.signature,
      );
      report(
        declaration.name,
        "function",
        `missing documentation block for ${declaration.name}`,
      );
      continue;
    }
    docSignatures.add(declaration.signature);
    if (!comment.summary.trim())
      report("<summary>", "summary", "add a meaningful documentation summary");
    const documented = comment.params.map(({ name: n }) => n);
    for (const name of declaration.params)
      if (!documented.includes(name))
        report(`@param ${name}`, "param", `missing @param ${name}`);
    for (const name of new Set(
      documented.filter((n) => !declaration.params.includes(n)),
    ))
      report(`@param ${name}`, "param", `stale @param ${name}`);
    if (declaration.params.some((n, i) => documented[i] !== n))
      report(
        "@param order",
        "param",
        `@param tags must follow signature order: ${declaration.params.join(", ")}`,
      );
    for (const { name, description: desc } of comment.params)
      if (declaration.params.includes(name) && !desc.trim())
        report(
          `@param ${name}`,
          "param",
          `missing description for @param ${name}`,
        );
    if (declaration.returnsValue && !comment.returns?.trim())
      report("@return", "return", "missing @return description");
    if (author && !comment.authors.includes(author))
      report(
        `@author ${author}`,
        "tag",
        `missing or incorrect @author ${author}`,
      );
  }
  return findings;
}

/**
 * Checks whether a node has a JSDoc or TSDoc block in its leading trivia.
 *
 * @param node Declaration node to inspect.
 * @param src Source text containing the node.
 *
 * @return `true` when a documentation comment directly precedes the node.
 */
function documented(node: ts.Node, src: string): boolean {
  const tgt = docTgt(node);
  const doc = [
    ...src.slice(tgt.getFullStart(), tgt.getStart()).matchAll(S_S_G_REGEX()),
  ].at(-1);
  if (!doc) return false;
  // The generated file header is source-level metadata, not documentation for
  // the first declaration. Only exclude it when the block is the first
  // path-bearing TSDoc in the file; a declaration's own later TSDoc remains
  // valid even when the file also has a header.
  let prefix = src
    .slice(0, tgt.getFullStart() + doc.index!)
    .replace(UFEFF_REGEX, "");
  if (prefix.startsWith("#!")) prefix = prefix.slice(prefix.indexOf("\n") + 1);
  return !(
    prefix.trim() === "" &&
    doc[0]!
      .slice(3, -2)
      .split(R_N_REGEX)
      .map((l) => l.replace(S_CLASS_3, "").trim())
      .some((l) => C_M_JS_JSX_TS_TSX_REGEX.test(l))
  );
}

/**
 * Checks whether a declaration carries an export modifier.
 *
 * @param node Declaration node to inspect.
 *
 * @return `true` when the node is explicitly exported.
 */
function exported(node: ts.Node): boolean {
  const tgt = docTgt(node);
  return !!(
    ts.canHaveModifiers(tgt) &&
    ts.getModifiers(tgt)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
  );
}

/**
 * Extracts identifiers from a parameter's object or array binding pattern.
 *
 * @param name Parameter binding to inspect.
 *
 * @return Bound identifier names in source order.
 */
function bindingParamNames(name: ts.BindingName): string[] {
  if (ts.isIdentifier(name)) return [name.text];
  return name.elements.flatMap((e) =>
    ts.isOmittedExpression(e) ? [] : bindingParamNames(e.name),
  );
}

/**
 * Chooses the TSDoc parameter-tag names for a declared function parameter.
 *
 * @param param Parameter declaration whose binding names should be documented.
 * @param index Zero-based parameter position used when the binding has no identifiers.
 *
 * @return Bound identifier names, or a positional fallback for an empty pattern.
 */
function fnParamNames(param: ts.ParameterDeclaration, index: number): string[] {
  if (ts.isIdentifier(param.name)) return [param.name.text];
  const names = [...new Set(bindingParamNames(param.name))];
  return names.length ? names : [`param${index + 1}`];
}

/**
 * Gets the declared identifier used in a documentation diagnostic.
 *
 * @param node Declaration node whose name should be reported.
 *
 * @return Identifier text, or `<anonymous>` when the declaration has no identifier.
 */
function docNodeName(node: ts.Node): string {
  if (ts.isConstructorDeclaration(node)) return "constructor";
  const tgt = docTgt(node);
  if (tgt !== node && ts.isVariableStatement(tgt)) {
    const dec = tgt.declarationList.declarations.find((c) =>
      containsNode(c, node),
    );
    if (dec) return dec.name.getText();
  }
  const candidate = (node as unknown as { name?: ts.Node }).name ?? node;
  return ts.isIdentifier(candidate)
    ? candidate.text
    : ts.isStringLiteral(candidate) || ts.isNumericLiteral(candidate)
      ? candidate.text
      : candidate === node
        ? "<anonymous>"
        : candidate.getText();
}

/**
 * Finds the declaration that owns documentation for a named function value.
 *
 * @param node Function-like declaration or expression to resolve.
 *
 * @return Variable statement for a named function value, otherwise node itself.
 */
function docTgt(node: ts.Node): ts.Node {
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
    if (
      ts.isVariableDeclaration(node.parent) &&
      node.parent.initializer === node
    ) {
      let tgt: ts.Node = node.parent;
      while (tgt.parent && !ts.isVariableStatement(tgt)) tgt = tgt.parent;
      return tgt;
    }
  }
  return node;
}

/**
 * Checks whether a function-like declaration has a stable name and needs its own documentation.
 *
 * @param node Syntax node to inspect.
 *
 * @return Whether node is a named function, method, constructor, or named function value.
 */
function isNamedDocumentationFn(
  node: ts.Node,
): node is ts.SignatureDeclaration {
  if (!ts.isFunctionLike(node)) return false;
  for (let parent = node.parent; parent; parent = parent.parent)
    if (ts.isFunctionLike(parent)) return false;
  if (
    ts.isFunctionDeclaration(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isConstructorDeclaration(node) ||
    ts.isGetAccessorDeclaration(node) ||
    ts.isSetAccessorDeclaration(node) ||
    ts.isMethodSignature(node)
  )
    return true;
  if (ts.isFunctionExpression(node))
    return Boolean(node.name) || docTgt(node) !== node;
  if (ts.isArrowFunction(node)) return docTgt(node) !== node;
  return false;
}

/**
 * Tests whether an AST node is nested under a declaration.
 *
 * @param parent Candidate ancestor node.
 * @param tgt Node whose ancestors should be searched.
 *
 * @return Whether target is parent or a descendant of parent.
 */
function containsNode(parent: ts.Node, tgt: ts.Node): boolean {
  for (let node: ts.Node | undefined = tgt; node; node = node.parent)
    if (node === parent) return true;
  return false;
}

/**
 * Scans source text for TSDoc blocks without treating comment-shaped text inside literals as documentation.
 *
 * @param src Source text to scan.
 * @param parsed Parsed source file whose language variant should be respected.
 *
 * @return TSDoc blocks with their source offsets and original text.
 */
function tsdocBlocks(src: string, parsed: ts.SourceFile): TSDocBlock[] {
  const blocks: TSDocBlock[] = [];
  const literals: Array<{ start: number; end: number }> = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isStringLiteralLike(node) ||
      ts.isRegularExpressionLiteral(node) ||
      ts.isJsxText(node) ||
      ts.isTemplateExpression(node)
    )
      literals.push({ start: node.getStart(parsed), end: node.end });
    ts.forEachChild(node, visit);
  };
  visit(parsed);
  const scanner = ts.createScanner(
    ts.ScriptTarget.Latest,
    false,
    parsed.languageVariant,
    src,
  );
  for (
    let token = scanner.scan();
    token !== ts.SyntaxKind.EndOfFileToken;
    token = scanner.scan()
  ) {
    if (token !== ts.SyntaxKind.MultiLineCommentTrivia) continue;
    const start = scanner.getTokenPos();
    const end = scanner.getTextPos();
    const text = src.slice(start, end);
    if (
      text.startsWith("/**") &&
      !literals.some((l) => l.start <= start && end <= l.end)
    )
      blocks.push({ start, end, text });
  }
  return blocks;
}

/**
 * Converts a TSDoc block into normalized content lines while retaining each line's source offset.
 *
 * @param block TSDoc block to split.
 *
 * @return TSDoc content lines with comment markers removed.
 */
function tsdocLines(block: TSDocBlock): TSDocLine[] {
  const body = block.text.slice(3, -2);
  const lineSize = body.includes("\r\n") ? 2 : 1;
  let offset = block.start + 3;
  return body.split(R_N_REGEX).map((l) => {
    // hygiene-ignore single-use -- Record this line's starting offset before advancing to the next line.
    const result = { offset, text: l.replace(S_CLASS_3, "").trim() };
    offset += l.length + lineSize;
    return result;
  });
}

// hygiene-ignore single-use -- Keep the documented fileHeaderBlock declaration so its parameter and return contract remains attached.
/**
 * Finds the generated path-bearing mock-TSDoc block at the top of a source file, allowing a shebang and whitespace before it.
 *
 * @param src Source text to inspect.
 * @param blocks TSDoc blocks found in the source.
 *
 * @return The top-level file-header block, or `undefined` when it is missing.
 */
function fileHeaderBlock(
  src: string,
  blocks: TSDocBlock[],
): TSDocBlock | undefined {
  return blocks.find((b) => {
    let prefix = src.slice(0, b.start).replace(UFEFF_REGEX, "");
    if (prefix.startsWith("#!"))
      prefix = prefix.slice(prefix.indexOf("\n") + 1);
    return (
      prefix.trim() === "" &&
      tsdocLines(b).some((l) => C_M_JS_JSX_TS_TSX_REGEX.test(l.text))
    );
  });
}

/**
 * Parses TSDoc tags and joins continuation lines with their leading tag line.
 *
 * @param lines Normalized TSDoc content lines.
 *
 * @return Parsed tag names, subjects, descriptions, and source offsets.
 */
function tsdocTagEntries(
  lines: TSDocLine[],
): { tag: string; subject: string; description: string; offset: number }[] {
  const entries: {
    tag: string;
    subject: string;
    description: string;
    offset: number;
  }[] = [];
  for (let idx = 0; idx < lines.length; idx += 1) {
    const match = lines[idx]!.text.match(/^@(\S+)(?:\s+(.*))?$/);
    if (!match) continue;
    const tag = match[1]!;
    const content = [match[2] ?? ""];
    let n = idx + 1;
    while (n < lines.length && !lines[n]!.text.startsWith("@")) {
      if (lines[n]!.text) content.push(lines[n]!.text);
      n += 1;
    }
    const rawContent = content.join(" ").trim();
    const paramText =
      rawContent.replace(/^\{[^}]*\}\s*/, "").split(/\s+/)[0] ?? "";
    entries.push({
      tag,
      subject:
        tag.toLowerCase() === "param"
          ? paramText.replace(/^\[/, "").replace(/\]$/, "").split("=")[0]!
          : tag.toLowerCase() === "typeparam"
            ? paramText
            : "",
      description: (function tagDesc(tag: string, content: string): string {
        let desc = content.trim().replace(S_CLASS_5, "");
        if (tag.toLowerCase() === "param" || tag.toLowerCase() === "typeparam")
          desc = desc.replace(/^\[[^\]]+\]\s*/, "").replace(/^\S+\s*/, "");
        return desc.replace(/^[-:]\s*/, "").trim();
      })(tag, rawContent),
      offset: lines[idx]!.offset,
    });
    idx = n - 1;
  }
  return entries;
}

/**
 * Checks the order and blank-line boundaries of parameter and return tags.
 *
 * @param cfg hygiene configuration used to render repository-relative paths.
 * @param file Source file containing the documentation block.
 * @param parsed Parsed source file used for diagnostic locations.
 * @param lines Normalized lines in one TSDoc block.
 *
 * @return Findings for misplaced tags or missing group separators.
 */
function tsdocLayoutFindings(
  cfg: HygieneCfg,
  file: string,
  parsed: ts.SourceFile,
  lines: TSDocLine[],
): DocFinding[] {
  const findings: DocFinding[] = [];
  const params = lines.flatMap((l, i) =>
    /^@param\b/iu.test(l.text) ? [i] : [],
  );
  const report = (idx: number, reason: string): void => {
    findings.push(
      docCommentReport(
        file,
        parsed,
        lines[idx]!.offset,
        "<TSDoc layout>",
        "tag",
        reason,
        cfg,
      ),
    );
  };
  const firstParam = params[0];
  const firstReturn = lines.flatMap((l, i) =>
    /^@returns?\b/iu.test(l.text) ? [i] : [],
  )[0];
  if (
    firstParam !== undefined &&
    (firstReturn === undefined || firstParam < firstReturn) &&
    firstParam > 0 &&
    lines[firstParam - 1]!.text !== ""
  )
    report(
      firstParam,
      "separate the description and @param group with a blank * line",
    );
  for (const idx of params.slice(1))
    if (idx > 0 && lines[idx - 1]!.text === "")
      report(idx, "keep @param tags together without blank lines");
  if (firstReturn !== undefined) {
    for (const idx of params.filter((i) => i > firstReturn))
      report(idx, "put every @param tag before @return");
    if (firstReturn > 0 && lines[firstReturn - 1]!.text !== "")
      report(
        firstReturn,
        firstParam === undefined
          ? "separate the description and @return with a blank * line"
          : "separate the @param group and @return with a blank * line",
      );
  }
  return findings;
}

// hygiene-ignore single-use -- Keep the documented returnsVal declaration so its parameter and return contract remains attached.
/**
 * Determines whether a function exposes a value through its return type or body.
 *
 * @param node Function declaration whose return contract is being checked.
 *
 * @return `true` when callers can receive a value rather than only completion.
 */
function returnsVal(node: ts.SignatureDeclaration): boolean {
  if (ts.isConstructorDeclaration(node) || ts.isSetAccessorDeclaration(node))
    return false;
  if (ts.isArrowFunction(node) && !ts.isBlock(node.body)) return true;
  const returnType = node.type?.getText().replace(/\s+/g, "") ?? "";
  if (returnType === "void" || returnType === "Promise<void>") return false;
  if (node.type) return true;
  let valReturn = false;

  const visit = (child: ts.Node): void => {
    if (valReturn) return;
    if (ts.isReturnStatement(child) && child.expression) valReturn = true;
    ts.forEachChild(child, visit);
  };
  if ("body" in node && node.body) visit(node.body);
  return valReturn;
}

// hygiene-ignore single-use -- Keep the docBlockFor declaration so its parameter and return contract remains attached.
/**
 * Finds the TSDoc block directly attached to a declaration.
 *
 * @param src Source text containing the declaration and its comments.
 * @param node Declaration whose leading documentation is required.
 *
 * @return The attached TSDoc block, or `undefined` when the declaration is undocumented.
 */
function docBlockFor(src: string, node: ts.Node): TSDocBlock | undefined {
  const range = (
    ts.getLeadingCommentRanges(src, docTgt(node).getFullStart()) ?? []
  ).at(-1);
  if (
    !range ||
    range.kind !== ts.SyntaxKind.MultiLineCommentTrivia ||
    !src.slice(range.pos, range.end).startsWith("/**")
  )
    return undefined;
  return {
    start: range.pos,
    end: range.end,
    text: src.slice(range.pos, range.end),
  };
}

// hygiene-ignore single-use -- Keep the documented descriptionFindingsForFile declaration so its parameter and return contract remains attached.
/**
 * Audits existing TSDoc prose without inventing replacement text. Generated file
 * path headers are source metadata and are intentionally excluded from this audit.
 *
 * @param cfg hygiene configuration used to render repository-relative paths.
 * @param file Absolute source path being inspected.
 * @param src Source text containing the documentation blocks.
 * @param parsed Parsed source file used for locations and comment scanning.
 *
 * @return Warning findings for missing file, summary, or tag descriptions.
 */
function descFindingsForFile(
  cfg: HygieneCfg,
  file: string,
  src: string,
  parsed: ts.SourceFile,
): DocFinding[] {
  const blocks = tsdocBlocks(src, parsed);
  const findings: DocFinding[] = [];
  const header = fileHeaderBlock(src, blocks);
  if (cfg.documentation?.required?.fileHeader) {
    const expected = displayPath(cfg, file).replaceAll("\\", "/");
    let repoRoot = resolve(cfg.root);
    while (!existsSync(resolve(repoRoot, ".git"))) {
      const parent = dirname(repoRoot);
      if (parent === repoRoot) break;
      repoRoot = parent;
    }
    const lines = header
      ? tsdocLines(header)
          .map((l) => l.text)
          .filter(Boolean)
      : [];
    if (
      !header ||
      ![
        expected,
        existsSync(resolve(repoRoot, ".git"))
          ? relative(repoRoot, file).replaceAll("\\", "/")
          : expected,
      ].includes(lines[0] ?? "")
    )
      findings.push(
        docCommentReport(
          file,
          parsed,
          header?.start ?? 0,
          expected,
          "file",
          `start the file with a TSDoc header whose first content line is ${expected}`,
          cfg,
        ),
      );
    else if (!lines[1] || lines[1]!.startsWith("@"))
      findings.push(
        docCommentReport(
          file,
          parsed,
          header.start,
          expected,
          "file",
          `add a meaningful file description after ${expected}`,
          cfg,
        ),
      );
  }
  if (cfg.documentation?.required?.multilineTsdoc)
    for (const block of blocks)
      if (
        !R_N_U_REGEX.test(block.text) &&
        !S_TYPE_SATISFIES_B_U_REGEX.test(block.text)
      )
        findings.push(
          docCommentReport(
            file,
            parsed,
            block.start,
            "<TSDoc opening>",
            "summary",
            "put the TSDoc description on the line after /**",
            cfg,
          ),
        );
  const attached = new Set<number>();
  const requiredAttached = new Set<number>();
  const inlineContainers: ts.Node[] = [];
  const requirements = { functions: true, ...cfg.documentation?.required };

  const markAttached = (node: ts.Node): void => {
    if (ts.isTypeNode(node) || ts.isObjectLiteralExpression(node))
      inlineContainers.push(node);
    const tgt = docTgt(node);
    const requiresDocumentation =
      ((ts.isClassDeclaration(node) ||
        ts.isEnumDeclaration(node) ||
        ts.isInterfaceDeclaration(node) ||
        ts.isTypeAliasDeclaration(node)) &&
        requirements.types) ||
      (isNamedDocumentationFn(node) &&
        (requirements.functions ||
          (requirements.exportedFunctions && exported(node)))) ||
      ((ts.isPropertySignature(node) ||
        ts.isMethodSignature(node) ||
        ts.isCallSignatureDeclaration(node) ||
        ts.isConstructSignatureDeclaration(node) ||
        ts.isIndexSignatureDeclaration(node)) &&
        requirements.types);
    if (
      ts.isDeclarationStatement(node) ||
      ts.isFunctionLike(node) ||
      ts.isClassLike(node) ||
      ts.isEnumMember(node) ||
      ts.isPropertySignature(node) ||
      ts.isMethodSignature(node) ||
      ts.isCallSignatureDeclaration(node) ||
      ts.isConstructSignatureDeclaration(node) ||
      ts.isIndexSignatureDeclaration(node) ||
      ts.isTypeParameterDeclaration(node) ||
      ts.isTypeNode(node) ||
      ts.isVariableStatement(node)
    )
      for (const range of ts.getLeadingCommentRanges(src, tgt.getFullStart()) ??
        [])
        if (
          src.slice(range.pos, range.end).startsWith("/**") &&
          S_ONLY_REGEX.test(src.slice(range.end, tgt.getStart(parsed)))
        ) {
          attached.add(range.pos);
          if (requiresDocumentation) requiredAttached.add(range.pos);
        }
    ts.forEachChild(node, markAttached);
  };
  markAttached(parsed);
  for (const block of blocks)
    if (
      inlineContainers.some((n) => n.pos <= block.start && block.end <= n.end)
    )
      attached.add(block.start);
  for (const block of blocks) {
    if (
      !tsdocTagEntries(tsdocLines(block)).some(
        (e) => e.tag.toLowerCase() === "typedef",
      )
    )
      continue;
    attached.add(block.start);
    if (requirements.types) requiredAttached.add(block.start);
  }
  for (const block of blocks) {
    if (block === header) continue;
    // JSDoc type casts and parameter annotations document expressions rather than declarations.
    if (/@type\s*\{/u.test(block.text)) continue;
    if (!attached.has(block.start)) {
      findings.push(
        docCommentReport(
          file,
          parsed,
          block.start,
          "<detached TSDoc>",
          "orphan",
          "remove or attach this TSDoc to a declaration",
          cfg,
        ),
      );
      continue;
    }
    if (cfg.documentation?.required?.multilineTsdoc)
      findings.push(
        ...tsdocLayoutFindings(cfg, file, parsed, tsdocLines(block)),
      );
    if (!requiredAttached.has(block.start)) continue;
    const lines = tsdocLines(block);
    const firstTag = lines.findIndex((l) => l.text.startsWith("@"));
    if (
      !lines
        .slice(0, firstTag < 0 ? lines.length : firstTag)
        .map((l) => l.text)
        .filter(Boolean).length
    )
      findings.push(
        docCommentReport(
          file,
          parsed,
          block.start,
          "<TSDoc summary>",
          "summary",
          "add a meaningful description for this TSDoc block",
          cfg,
        ),
      );
    for (const entry of tsdocTagEntries(lines)) {
      if (DESC_OPTIONAL_TAGS.has(entry.tag.toLowerCase()) || entry.description)
        continue;
      const name = `@${entry.tag}${entry.subject ? ` ${entry.subject}` : ""}`;
      findings.push(
        docCommentReport(
          file,
          parsed,
          entry.offset,
          name,
          entry.tag.toLowerCase() === "param"
            ? "param"
            : entry.tag.toLowerCase() === "return" ||
                entry.tag.toLowerCase() === "returns"
              ? "return"
              : "tag",
          `add a meaningful description for ${name}`,
          cfg,
        ),
      );
    }
  }
  return findings;
}

/**
 * Creates an error finding anchored to a TSDoc comment offset.
 *
 * @param file Absolute source path containing the comment.
 * @param parsed Parsed source file used to calculate the location.
 * @param offset Zero-based source offset for the comment or tag.
 * @param name Display name for the missing documentation.
 * @param kind Documentation audit category.
 * @param reason Human-readable remediation reason.
 * @param cfg hygiene configuration defining the repository root.
 *
 * @return Documentation error.
 */
function docCommentReport(
  file: string,
  parsed: ts.SourceFile,
  offset: number,
  name: string,
  kind: DocFinding["kind"],
  reason: string,
  cfg: HygieneCfg,
): DocFinding {
  const pos = parsed.getLineAndCharacterOfPosition(offset);
  return {
    file: displayPath(cfg, file),
    line: pos.line + 1,
    column: pos.character + 1,
    name,
    kind,
    reason,
    severity: "error",
  };
}

/**
 * Creates a documentation finding with a repository-relative source location.
 *
 * @param file Absolute path to the source file.
 * @param parsed Parsed source file used to calculate the location.
 * @param node Undocumented node that triggered the finding.
 * @param name Display name for the node.
 * @param kind Documentation category for the finding.
 * @param reason Human-readable remediation reason.
 * @param cfg hygiene configuration defining the repository root.
 *
 * @return Structured documentation finding.
 */
function docReport(
  file: string,
  parsed: ts.SourceFile,
  node: ts.Node,
  name: string,
  kind: DocFinding["kind"],
  reason: string,
  cfg: HygieneCfg,
): DocFinding {
  const pos = parsed.getLineAndCharacterOfPosition(node.getStart(parsed));
  return {
    file: displayPath(cfg, file),
    line: pos.line + 1,
    column: pos.character + 1,
    name,
    kind,
    reason,
    severity: "error",
  };
}

/**
 * Finds the first top-level function or variable that renders JSX as a named component.
 *
 * @param parsed TypeScript source parsed with the file's JSX mode.
 *
 * @return The first component declaration, or `undefined` when the file has none.
 */
function firstComponent(parsed: ts.SourceFile): ts.Node | undefined {
  const rendersJsx = (root: ts.Node): boolean => {
    if (
      ts.isJsxElement(root) ||
      ts.isJsxSelfClosingElement(root) ||
      ts.isJsxFragment(root)
    )
      return true;
    let found = false;
    ts.forEachChild(root, (child) => {
      if (!found && rendersJsx(child)) found = true;
    });
    return found;
  };
  for (const statement of parsed.statements) {
    if (
      ts.isFunctionDeclaration(statement) &&
      statement.name &&
      A_Z_U_REGEX.test(statement.name.text) &&
      statement.body &&
      rendersJsx(statement.body)
    )
      return statement;
    if (!ts.isVariableStatement(statement)) continue;
    for (const dec of statement.declarationList.declarations) {
      if (
        !ts.isIdentifier(dec.name) ||
        !A_Z_U_REGEX.test(dec.name.text) ||
        !dec.initializer
      )
        continue;
      if (
        (ts.isArrowFunction(dec.initializer) ||
          ts.isFunctionExpression(dec.initializer)) &&
        rendersJsx(dec.initializer)
      )
        return statement;
    }
  }
  return undefined;
}

/**
 * Finds the first top-level variable derived from Astro context.
 *
 * @param parsed Astro frontmatter parsed as TypeScript.
 *
 * @return The first variable statement that reads an Astro property.
 */
function firstAstroVal(
  parsed: ts.SourceFile,
): ts.VariableStatement | undefined {
  return parsed.statements.find(
    (statement): statement is ts.VariableStatement => {
      if (!ts.isVariableStatement(statement)) return false;
      let found = false;
      const visit = (node: ts.Node): void => {
        if (found) return;
        if (
          ts.isPropertyAccessExpression(node) &&
          ts.isIdentifier(node.expression) &&
          node.expression.text === "Astro"
        ) {
          found = true;
          return;
        }
        ts.forEachChild(node, visit);
      };
      visit(statement);
      return found;
    },
  );
}

/**
 * Checks whether a source banner with the requested label occurs before a source declaration.
 *
 * @param src Source text containing section comments.
 * @param sections Parsed standalone comment sections.
 * @param label Required section label.
 * @param before Declaration that the section must precede.
 * @param after Optional declaration that the section must follow.
 *
 * @return Whether a matching banner appears in the requested source range.
 */
function hasBannerBetween(
  src: string,
  sections: ReturnType<typeof sectionCommentRanges>,
  label: string,
  before: number,
  after = -1,
): boolean {
  return sections.some((section) => {
    if (
      section.kind !== "banner" ||
      section.start >= before ||
      section.start <= after
    )
      return false;
    return new RegExp(
      `^\\/\\*\\/{3,}[ \\t]*\\r?\\n[ \\t]*${label}[ \\t]*\\r?\\n\\/{3,}\\*\\/$`,
      "u",
    ).test(src.slice(section.start, section.end));
  });
}

/**
 * Checks whether top-level types are covered by populated domain sections.
 *
 * @param src Source containing section banners.
 * @param sections Parsed standalone comment sections.
 * @param types Top-level type declarations in source order.
 * @param importEnd End of the last import or IMPORTS banner.
 * @param parsed Parsed TypeScript source.
 *
 * @return Whether each type belongs to a populated domain section after imports.
 */
function hasTypeDomainSections(
  src: string,
  sections: ReturnType<typeof sectionCommentRanges>,
  types: (ts.TypeAliasDeclaration | ts.InterfaceDeclaration)[],
  importEnd: number,
  parsed: ts.SourceFile,
): boolean {
  const banners = sections.flatMap((section) => {
    if (section.kind !== "banner") return [];
    const label = CLASS_3_T_R_N_T_A_Z_A_Z0_9_T_R_N_3_U_REGEX.exec(
      src.slice(section.start, section.end),
    )?.[1]?.trim();
    return label && !["IMPORTS", "TYPES", "COMPONENTS"].includes(label)
      ? [{ ...section, label }]
      : [];
  });
  const applicable = banners.filter(
    (section) =>
      section.start > importEnd && section.start < types.at(-1)!.getEnd(),
  );
  if (!applicable.length || applicable[0]!.start >= types[0]!.getStart(parsed))
    return false;
  return (
    applicable.every((section, index) => {
      const end = applicable[index + 1]?.start ?? types.at(-1)!.getEnd();
      return types.some(
        (type) =>
          type.getStart(parsed) > section.end && type.getStart(parsed) < end,
      );
    }) &&
    types.every((type) =>
      applicable.some((section) => section.start < type.getStart(parsed)),
    )
  );
}

/**
 * Checks whether top-level types are covered by populated domain sections.
 *
 * @param src Source containing section banners.
 * @param sections Parsed standalone comment sections.
 * @param types Top-level type declarations in source order.
 * @param importEnd End of the last import or IMPORTS banner.
 * @param parsed Parsed TypeScript source.
 *
 * @return Whether each type belongs to a populated domain section after imports.
 */
function hasTypeDomainSections(
	src: string,
	sections: ReturnType<typeof sectionCommentRanges>,
	types: (ts.TypeAliasDeclaration | ts.InterfaceDeclaration)[],
	importEnd: number,
	parsed: ts.SourceFile,
): boolean {
	const banners = sections.flatMap(section => {
		if (section.kind !== 'banner') return [];
		const label = CLASS_3_T_R_N_T_A_Z_A_Z0_9_T_R_N_3_U_REGEX.exec(src.slice(section.start, section.end))?.[1]?.trim();
		return label && !['IMPORTS', 'TYPES', 'COMPONENTS'].includes(label) ? [{ ...section, label }] : [];
	});
	const applicable = banners.filter(section => section.start > importEnd && section.start < types.at(-1)!.getEnd());
	if (!applicable.length || applicable[0]!.start >= types[0]!.getStart(parsed)) return false;
	return (
		applicable.every((section, index) => {
			const end = applicable[index + 1]?.start ?? types.at(-1)!.getEnd();
			return types.some(type => type.getStart(parsed) > section.end && type.getStart(parsed) < end);
		}) && types.every(type => applicable.some(section => section.start < type.getStart(parsed)))
	);
}

/**
 * Checks authored section fences and the position of static imports without
 * treating section-like text inside strings or comments as source structure.
 *
 * @param cfg hygiene configuration used for repository-relative locations.
 * @param file Absolute path of the source file.
 * @param src JavaScript, TypeScript, or Astro frontmatter source.
 * @param parsed Parsed source used to identify static import declarations.
 * @param lineOffset Number of lines before extracted Astro frontmatter.
 *
 * @return Missing, misplaced, duplicate, and empty section findings.
 */
function sectionFindings(
  cfg: HygieneCfg,
  file: string,
  src: string,
  parsed: ts.SourceFile,
  lineOffset = 0,
): DocFinding[] {
  const sections = sectionCommentRanges(src).flatMap((r) => {
    const text = src.slice(r.start, r.end);
    const match =
      r.kind === "banner"
        ? CLASS_3_T_R_N_T_A_Z_A_Z0_9_T_R_N_3_U_REGEX.exec(text)
        : S_A_Z_A_Z0_9_S_U_REGEX.exec(text);
    return match
      ? [{ ...r, label: match[1]!.trim(), banner: r.kind === "banner" }]
      : [];
  });
  const code: number[] = [];
  const collectCode = (node: ts.Node): void => {
    if (ts.isJSDoc(node)) return;
    if (node !== parsed) code.push(node.getStart(parsed));
    ts.forEachChild(node, collectCode);
  };
  collectCode(parsed);
  const findings: DocFinding[] = [];
  const sectionRanges = new Map(sections.map((s) => [s.start, s]));
  const report = (offset: number, label: string, reason: string): void => {
    const pos = parsed.getLineAndCharacterOfPosition(offset);
    findings.push({
      file: displayPath(cfg, file),
      line: pos.line + lineOffset + 1,
      column: pos.character + 1,
      name: label,
      kind: "section",
      reason,
      severity: "error",
    });
  };
  const seen = new Set<string>();
  const importSection = sections.find((s) => s.label === "IMPORTS" && s.banner);
  const firstRenderedComponent = firstComponent(parsed);
  for (const [index, section] of sections.entries()) {
    const fnPhase = isFnPhaseSection(section.start, section.label, parsed);
    const importGroup = Boolean(
      importSection &&
      !section.banner &&
      section.start > importSection.end &&
      section.start <
        (sections.find((n) => n.banner && n.start > importSection.start)
          ?.start ?? src.length),
    );
    if (
      sectionRanges.has(section.start) &&
      needsBlankLineBeforeSection(src, section.start)
    )
      report(
        section.start,
        section.label,
        "add a blank line before this comment section",
      );
    if (section.banner && needsBlankLineAfterSection(src, section.end))
      report(
        section.start,
        section.label,
        "add a blank line after this comment section",
      );
    if (!section.banner && hasBlankLineAfterGroup(src, section.end))
      report(
        section.start,
        section.label,
        "remove the blank line after this comment group",
      );
    if (!importGroup && !fnPhase && seen.has(section.label))
      report(section.start, section.label, "merge duplicate section headings");
    if (!importGroup && !fnPhase) seen.add(section.label);
    const nextBanner = sections.slice(index + 1).find((n) => n.banner);
    if (
      !importGroup &&
      !fnPhase &&
      !code.some(
        (o) => o >= section.end && o < (nextBanner?.start ?? src.length),
      ) &&
      !(
        nextBanner?.label === "COMPONENTS" &&
        firstRenderedComponent &&
        firstRenderedComponent.getStart(parsed) > nextBanner.end &&
        firstRenderedComponent.getStart(parsed) <
          (sections.slice(index + 2).find((n) => n.banner)?.start ?? src.length)
      )
    )
      report(
        section.start,
        section.label,
        "remove the empty section heading or add its source content",
      );
  }
  const imports = parsed.statements.filter(
    (s): s is ts.ImportDeclaration | ts.ImportEqualsDeclaration =>
      ts.isImportDeclaration(s) || ts.isImportEqualsDeclaration(s),
  );
  const directives: { start: number; end: number }[] = [];
  for (const statement of parsed.statements) {
    if (
      !ts.isExpressionStatement(statement) ||
      !ts.isStringLiteral(statement.expression) ||
      !new Set(["use client", "use server", "use strict"]).has(
        statement.expression.text,
      )
    )
      break;
    directives.push({
      start: statement.getStart(parsed),
      end: statement.getEnd(),
    });
  }
  if (imports.length && !importSection)
    report(
      imports[0]!.getStart(parsed),
      "IMPORTS",
      "add an IMPORTS section heading before static imports",
    );
  if (!imports.length && importSection)
    report(
      importSection.start,
      "IMPORTS",
      "remove the IMPORTS heading from a file without static imports",
    );
  if (importSection) {
    if (
      code.some(
        (o) =>
          o < importSection.start &&
          !directives.some((d) => o >= d.start && o < d.end),
      )
    )
      report(
        importSection.start,
        "IMPORTS",
        "move the IMPORTS section before source code",
      );
    const nextBanner =
      sections.find((s) => s.banner && s.start > importSection.start)?.start ??
      src.length;
    for (const dec of imports) {
      const offset = dec.getStart(parsed);
      if (offset < importSection.end || offset >= nextBanner)
        report(
          offset,
          "IMPORTS",
          "move this static import inside the IMPORTS section",
        );
    }
  }
  if (extname(file) !== ".astro") {
    const types = parsed.statements.filter(
      (s) => ts.isTypeAliasDeclaration(s) || ts.isInterfaceDeclaration(s),
    );
    if (types.length) {
      const firstType = types[0]!;
      const typeIndexes = types.map((type) => parsed.statements.indexOf(type));
      const importEnd = imports.at(-1)?.getEnd() ?? importSection?.end ?? -1;
      const contiguous =
        typeIndexes.at(-1)! - typeIndexes[0]! + 1 === typeIndexes.length;
      const sectionsInOrder = sectionCommentRanges(src);
      const domains = hasTypeDomainSections(
        src,
        sectionsInOrder,
        types,
        importEnd,
        parsed,
      );
      const legacyTypes = hasBannerBetween(
        src,
        sectionsInOrder,
        "TYPES",
        firstType.getStart(parsed),
        importEnd,
      );
      if (!contiguous || (!legacyTypes && !domains))
        report(
          firstType.getStart(parsed),
          "TYPES",
          "group top-level type declarations under populated TYPES or domain sections after imports",
        );
    }
  }
  if (extname(file) === ".astro") {
    const typeDecs = parsed.statements.filter(
      (s) => ts.isTypeAliasDeclaration(s) || ts.isInterfaceDeclaration(s),
    );
    const firstType = typeDecs[0];
    if (
      firstType &&
      !hasBannerBetween(
        src,
        sectionCommentRanges(src),
        "TYPES",
        firstType.getStart(parsed),
        imports.at(-1)?.getEnd() ?? importSection?.end ?? -1,
      )
    )
      report(
        firstType.getStart(parsed),
        "TYPES",
        "add a TYPES section after imports and before Astro prop types",
      );
    const firstCfg = firstAstroVal(parsed);
    if (
      firstCfg &&
      !hasBannerBetween(
        src,
        sectionCommentRanges(src),
        "CONFIG",
        firstCfg.getStart(parsed),
        typeDecs.at(-1)?.getEnd() ??
          imports.at(-1)?.getEnd() ??
          importSection?.end ??
          -1,
      )
    )
      report(
        firstCfg.getStart(parsed),
        "CONFIG",
        "add a CONFIG section after imports and types and before Astro values",
      );
    const cfgSection = sections.find((s) => s.label === "CONFIG" && s.banner);
    if (
      cfgSection &&
      firstType &&
      cfgSection.start < firstType.getStart(parsed)
    )
      report(
        cfgSection.start,
        "CONFIG",
        "move the CONFIG section after Astro prop types",
      );
  }
  if (firstRenderedComponent) {
    if (
      !hasBannerBetween(
        src,
        sectionCommentRanges(src),
        "COMPONENTS",
        firstRenderedComponent.getStart(parsed),
        imports.at(-1)?.getEnd() ?? importSection?.end ?? -1,
      )
    )
      report(
        firstRenderedComponent.getStart(parsed),
        "COMPONENTS",
        "add a COMPONENTS section after imports and before the first component",
      );
  }
  if (
    TESTS_TESTS_U_REGEX.test(file.replaceAll("\\", "/")) ||
    TEST_SPEC_CM_JT_SX_U_REGEX.test(file)
  ) {
    const firstTest = firstTestStatement(parsed);
    if (
      firstTest &&
      !hasBannerBetween(
        src,
        sectionCommentRanges(src),
        "TESTS",
        firstTest.getStart(parsed),
        imports.at(-1)?.getEnd() ?? importSection?.end ?? -1,
      )
    )
      report(
        firstTest.getStart(parsed),
        "TESTS",
        "add a TESTS section after imports and before the first test",
      );
  }
  const cliEntry = parsed.statements.find(
    (statement): statement is ts.ExpressionStatement =>
      ts.isExpressionStatement(statement) &&
      ts.isCallExpression(statement.expression) &&
      ts.isIdentifier(statement.expression.expression) &&
      statement.expression.expression.text === "runCapabilityCli",
  );
  if (cliEntry) {
    if (
      !hasBannerBetween(
        src,
        sectionCommentRanges(src),
        "CLI",
        cliEntry.getStart(parsed),
        imports.at(-1)?.getEnd() ?? importSection?.end ?? -1,
      )
    )
      report(
        cliEntry.getStart(parsed),
        "CLI",
        "add a CLI section after imports and before the CLI entrypoint",
      );
  }
  return findings;
}

/**
 * Inserts a section banner before the first matching component, CLI entrypoint, or test block.
 *
 * @param file Source filename used to select the parser mode.
 * @param src Source text to update.
 * @param label Required section heading.
 *
 * @return Source text with the required banner when a matching declaration exists.
 */
function ensureSectionBanner(
  file: string,
  src: string,
  label: "CLI" | "COMPONENTS" | "TESTS",
): string {
  if (
    label === "TESTS" &&
    !TESTS_TESTS_U_REGEX.test(file.replaceAll("\\", "/")) &&
    !TEST_SPEC_CM_JT_SX_U_REGEX.test(file)
  )
    return src;
  const parsed = ts.createSourceFile(
    file,
    src,
    ts.ScriptTarget.Latest,
    true,
    docScriptKind(file),
  );
  const tgt =
    label === "COMPONENTS"
      ? firstComponent(parsed)
      : label === "TESTS"
        ? firstTestStatement(parsed)
        : parsed.statements.find((statement) => {
            let found = false;
            const visit = (node: ts.Node): void => {
              if (found || !ts.isCallExpression(node)) {
                ts.forEachChild(node, visit);
                return;
              }
              let expr = node.expression;
              while (
                ts.isPropertyAccessExpression(expr) ||
                ts.isCallExpression(expr)
              )
                expr = expr.expression;
              found = ts.isIdentifier(expr) && expr.text === "runCapabilityCli";
              if (!found) ts.forEachChild(node, visit);
            };
            visit(statement);
            return found;
          });
  if (!tgt) return src;
  const sections = sectionCommentRanges(src);
  const imports = parsed.statements.filter(
    (s): s is ts.ImportDeclaration | ts.ImportEqualsDeclaration =>
      ts.isImportDeclaration(s) || ts.isImportEqualsDeclaration(s),
  );
  const tgtStart = tgt.getStart(parsed);
  if (
    hasBannerBetween(
      src,
      sections,
      label,
      tgtStart,
      imports.at(-1)?.getEnd() ?? -1,
    )
  )
    return src;
  const tgtGroup = sections.find((section) => {
    if (
      section.kind !== "group" ||
      section.start <= (imports.at(-1)?.getEnd() ?? -1) ||
      section.start >= tgtStart
    )
      return false;
    return new RegExp(`^//\\s+${label}\\s*$`, "u").test(
      src.slice(section.start, section.end),
    );
  });
  if (tgtGroup) {
    const newline = src.includes("\r\n") ? "\r\n" : "\n";
    return `${src.slice(0, src.lastIndexOf("\n", tgtGroup.start - 1) + 1)}/*//////////////////////////////////////////////////${newline}${label}${newline}//////////////////////////////////////////////////*/${newline}${src.slice(src.indexOf("\n", tgtGroup.end) < 0 ? tgtGroup.end : src.indexOf("\n", tgtGroup.end) + 1)}`;
  }
  const sectionStarts = new Set(sections.map((section) => section.start));
  const newline = src.includes("\r\n") ? "\r\n" : "\n";
  const anchor =
    [...(ts.getLeadingCommentRanges(src, tgt.getFullStart()) ?? [])]
      .reverse()
      .find((comment) => !sectionStarts.has(comment.pos))?.pos ?? tgtStart;
  return `${src.slice(0, src.lastIndexOf("\n", anchor - 1) + 1)}/*//////////////////////////////////////////////////${newline}${label}${newline}//////////////////////////////////////////////////*/${newline}${src.slice(src.lastIndexOf("\n", anchor - 1) + 1)}`;
}

/**
 * Adds TYPES and CONFIG banners around Astro frontmatter declarations in source order.
 *
 * @param file Astro filename used for source locations.
 * @param src Complete Astro document to update.
 *
 * @return Astro source with the required frontmatter section banners.
 */
function ensureAstroFrontmatterSections(file: string, src: string): string {
  const frontmatter = duplicateImportSrc(file, src);
  if (!frontmatter) return src;
  const parsed = ts.createSourceFile(
    file,
    frontmatter.text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const sections = sectionCommentRanges(frontmatter.text);
  const imports = parsed.statements.filter(
    (s): s is ts.ImportDeclaration | ts.ImportEqualsDeclaration =>
      ts.isImportDeclaration(s) || ts.isImportEqualsDeclaration(s),
  );
  const importSection = sections.find(
    (s) =>
      s.kind === "banner" &&
      CLASS_3_T_R_N_T_IMPORTS_T_R_N_3_U_REGEX.test(
        frontmatter.text.slice(s.start, s.end),
      ),
  );
  const types = parsed.statements.filter(
    (s) => ts.isTypeAliasDeclaration(s) || ts.isInterfaceDeclaration(s),
  );
  const firstType = types[0];
  const hasTypes =
    firstType &&
    hasBannerBetween(
      frontmatter.text,
      sections,
      "TYPES",
      firstType.getStart(parsed),
      imports.at(-1)?.getEnd() ?? importSection?.end ?? -1,
    );
  const firstVariable = firstAstroVal(parsed);
  const cfgSection = sections.find((s) => {
    if (s.kind !== "banner") return false;
    return /^\/\*\/{3,}[ \t]*\r?\n[ \t]*CONFIG[ \t]*\r?\n\/{3,}\*\/$/u.test(
      frontmatter.text.slice(s.start, s.end),
    );
  });
  const hasCfg =
    firstVariable &&
    hasBannerBetween(
      frontmatter.text,
      sections,
      "CONFIG",
      firstVariable.getStart(parsed),
      types.at(-1)?.getEnd() ??
        imports.at(-1)?.getEnd() ??
        importSection?.end ??
        -1,
    );
  if (
    (!imports.length || importSection) &&
    (!firstType || hasTypes) &&
    (!firstVariable || hasCfg)
  )
    return src;

  const newline = src.includes("\r\n") ? "\r\n" : "\n";
  const banner = (label: string): string =>
    `/*//////////////////////////////////////////////////${newline}${label}${newline}//////////////////////////////////////////////////*/${newline}`;
  const edits: { start: number; end: number; text: string }[] = [];
  if (imports.length && !importSection) {
    const lineStart =
      frontmatter.text.lastIndexOf("\n", imports[0]!.getStart(parsed) - 1) + 1;
    edits.push({
      start: frontmatter.offset + lineStart,
      end: frontmatter.offset + lineStart,
      text: banner("IMPORTS"),
    });
  }
  if (firstType && !hasTypes) {
    edits.push({
      start:
        frontmatter.offset +
        frontmatter.text.lastIndexOf(
          "\n",
          ((ts.getLeadingCommentRanges(
            frontmatter.text,
            firstType.getFullStart(),
          ) ?? [])[0]?.pos ?? firstType.getStart(parsed)) - 1,
        ) +
        1,
      end:
        frontmatter.offset +
        frontmatter.text.lastIndexOf(
          "\n",
          ((ts.getLeadingCommentRanges(
            frontmatter.text,
            firstType.getFullStart(),
          ) ?? [])[0]?.pos ?? firstType.getStart(parsed)) - 1,
        ) +
        1,
      text: banner("TYPES"),
    });
  }
  if (firstVariable && !hasCfg) {
    const sectionStarts = new Set(sections.map((section) => section.start));
    edits.push({
      start:
        frontmatter.offset +
        frontmatter.text.lastIndexOf(
          "\n",
          ([
            ...(ts.getLeadingCommentRanges(
              frontmatter.text,
              firstVariable.getFullStart(),
            ) ?? []),
          ]
            .reverse()
            .find((comment) => !sectionStarts.has(comment.pos))?.pos ??
            firstVariable.getStart(parsed)) - 1,
        ) +
        1,
      end:
        frontmatter.offset +
        frontmatter.text.lastIndexOf(
          "\n",
          ([
            ...(ts.getLeadingCommentRanges(
              frontmatter.text,
              firstVariable.getFullStart(),
            ) ?? []),
          ]
            .reverse()
            .find((comment) => !sectionStarts.has(comment.pos))?.pos ??
            firstVariable.getStart(parsed)) - 1,
        ) +
        1,
      text: banner("CONFIG"),
    });
  }
  if (
    firstType &&
    cfgSection &&
    cfgSection.start < firstType.getStart(parsed)
  ) {
    edits.push({
      start:
        frontmatter.offset +
        frontmatter.text.lastIndexOf("\n", cfgSection.start - 1) +
        1,
      end:
        src.indexOf("\n", frontmatter.offset + cfgSection.end) < 0
          ? frontmatter.offset + cfgSection.end
          : src.indexOf("\n", frontmatter.offset + cfgSection.end) + 1,
      text: "",
    });
    if (firstVariable) {
      const insertAt =
        frontmatter.offset +
        frontmatter.text.lastIndexOf(
          "\n",
          ((ts.getLeadingCommentRanges(
            frontmatter.text,
            firstVariable.getFullStart(),
          ) ?? [])[0]?.pos ?? firstVariable.getStart(parsed)) - 1,
        ) +
        1;
      edits.push({ start: insertAt, end: insertAt, text: banner("CONFIG") });
    }
  }
  let updated = src;
  for (const edit of edits.sort((a, b) => b.start - a.start))
    updated = `${updated.slice(0, edit.start)}${edit.text}${updated.slice(edit.end)}`;
  return updated;
}

// hygiene-ignore single-use -- Keep the multi-file type grouping transform named so its policy and source-preservation logic stay together.
/**
 * Collects top-level interfaces and aliases into one TYPES section after imports.
 *
 * @param file Source filename used to select the parser mode.
 * @param src Source text to update.
 *
 * @return Source text with top-level type declarations grouped together.
 */
function ensureTopLevelTypes(file: string, src: string): string {
  if (extname(file) === ".astro") return src;
  const parsed = ts.createSourceFile(
    file,
    src,
    ts.ScriptTarget.Latest,
    true,
    docScriptKind(file),
  );
  const types = parsed.statements.filter(
    (s) => ts.isTypeAliasDeclaration(s) || ts.isInterfaceDeclaration(s),
  );
  if (!types.length) return src;
  const imports = parsed.statements.filter(
    (s): s is ts.ImportDeclaration | ts.ImportEqualsDeclaration =>
      ts.isImportDeclaration(s) || ts.isImportEqualsDeclaration(s),
  );
  const sections = sectionCommentRanges(src);
  const importSection = sections.find((s) => {
    if (s.kind !== "banner") return false;
    return CLASS_3_T_R_N_T_IMPORTS_T_R_N_3_U_REGEX.test(
      src.slice(s.start, s.end),
    );
  });
  const firstType = types[0]!;
  const newline = src.includes("\r\n") ? "\r\n" : "\n";
  const importEnd = imports.at(-1)?.getEnd() ?? importSection?.end ?? -1;
  const contiguous =
    parsed.statements.indexOf(types.at(-1)!) -
      parsed.statements.indexOf(firstType) +
      1 ===
    types.length;
  if (
    contiguous &&
    (hasBannerBetween(
      src,
      sections,
      "TYPES",
      firstType.getStart(parsed),
      importEnd,
    ) ||
      hasTypeDomainSections(src, sections, types, importEnd, parsed))
  )
    return src;

  const sectionStarts = new Set(
    sections.filter((s) => s.kind === "banner").map((s) => s.start),
  );
  const chunks = types.map((type) => {
    const startOffset =
      (ts.getLeadingCommentRanges(src, type.getFullStart()) ?? []).find(
        (comment) => {
          if (sectionStarts.has(comment.pos)) return false;
          return !S_S_0_240_BSRC_U_REGEX.test(
            src.slice(comment.pos, comment.end),
          );
        },
      )?.pos ?? type.getStart(parsed);
    const endOffset = type.getEnd();
    const newlineAt = src.indexOf("\n", endOffset);
    return {
      start: src.lastIndexOf("\n", startOffset - 1) + 1,
      end: newlineAt < 0 ? endOffset : newlineAt + 1,
      text: src
        .slice(
          src.lastIndexOf("\n", startOffset - 1) + 1,
          newlineAt < 0 ? endOffset : newlineAt + 1,
        )
        .trimEnd(),
    };
  });
  const affectedLabels = new Set(
    types.flatMap((type) => {
      const section = [...sections]
        .filter(
          (item) =>
            item.kind === "banner" && item.start < type.getStart(parsed),
        )
        .at(-1);
      if (!section) return [];
      const label = CLASS_3_T_R_N_T_A_Z_A_Z0_9_T_R_N_3_U_REGEX.exec(
        src.slice(section.start, section.end),
      )?.[1];
      return label ? [label] : [];
    }),
  );
  affectedLabels.add("TYPES");
  const mergedRemovals = [
    ...chunks,
    ...sections
      .filter(
        (s) =>
          s.kind === "banner" &&
          /^\/\*\/{3,}[ \t]*\r?\n[ \t]*TYPES[ \t]*\r?\n\/{3,}\*\/$/u.test(
            src.slice(s.start, s.end),
          ),
      )
      .map((s) => {
        const newlineAt = src.indexOf("\n", s.end);
        return {
          start: src.lastIndexOf("\n", s.start - 1) + 1,
          end: newlineAt < 0 ? s.end : newlineAt + 1,
        };
      }),
  ]
    .map(({ start, end }) => ({ start, end }))
    .sort((a, b) => a.start - b.start)
    .reduce<{ start: number; end: number }[]>((result, curr) => {
      const prev = result.at(-1);
      if (prev && curr.start <= prev.end)
        prev.end = Math.max(prev.end, curr.end);
      else result.push({ ...curr });
      return result;
    }, []);
  let anchor = imports.at(-1)?.getEnd() ?? importSection?.end ?? 0;
  if (!imports.length) {
    const header = (ts.getLeadingCommentRanges(src, 0) ?? []).find((comment) =>
      S_S_0_240_BSRC_U_REGEX.test(src.slice(comment.pos, comment.end)),
    );
    if (header) {
      const lineEnd = src.indexOf("\n", header.end);
      anchor = lineEnd < 0 ? header.end : lineEnd + 1;
    }
  }
  for (const removal of mergedRemovals)
    if (removal.end <= anchor) anchor -= removal.end - removal.start;
  let updated = src;
  for (const removal of mergedRemovals.reverse())
    updated = `${updated.slice(0, removal.start)}${updated.slice(removal.end)}`;
  const normAnchor = Math.max(0, Math.min(anchor, updated.length));
  updated = `${updated.slice(0, normAnchor)}${newline}/*//////////////////////////////////////////////////${newline}TYPES${newline}//////////////////////////////////////////////////*/${newline}${newline}${chunks.map((chunk) => chunk.text).join(`${newline}${newline}`)}${newline}${updated.slice(normAnchor)}`;
  return removeEmptyBanners(
    file,
    normSectionCommentSpacing(updated),
    affectedLabels,
  );
}

/**
 * Removes banner sections left empty after their declarations were regrouped.
 *
 * @param file Source filename used to parse declarations.
 * @param src Source text to inspect.
 * @param labels Section labels whose empty banners may be removed.
 *
 * @return Source with empty standalone banners removed.
 */
function removeEmptyBanners(
  file: string,
  src: string,
  labels?: Set<string>,
): string {
  const parsed = ts.createSourceFile(
    file,
    src,
    ts.ScriptTarget.Latest,
    true,
    docScriptKind(file),
  );
  const sections = sectionCommentRanges(src).filter((section) => {
    const text = src.slice(section.start, section.end);
    return section.kind === "banner"
      ? /^\/\*\/{3,}[ \t]*\r?\n[ \t]*[A-Z][A-Z0-9 &/_-]*[ \t]*\r?\n\/{3,}\*\/$/u.test(
          text,
        )
      : /^\/\/\s+[A-Z][A-Z0-9 &/_-]*\s*$/u.test(text);
  });
  const edits = sections.flatMap((section, i) => {
    const text = src.slice(section.start, section.end);
    const label =
      section.kind === "banner"
        ? CLASS_3_T_R_N_T_A_Z_A_Z0_9_T_R_N_3_U_REGEX.exec(text)?.[1]
        : S_A_Z_A_Z0_9_S_U_REGEX.exec(text)?.[1];
    if (
      !label ||
      isFnPhaseSection(section.start, label, parsed) ||
      (labels && !labels.has(label))
    )
      return [];
    const next =
      label === "IMPORTS"
        ? (sections
            .slice(i + 1)
            .find((candidate) => candidate.kind === "banner")?.start ??
          src.length)
        : (sections[i + 1]?.start ?? src.length);
    if (
      (label === "IMPORTS"
        ? parsed.statements.filter(
            (
              statement,
            ): statement is ts.ImportDeclaration | ts.ImportEqualsDeclaration =>
              ts.isImportDeclaration(statement) ||
              ts.isImportEqualsDeclaration(statement),
          )
        : parsed.statements
      ).some(
        (statement) =>
          statement.getStart(parsed) >= section.end &&
          statement.getStart(parsed) < next,
      )
    )
      return [];
    const newlineAt = src.indexOf("\n", section.end);
    return [
      {
        start: src.lastIndexOf("\n", section.start - 1) + 1,
        end: newlineAt < 0 ? section.end : newlineAt + 1,
      },
    ];
  });
  let updated = src;
  for (const edit of edits.reverse())
    updated = `${updated.slice(0, edit.start)}${updated.slice(edit.end)}`;
  return updated;
}

/**
 * Removes duplicate and empty source sections and normalizes their spacing.
 *
 * @param file Source filename used to normalize frontmatter.
 * @param src Source text to normalize.
 *
 * @return Source with unique, populated section headings.
 */
function normSectionHeadings(file: string, src: string): string {
  const parsed = ts.createSourceFile(
    file,
    src,
    ts.ScriptTarget.Latest,
    true,
    docScriptKind(file),
  );
  const sections = sectionCommentRanges(src).flatMap((section) => {
    const text = src.slice(section.start, section.end);
    const match =
      section.kind === "banner"
        ? CLASS_3_T_R_N_T_A_Z_A_Z0_9_T_R_N_3_U_REGEX.exec(text)
        : S_A_Z_A_Z0_9_S_U_REGEX.exec(text);
    return match
      ? [
          {
            ...section,
            label: match[1]!.trim(),
            banner: section.kind === "banner",
          },
        ]
      : [];
  });
  const importSection = sections.find(
    (section) => section.label === "IMPORTS" && section.banner,
  );
  const firstOtherBanner = sections.find(
    (section) => section.banner && section.label !== "IMPORTS",
  );
  const seen = new Set<string>();
  const edits: { start: number; end: number }[] = [];
  for (const section of sections) {
    if (isFnPhaseSection(section.start, section.label, parsed)) continue;
    if (
      importSection &&
      !section.banner &&
      section.start > importSection.end &&
      section.start < (firstOtherBanner?.start ?? src.length)
    )
      continue;
    if (seen.has(section.label)) {
      const newlineAt = src.indexOf("\n", section.end);
      edits.push({
        start: src.lastIndexOf("\n", section.start - 1) + 1,
        end: newlineAt < 0 ? section.end : newlineAt + 1,
      });
    } else seen.add(section.label);
  }
  let updated = src;
  for (const edit of edits.reverse())
    updated = `${updated.slice(0, edit.start)}${updated.slice(edit.end)}`;
  return normSectionCommentSpacing(removeEmptyBanners(file, updated));
}

/**
 * Evaluates documentation requirements for one source file.
 *
 * @param cfg hygiene configuration used to render diagnostic paths.
 * @param file Absolute source path to inspect.
 * @param requirements Enabled documentation policies.
 * @param analysis Optional shared program and source cache for the current run.
 *
 * @return Documentation findings for the file.
 */
function docFindingsForFile(
  cfg: HygieneCfg,
  file: string,
  requirements: {
    types?: boolean;
    functions?: boolean;
    exportedFunctions?: boolean;
    noInlineFunctions?: boolean;
    importSection?: boolean;
    fileHeader?: boolean;
    multilineTsdoc?: boolean;
  },
  analysis?: HygieneAnalysis,
): DocFinding[] {
  if (!docSupported(file) && extname(file) !== ".astro") return [];
  const src = analysis?.texts.get(file) ?? readFileSync(file, "utf8");
  // Regex-dedup registries are generated API plumbing marked as non-editable;
  // their exported factories inherit documentation from the authored source use sites.
  if (
    /^\uFEFF?(?:\/\*\*(?:(?!\*\/)[\s\S])*\*\/\s*)?\/\/ Generated by @terra-symposium\/(?:hygiene|hygiene) regex-dedup\. Do not edit\.(?:\r?\n|$)/u.test(
      src,
    )
  )
    return [];
  if (extname(file) === ".astro") {
    const frontmatter = duplicateImportSrc(file, src);
    if (!frontmatter || !requirements.importSection) return [];
    return sectionFindings(
      cfg,
      file,
      frontmatter.text,
      ts.createSourceFile(
        file,
        frontmatter.text,
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TS,
      ),
      frontmatter.lineOffset,
    );
  }
  const parsed =
    analysis?.sources.get(file) ??
    ts.createSourceFile(
      file,
      src,
      ts.ScriptTarget.Latest,
      true,
      docScriptKind(file),
    );
  const findings = descFindingsForFile(cfg, file, src, parsed);
  if (requirements.importSection)
    findings.push(...sectionFindings(cfg, file, src, parsed));

  const visit = (node: ts.Node): void => {
    if (
      requirements.types &&
      (ts.isClassDeclaration(node) ||
        ts.isEnumDeclaration(node) ||
        ts.isInterfaceDeclaration(node) ||
        ts.isTypeAliasDeclaration(node)) &&
      !documented(node, src)
    )
      findings.push(
        docReport(
          file,
          parsed,
          node,
          docNodeName(node),
          "type",
          "add TSDoc for this type",
          cfg,
        ),
      );
    if (isNamedDocumentationFn(node)) {
      if (
        requirements.functions ||
        (requirements.exportedFunctions && exported(node))
      ) {
        if (!documented(node, src)) {
          findings.push(
            docReport(
              file,
              parsed,
              node,
              docNodeName(node),
              "function",
              "add TSDoc for this function",
              cfg,
            ),
          );
        } else {
          const block = docBlockFor(src, node);
          if (block) {
            const entries = tsdocTagEntries(tsdocLines(block));
            const docParams = new Set(
              entries
                .filter((e) => e.tag.toLowerCase() === "param")
                .map((e) => e.subject),
            );
            const declaredParams = new Set(
              node.parameters.flatMap((p, i) => fnParamNames(p, i)),
            );
            for (const [idx, param] of node.parameters.entries()) {
              for (const name of fnParamNames(param, idx))
                if (!docParams.has(name))
                  findings.push(
                    docReport(
                      file,
                      parsed,
                      node,
                      `@param ${name}`,
                      "param",
                      `document the ${name} parameter`,
                      cfg,
                    ),
                  );
            }
            for (const entry of entries.filter((i) => {
              if (
                i.tag.toLowerCase() !== "param" ||
                !i.subject ||
                declaredParams.has(i.subject)
              )
                return false;
              return !declaredParams.has(i.subject.split(".")[0]!);
            })) {
              findings.push(
                docCommentReport(
                  file,
                  parsed,
                  entry.offset,
                  `@param ${entry.subject}`,
                  "param",
                  `remove stale @param ${entry.subject}`,
                  cfg,
                ),
              );
            }
            if (
              returnsVal(node) &&
              !entries.some((e) =>
                ["return", "returns"].includes(e.tag.toLowerCase()),
              )
            )
              findings.push(
                docReport(
                  file,
                  parsed,
                  node,
                  "@return",
                  "return",
                  "document the value returned by this function",
                  cfg,
                ),
              );
          }
        }
      }
    }
    if (
      requirements.noInlineFunctions &&
      (ts.isArrowFunction(node) || ts.isFunctionExpression(node))
    )
      findings.push(
        docReport(
          file,
          parsed,
          node,
          docNodeName(node),
          "inline",
          "move this function to a named declaration",
          cfg,
        ),
      );
    ts.forEachChild(node, visit);
  };
  visit(parsed);
  return findings;
}

/**
 * Finds documentation-policy violations for the configured source scope.
 *
 * @param cfg hygiene configuration containing required documentation policies.
 * @param analysis Optional shared program and source cache for the current run.
 *
 * @return Documentation findings across the configured source scope.
 */
export function docFindings(
  cfg: HygieneCfg,
  analysis?: HygieneAnalysis,
): DocFinding[] {
  const requirements = { functions: true, ...cfg.documentation?.required };
  const sharedAnalysis = analysis;
  const docSignatures = new Set<string>();
  const missingTgts = new Map<string, string>();
  // hygiene-ignore single-use -- Analyze C files first to populate documented signatures and missing targets before other findings.
  const cFindings = srcFiles({ ...cfg, extensions: [".c", ".h"] })
    .filter((f) => docSrcIncluded(cfg, f))
    .flatMap((f) =>
      cDocFindings(cfg, f, readFileSync(f, "utf8"), docSignatures, missingTgts),
    );
  // hygiene-ignore single-use -- Complete the other source scan before selecting primary C declarations below.
  const otherFindings = (
    sharedAnalysis?.files
      ? sharedAnalysis.files.filter(
          (f) =>
            docSrcIncluded(cfg, f) &&
            (docSupported(f) ||
              (requirements.importSection && extname(f) === ".astro")),
        )
      : srcFiles(cfg).filter(
          (f) =>
            docSrcIncluded(cfg, f) &&
            (docSupported(f) ||
              (requirements.importSection && extname(f) === ".astro")),
        )
  ).flatMap((f) => docFindingsForFile(cfg, f, requirements, sharedAnalysis));
  const primaryMissing = new Map<string, string>();
  for (const [tgt, signature] of missingTgts)
    if (!primaryMissing.has(signature)) primaryMissing.set(signature, tgt);
  return [...cFindings, ...otherFindings].filter((f) => {
    if (
      f.kind !== "function" ||
      !f.reason.startsWith("missing documentation block")
    )
      return true;
    const tgt = `${f.file}|${f.line}|${f.name}`;
    const signature = missingTgts.get(tgt);
    return (
      !signature ||
      (!docSignatures.has(signature) && primaryMissing.get(signature) === tgt)
    );
  });
}

/**
 * Normalizes existing TSDoc openings without inventing or changing their prose.
 *
 * @param cfg hygiene configuration containing documentation requirements.
 * @param file Absolute source path to inspect.
 *
 * @return Whether an existing TSDoc block was reformatted.
 */
export function docSrcFile(cfg: HygieneCfg, file: string): boolean {
  if (extname(file) === ".astro") {
    const src = readFileSync(file, "utf8");
    if (!duplicateImportSrc(file, src)) return false;
    const sectioned = ensureAstroFrontmatterSections(file, src);
    const updatedFrontmatter = duplicateImportSrc(file, sectioned);
    if (!updatedFrontmatter) return false;
    const output = `${sectioned.slice(0, updatedFrontmatter.offset)}${normSectionHeadings(file, updatedFrontmatter.text)}${sectioned.slice(updatedFrontmatter.offset + updatedFrontmatter.text.length)}`;
    if (output === src) return false;
    writeFileSync(file, output);
    return true;
  }
  if (!SUPPORTED.has(extname(file))) return false;
  const src = readFileSync(file, "utf8");
  const parsed = ts.createSourceFile(
    file,
    src,
    ts.ScriptTarget.Latest,
    true,
    srcKind(file),
  );
  const newline = src.includes("\r\n") ? "\r\n" : "\n";
  const opening = "/" + "*".repeat(2);
  const edits: { start: number; end: number; text: string }[] = [];
  if (cfg.documentation?.required?.multilineTsdoc) {
    for (const block of tsdocBlocks(src, parsed)) {
      if (
        src
          .slice(src.lastIndexOf("\n", block.start - 1) + 1, block.start)
          .trim()
      )
        continue;
      if (
        R_N_U_REGEX.test(block.text) ||
        S_TYPE_SATISFIES_B_U_REGEX.test(block.text)
      )
        continue;
      const body = block.text.slice(3, -2);
      const lineEnd = body.indexOf("\n");
      let fmt: string;
      if (lineEnd < 0) {
        const description = body.trim();
        if (!description) continue;
        fmt = `${opening}${newline} * ${description}${newline} */`;
      } else {
        const description = body.slice(0, lineEnd).replace(/\r$/u, "").trim();
        if (!description) continue;
        const separator = body[lineEnd - 1] === "\r" ? "\r\n" : "\n";
        fmt = `${opening}${separator} * ${description}${separator}${body.slice(lineEnd + 1)}*/`;
      }
      if (fmt !== block.text)
        edits.push({ start: block.start, end: block.end, text: fmt });
    }
  }
  let updated = src;
  for (const edit of edits.reverse())
    updated = `${updated.slice(0, edit.start)}${edit.text}${updated.slice(edit.end)}`;
  if (extname(file) === ".astro")
    updated = ensureAstroFrontmatterSections(file, updated);
  else {
    const updatedParsed = ts.createSourceFile(
      file,
      updated,
      ts.ScriptTarget.Latest,
      true,
      srcKind(file),
    );
    const imports = updatedParsed.statements.filter(
      (
        statement,
      ): statement is ts.ImportDeclaration | ts.ImportEqualsDeclaration =>
        ts.isImportDeclaration(statement) ||
        ts.isImportEqualsDeclaration(statement),
    );
    if (
      imports.length &&
      !sectionCommentRanges(updated).some(
        ({ kind, start, end }) =>
          kind === "banner" &&
          CLASS_3_T_R_N_T_IMPORTS_T_R_N_3_U_REGEX.test(
            updated.slice(start, end),
          ),
      )
    ) {
      const lineStart =
        updated.lastIndexOf("\n", imports[0]!.getStart(updatedParsed) - 1) + 1;
      updated = `${updated.slice(0, lineStart)}/*//////////////////////////////////////////////////${newline}IMPORTS${newline}//////////////////////////////////////////////////*/${newline}${updated.slice(lineStart)}`;
    }
  }
  if (
    cfg.documentation?.required?.importSection ||
    cfg.documentation?.required?.types
  )
    updated = ensureTopLevelTypes(file, updated);
  updated = ensureSectionBanner(file, updated, "COMPONENTS");
  updated = ensureSectionBanner(file, updated, "CLI");
  updated = ensureSectionBanner(file, updated, "TESTS");
  updated = normSectionHeadings(file, updated);
  if (updated === src) return false;
  writeFileSync(file, updated);
  return true;
}
