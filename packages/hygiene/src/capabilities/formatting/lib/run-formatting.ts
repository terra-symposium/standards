/**
 * packages/hygiene/src/capabilities/formatting/lib/run-formatting.ts
 * Runs the configured formatter against selected repository files.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { collapseInlineIfs } from "./inline-if.js";
import { collapseTypesAndObjects } from "./collapse.js";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { protectLongImports } from "@terra-symposium/hygiene/documentation";
import { normSectionCommentSpacing } from "../../../lib/comment-spacing.js";
import ts from "typescript";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { hasGenSrcHeader, srcFiles } from "@terra-symposium/hygiene/core";

// TYPES
import type { CapabilityOpts, QualityCfg } from "@terra-symposium/hygiene/core";
const TEST_SPEC_CM_JT_SX_U_REGEX = /\.(?:test|spec)\.(?:[cm]?[jt]sx?)$/u;

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

/**
 * Applies Terra's safe source layout transforms, then runs the repository's Prettier.
 *
 * @param cfg Repository paths, import policy, formatting configuration, and autofix settings.
 * @param opts Whether source transforms and Prettier should write changes or only report differences.
 *
 * @return Prettier's exit status, or zero when the configured source scope is empty.
 */
export function runFmt(
  cfg: QualityCfg,
  opts: Pick<CapabilityOpts, "fix">,
): number {
  const files = srcFiles(cfg).filter(
    (f) => !hasGenSrcHeader(readFileSync(f, "utf8")),
  );
  if (!files.length) return 0;
  const fix = opts.fix && cfg.autofix?.format !== false;
  const cfgRoot = cfg.configRoot ?? resolve(cfg.root, "config");
  const prettierCfg = [
    ".prettierrc",
    ".prettierrc.json",
    ".prettierrc.yml",
    ".prettierrc.yaml",
    ".prettierrc.mjs",
    ".prettierrc.cjs",
    "prettier.config.js",
    "prettier.config.mjs",
    "prettier.config.cjs",
  ]
    .flatMap((n) => [resolve(cfgRoot, n), resolve(cfg.root, n)])
    .find(existsSync);
  const prettierIgnore = [
    resolve(cfgRoot, ".prettierignore"),
    resolve(cfg.root, ".prettierignore"),
  ].find(existsSync);
  const tool = cfg.tools?.prettier;
  const executable =
    tool && (tool.includes("/") || tool.includes("\\"))
      ? tool
      : resolve(cfg.root, "node_modules/.bin", tool ?? "prettier");
  const cmd = existsSync(executable) ? executable : (tool ?? "prettier");
  let failed = 0;
  if (fix) {
    const available = spawnSync(cmd, ["--version"], {
      cwd: cfg.root,
      encoding: "utf8",
      stdio: "pipe",
    });
    if (available.error || available.status !== 0) {
      console.error(
        `Prettier unavailable: ${available.error?.message ?? available.stderr?.trim() ?? `exited with status ${available.status ?? "unknown"}`}`,
      );
      return available.status || 1;
    }
  }
  const origs = fix
    ? new Map(files.map((f) => [f, readFileSync(f, "utf8")]))
    : undefined;
  if (fix) {
    for (const file of files) {
      const src = readFileSync(file, "utf8");
      const spaced = normSectionCommentSpacing(src);
      if (spaced !== src) writeFileSync(file, spaced);
      if (TEST_SPEC_CM_JT_SX_U_REGEX.test(file)) {
        const testsSpaced = spaceAdjacentTests(file, spaced);
        if (testsSpaced !== spaced) writeFileSync(file, testsSpaced);
      }
      if (/\.(?:c|m)?(?:js|jsx|ts|tsx)$/u.test(file)) {
        collapseInlineIfs(file);
        collapseTypesAndObjects(file);
      }
      if (cfg.oneLineImports) protectLongImports(file, cfg.prettierPrintWidth);
    }
  } else {
    for (const file of files) {
      const source = readFileSync(file, "utf8");
      if (
        TEST_SPEC_CM_JT_SX_U_REGEX.test(file) &&
        spaceAdjacentTests(file, source) !== source
      ) {
        console.error(`${file}: add a blank line between test cases`);
        failed = 1;
      }
      if (normSectionCommentSpacing(source) === source) continue;
      console.error(`${file}: add blank lines around section comments`);
      failed = 1;
    }
  }
  const args = [fix ? "--write" : "--check", "--ignore-unknown"];
  if (prettierCfg) args.push("--config", prettierCfg);
  if (prettierIgnore) args.push("--ignore-path", prettierIgnore);
  const batches: string[][] = [];
  let batch: string[] = [];
  let bytes = 0;
  for (const file of files) {
    const size = Buffer.byteLength(file) + 1;
    if (batch.length && bytes + size > 24 * 1024) {
      batches.push(batch);
      batch = [];
      bytes = 0;
    }
    batch.push(file);
    bytes += size;
  }
  if (batch.length) batches.push(batch);
  const checkArgs = [
    "--check",
    "--ignore-unknown",
    ...(prettierCfg ? ["--config", prettierCfg] : []),
    ...(prettierIgnore ? ["--ignore-path", prettierIgnore] : []),
  ];
  for (const targets of batches) {
    const result = spawnSync(cmd, [...args, ...targets], {
      cwd: cfg.root,
      stdio: "inherit",
      maxBuffer: 64 * 1024 * 1024,
    });
    if (result.error) {
      console.error(`Prettier failed: ${result.error.message}`);
      failed ||= 1;
    } else if (result.status !== 0) failed ||= result.status ?? 1;
  }
  if (fix && !failed) {
    for (const targets of batches) {
      const check = spawnSync(cmd, [...checkArgs, ...targets], {
        cwd: cfg.root,
        stdio: "ignore",
        maxBuffer: 64 * 1024 * 1024,
      });
      if (!check.error && check.status === 0) continue;
      // Some Prettier plugins need a second write after structural transforms before output is stable.
      const retry = spawnSync(cmd, [...args, ...targets], {
        cwd: cfg.root,
        stdio: "inherit",
        maxBuffer: 64 * 1024 * 1024,
      });
      if (retry.error) {
        console.error(`Prettier failed: ${retry.error.message}`);
        failed ||= 1;
      } else if (retry.status !== 0) failed ||= retry.status ?? 1;
      if (failed) continue;
      const verified = spawnSync(cmd, [...checkArgs, ...targets], {
        cwd: cfg.root,
        stdio: "inherit",
        maxBuffer: 64 * 1024 * 1024,
      });
      if (verified.error) {
        console.error(
          `Prettier verification failed: ${verified.error.message}`,
        );
        failed ||= 1;
      } else if (verified.status !== 0) failed ||= verified.status ?? 1;
    }
  }
  if (failed && origs) {
    for (const [file, orig] of origs) {
      if (readFileSync(file, "utf8") !== orig) writeFileSync(file, orig);
    }
    console.error(
      "Prettier failed; restored source files because formatting did not complete.",
    );
  }
  return failed;
}

/**
 * Adds one empty line between adjacent test/it expression statements.
 *
 * @param file Test source path used to select the parser mode.
 * @param src Test source text to normalize.
 *
 * @return Source text with adjacent test cases separated by a blank line.
 */
function spaceAdjacentTests(file: string, src: string): string {
  const scriptKind = file.endsWith(".tsx")
    ? ts.ScriptKind.TSX
    : file.endsWith(".jsx")
      ? ts.ScriptKind.JSX
      : file.endsWith(".ts")
        ? ts.ScriptKind.TS
        : ts.ScriptKind.JS;
  const parsed = ts.createSourceFile(
    file,
    src,
    ts.ScriptTarget.Latest,
    true,
    scriptKind,
  );
  const edits: { start: number; end: number; text: string }[] = [];
  const isTest = (statement: ts.Statement): boolean => {
    if (
      !ts.isExpressionStatement(statement) ||
      !ts.isCallExpression(statement.expression)
    )
      return false;
    const callee = statement.expression.expression;
    return (
      (ts.isIdentifier(callee) && ["test", "it"].includes(callee.text)) ||
      (ts.isPropertyAccessExpression(callee) &&
        ["test", "it"].includes(callee.name.text))
    );
  };
  const visit = (node: ts.Node): void => {
    if (ts.isSourceFile(node) || ts.isBlock(node) || ts.isModuleBlock(node)) {
      const statements = node.statements;
      for (let i = 1; i < statements.length; i++) {
        const prev = statements[i - 1]!;
        const curr = statements[i]!;
        if (!isTest(prev) || !isTest(curr)) continue;
        const gap = src.slice(prev.getEnd(), curr.getStart(parsed));
        if (!/^\s*$/u.test(gap) || /\r?\n[ \t]*\r?\n/u.test(gap)) continue;
        const indent =
          /^[ \t]*/u.exec(gap.split(/\r?\n/u).at(-1) ?? "")?.[0] ?? "";
        const newline = src.includes("\r\n") ? "\r\n" : "\n";
        edits.push({
          start: prev.getEnd(),
          end: curr.getStart(parsed),
          text: `${newline}${newline}${indent}`,
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(parsed);
  let updated = src;
  for (const edit of edits.reverse())
    updated = `${updated.slice(0, edit.start)}${edit.text}${updated.slice(edit.end)}`;
  return updated;
}
