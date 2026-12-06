/**
 * packages/reporting/scripts/workspace-results.mjs
 * Aggregates package JUnit outputs into the Standards canonical report pair.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import {
  readFile,
  readdir,
  rename,
  rm,
  rmdir,
  stat,
  mkdir,
} from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readWorkspaceState, writeSpreadsheet } from "@terra-symposium/reporting/spreadsheet";
import { writeSlideshow } from "@terra-symposium/reporting/slideshow";

/*//////////////////////////////////////////////////
CONSTANTS
//////////////////////////////////////////////////*/

const scriptRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);
const reportNames = new Set(["report.xlsx", "report.pptx"]);
const movedTestFiles = {
  "packages/hygiene/tests/checks/documentation.test.mjs":
    "packages/hygiene/tests/capabilities/documentation/diagnostics.test.mjs",
  "packages/hygiene/tests/checks/error-boundaries.test.mjs":
    "packages/hygiene/tests/capabilities/ui/boundaries.test.mjs",
  "packages/hygiene/tests/checks/files.test.mjs":
    "packages/hygiene/tests/capabilities/core/files.test.mjs",
  "packages/hygiene/tests/checks/imports.test.mjs":
    "packages/hygiene/tests/capabilities/imports/checks.test.mjs",
  "packages/hygiene/tests/checks/patterns.test.mjs":
    "packages/hygiene/tests/capabilities/patterns/checks.test.mjs",
  "packages/hygiene/tests/checks/security.test.mjs":
    "packages/hygiene/tests/capabilities/security/checks.test.mjs",
  "packages/hygiene/tests/checks/source-kind.test.mjs":
    "packages/hygiene/tests/capabilities/core/source-kind.test.mjs",
  "packages/hygiene/tests/checks/ui-recommendations.test.mjs":
    "packages/hygiene/tests/capabilities/ui/recommendations.test.mjs",
  "packages/hygiene/tests/transforms/collapse.test.mjs":
    "packages/hygiene/tests/capabilities/formatting/collapse.test.mjs",
  "packages/hygiene/tests/transforms/inline-if.test.mjs":
    "packages/hygiene/tests/capabilities/formatting/inline-if.test.mjs",
  "packages/hygiene/tests/transforms/naming.test.mjs":
    "packages/hygiene/tests/capabilities/naming/transform.test.mjs",
  "packages/hygiene/tests/transforms/object-forwarding.test.mjs":
    "packages/hygiene/tests/capabilities/refactoring/object-forwarding.test.mjs",
  "packages/hygiene/tests/transforms/single-use.test.mjs":
    "packages/hygiene/tests/capabilities/refactoring/single-use.test.mjs",
  "packages/hygiene/tests/reports/github-report.test.mjs":
    "packages/hygiene/tests/capabilities/reports/github.test.mjs",
  "packages/hygiene/tests/reports/history-report.test.mjs":
    "packages/hygiene/tests/capabilities/reports/history.test.mjs",
  "packages/hygiene/tests/reports/node-reporter.test.mjs":
    "packages/hygiene/tests/capabilities/reports/node.test.mjs",
  "packages/hygiene/tests/reports/playwright-reporter.test.mjs":
    "packages/hygiene/tests/capabilities/reports/playwright.test.mjs",
  "packages/hygiene/tests/source-automation.test.mjs":
    "packages/hygiene/tests/capabilities/ui/automation.test.mjs",
  "packages/hygiene/tests/dev-error-boundaries.test.mjs":
    "packages/hygiene/tests/runtime/dev.test.mjs",
};

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

/**
 * Decodes the XML entities used in JUnit attributes and failure details.
 *
 * @param {string} val - Encoded XML text.
 *
 * @return {string} Decoded plain text.
 */
// @terra-test-source reporting.workspace.decode-xml
// @terra-test-source reporting.workspace.decode-xml
const decodeXml = (val) =>
  val
    .replace(
      /&#x([\da-f]+);/giu,
      // @terra-test-source reporting.workspace.decode-hex-entity
            // @terra-test-source reporting.workspace.decode-hex-entity
(_, code) => String.fromCodePoint(Number.parseInt(code, 16)),
    )
    .replace(
      /&#(\d+);/gu,
      // @terra-test-source reporting.workspace.decode-decimal-entity
            // @terra-test-source reporting.workspace.decode-decimal-entity
(_, code) => String.fromCodePoint(Number.parseInt(code, 10)),
    )
    .replace(/&quot;/gu, '"')
    .replace(/&apos;/gu, "'")
    .replace(/&lt;/gu, "<")
    .replace(/&gt;/gu, ">")
    .replace(/&amp;/gu, "&");

/**
 * Reads named XML attributes from a tag fragment.
 *
 * @param {string} src - XML attributes without the enclosing tag.
 *
 * @return {Record<string, string>} Decoded attribute map.
 */
// @terra-test-source reporting.workspace.xml-attrs
// @terra-test-source reporting.workspace.xml-attrs
const xmlAttrs = (src) =>
  Object.fromEntries(
    [...src.matchAll(/([\w:-]+)="([^"]*)"/gu)].map(
      // @terra-test-source reporting.workspace.xml-attrs.entry
            // @terra-test-source reporting.workspace.xml-attrs.entry
([, key, val]) => [key, decodeXml(val)],
    ),
  );

/**
 * Builds the stable reporting identity for one package test case.
 *
 * @param {Record<string, any>} result - Normalized test result.
 *
 * @return {string} Stable identity key.
 */
// @terra-test-source reporting.workspace.result-identity
// @terra-test-source reporting.workspace.result-identity
const resultIdentity = (result) =>
  [
    result.domain,
    result.file,
    result.project,
    result.groups,
    result.title,
    result.viewport,
  ].join("\u0000");

/**
 * Maps a source test file to its package-relative product domain.
 *
 * @param {string} file - Repository-relative test source path.
 * @param {string} packageRoot - Package root such as `packages/hygiene`.
 *
 * @return {string} Domain path including the package and nested test folder.
 */
// @terra-test-source reporting.workspace.domain-for-test
// @terra-test-source reporting.workspace.domain-for-test
const domainForTest = (file, packageRoot) => {
  const relativeTest = path.posix.relative(
    `${packageRoot}/tests`,
    file.replaceAll("\\", "/"),
  );
  const folders = path.posix.dirname(relativeTest);
  return folders === "." ? packageRoot : `${packageRoot}/${folders}`;
};

/**
 * Recursively finds package-local JUnit reports without entering generated or dependency trees.
 *
 * @param {string} root - Repository root.
 * @param {string} area - Workspace child such as `packages` or `apps`.
 *
 * @return {Promise<string[]>} JUnit report paths relative to the repository.
 */
// @terra-test-source reporting.workspace.find-junit-files
// @terra-test-source reporting.workspace.find-junit-files
async function findJUnitFiles(root, area) {
  const base = path.join(root, area);
  const reports = [];
  // @terra-test-source reporting.workspace.find-junit-files.visit
    // @terra-test-source reporting.workspace.find-junit-files.visit
async function visit(dir) {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch (error) {
      if (error.code === "ENOENT") return;
      throw error;
    }
    for (const entry of entries) {
      if (
        entry.name === "node_modules" ||
        entry.name === "dist" ||
        entry.name === ".git"
      )
        continue;
      const absolute = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "results" && path.basename(dir) === "tests") {
          const report = path.join(absolute, "junit.xml");
          try {
            if ((await stat(report)).isFile())
              reports.push(
                path.relative(root, report).replaceAll(path.sep, "/"),
              );
          } catch (error) {
            if (error.code !== "ENOENT") throw error;
          }
        } else await visit(absolute);
      }
    }
  }
  await visit(base);
  return reports.sort();
}

/**
 * Removes empty package-local result directories after their transient JUnit files are consumed.
 *
 * @param {string} root - Repository root.
 *
 * @return {Promise<void>} Resolves after empty package result directories are pruned.
 */
// @terra-test-source reporting.workspace.prune-empty-dirs
// @terra-test-source reporting.workspace.prune-empty-dirs
async function pruneEmptyWorkspaceResultDirs(root) {
  for (const area of ["packages", "apps"]) {
    const resultDirs = [];
    // @terra-test-source reporting.workspace.prune-empty-dirs.visit
        // @terra-test-source reporting.workspace.prune-empty-dirs.visit
async function visit(dir) {
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch (error) {
        if (error.code === "ENOENT") return;
        throw error;
      }
      for (const entry of entries) {
        if (
          entry.name === "node_modules" ||
          entry.name === "dist" ||
          entry.name === ".git"
        )
          continue;
        const absolute = path.join(dir, entry.name);
        if (!entry.isDirectory()) continue;
        if (entry.name === "results" && path.basename(dir) === "tests")
          resultDirs.push(absolute);
        else await visit(absolute);
      }
    }
    await visit(path.join(root, area));
    for (const dir of resultDirs.sort(
      // @terra-test-source reporting.workspace.prune-empty-dirs.order
            // @terra-test-source reporting.workspace.prune-empty-dirs.order
(a, b) => b.length - a.length,
    )) {
      try {
        await rmdir(dir);
      } catch (error) {
        if (error.code !== "ENOTEMPTY" && error.code !== "ENOENT") throw error;
      }
    }
  }
}

/**
 * Finds package metadata for the directory that owns a tests/results report.
 *
 * @param {string} root - Repository root.
 * @param {string} report - Repository-relative JUnit path.
 *
 * @return {Promise<{root: string, name: string}>} Package directory and display name.
 */
// @terra-test-source reporting.workspace.package-for-report
// @terra-test-source reporting.workspace.package-for-report
async function packageForReport(root, report) {
  const packageRoot = report.split("/").slice(0, 2).join("/");
  try {
    const pkg = JSON.parse(
      await readFile(path.join(root, packageRoot, "package.json"), "utf8"),
    );
    return { root: packageRoot, name: pkg.name || packageRoot };
  } catch {
    return { root: packageRoot, name: packageRoot };
  }
}

/*//////////////////////////////////////////////////
PUBLIC API
//////////////////////////////////////////////////*/

/**
 * Converts one Node test-runner JUnit document into normalized non-visual results.
 *
 * @param {string} xml - JUnit XML text.
 * @param {string} report - Repository-relative report path.
 * @param {string} packageName - Owning package display name.
 * @param {string} [root] - Repository root used to resolve JUnit file paths.
 *
 * @return {Promise<Record<string, any>[]>} Normalized testcase records.
 */
// @terra-test-source reporting.workspace.parse-junit
// @terra-test-source reporting.workspace.parse-junit
export async function parseJUnit(xml, report, packageName, root = scriptRoot) {
  const packageRoot = report.split("/").slice(0, 2).join("/");
  const cases = [];
  for (const [, attrsSrc, body = ""] of xml.matchAll(
    /<testcase\b([^>]*?)(?:\/\s*>|>([\s\S]*?)<\/testcase>)/gu,
  )) {
    const attrs = xmlAttrs(attrsSrc);
    const absoluteFile = attrs.file ? path.resolve(attrs.file) : "";
    const file =
      absoluteFile && absoluteFile.startsWith(`${root}${path.sep}`)
        ? path.relative(root, absoluteFile).replaceAll(path.sep, "/")
        : report.replace(
            /\/tests\/results\/junit\.xml$/u,
            "/tests/unknown.test",
          );
    const testcaseName = body.match(
      /<(failure|error|skipped)\b([^>]*?)(?:\/\s*>|>([\s\S]*?)<\/\1>)/u,
    );
    const tag = testcaseName?.[1];
    const detailAttrs = testcaseName ? xmlAttrs(testcaseName[2]) : {};
    const rawErr = testcaseName?.[3] || detailAttrs.message || "";
    const domain = domainForTest(file, packageRoot);
    cases.push({
      browserErrors: "",
      domain,
      duration: Number(attrs.time || 0) * 1000,
      error: rawErr ? decodeXml(rawErr).trim() : "",
      file,
      groups: domain,
      project: packageName,
      retry: 0,
      screenshot: "",
      status:
        tag === "skipped"
          ? "skipped"
          : tag === "failure" || tag === "error"
            ? "failed"
            : "passed",
      terminalErrors: "",
      title: decodeXml(attrs.name || "unnamed testcase"),
      visual: "No visual surface",
      viewport: "unit",
      viewportSize: "N/A",
    });
  }
  return cases;
}

/**
 * Replaces matching identities while retaining cases outside this run's selection.
 *
 * @param {Record<string, any>[]} prev - Persisted normalized records.
 * @param {Record<string, any>[]} incoming - Newly collected normalized records.
 *
 * @return {Record<string, any>[]} Merged stable records.
 */
// @terra-test-source reporting.workspace.merge-results
// @terra-test-source reporting.workspace.merge-results
export function mergeResults(prev, incoming) {
  const updates = new Map(
    incoming.map(
      // @terra-test-source reporting.workspace.merge-results.index
            // @terra-test-source reporting.workspace.merge-results.index
(result) => [resultIdentity(result), result],
    ),
  );
  const completedFiles = new Set();
  for (const result of incoming) completedFiles.add(result.file);
  return [
    ...prev.filter(
      // @terra-test-source reporting.workspace.merge-results.retain
            // @terra-test-source reporting.workspace.merge-results.retain
(result) => {
        if (updates.has(resultIdentity(result))) return false;
        const movedTo = movedTestFiles[result.file];
        if (movedTo && completedFiles.has(movedTo)) return false;
        const packageRoot = result.file.split("/").slice(0, 2).join("/");
        const suiteFile = path.posix.relative(packageRoot, result.file);
        const staleSuiteFailure =
          result.status === "failed" &&
          result.title === suiteFile &&
          completedFiles.has(result.file);
        return !staleSuiteFailure;
      },
    ),
    ...updates.values(),
  ].sort(
    // @terra-test-source reporting.workspace.merge-results.order
        // @terra-test-source reporting.workspace.merge-results.order
(a, b) => resultIdentity(a).localeCompare(resultIdentity(b)),
  );
}

/**
 * Removes stale nested JUnit files so a failed or partial test run cannot reuse old cases.
 *
 * @param {string} root - Repository root.
 *
 * @return {Promise<void>} Resolves after every package-local JUnit file is removed.
 */
// @terra-test-source reporting.workspace.prepare-results
// @terra-test-source reporting.workspace.prepare-results
export async function prepareWorkspaceResults(root = scriptRoot) {
  for (const area of ["packages", "apps"]) {
    for (const report of await findJUnitFiles(root, area))
      await rm(path.join(root, report), { force: true });
  }
  await pruneEmptyWorkspaceResultDirs(root);
}

/**
 * Aggregates fresh package JUnit, updates keyed state, and writes only the canonical artifact set.
 *
 * @param {string} root - Repository root.
 * @param {string[]} runDiagnostics - Optional manifest or suite-level diagnostics.
 *
 * @return {Promise<{results: Record<string, any>[], reports: string[]}>} Current report state and consumed reports.
 */
// @terra-test-source reporting.workspace.aggregate-results
// @terra-test-source reporting.workspace.aggregate-results
export async function aggregateWorkspaceResults(
  root = scriptRoot,
  runDiagnostics = [],
) {
  const outputDir = path.join(root, "tests/results");
  await mkdir(outputDir, { recursive: true });
  const reports = (
    await Promise.all(
      ["packages", "apps"].map(
        // @terra-test-source reporting.workspace.aggregate-results.areas
                // @terra-test-source reporting.workspace.aggregate-results.areas
(area) => findJUnitFiles(root, area),
      ),
    )
  )
    .flat()
    .sort();
  const incoming = [];
  const missingPackages = [];
  for (const report of reports) {
    const pkg = await packageForReport(root, report);
    incoming.push(
      ...(await parseJUnit(
        await readFile(path.join(root, report), "utf8"),
        report,
        pkg.name,
        root,
      )),
    );
  }
  if (!reports.length)
    missingPackages.push("No package JUnit reports were produced.");
  let prev = [];
  try {
    const state = await readWorkspaceState(path.join(outputDir, "report.xlsx"));
    prev = state?.results || [];
  } catch (err) {
    if (err.code !== "ENOENT") throw err;
  }
  const results = mergeResults(prev, incoming);
  const fullDiagnostics = [...runDiagnostics, ...missingPackages];
  const files = [
    ...new Set(
      results.map(
        // @terra-test-source reporting.workspace.aggregate-results.files
                // @terra-test-source reporting.workspace.aggregate-results.files
(result) => result.file,
      ),
    ),
  ].sort();
  const projects = [
    ...new Set(
      results.map(
        // @terra-test-source reporting.workspace.aggregate-results.project-names
                // @terra-test-source reporting.workspace.aggregate-results.project-names
(result) => result.project,
      ),
    ),
  ]
    .sort()
    .map(
      // @terra-test-source reporting.workspace.aggregate-results.projects
            // @terra-test-source reporting.workspace.aggregate-results.projects
(name) => ({
        name,
        configuredFiles: files.filter(
          // @terra-test-source reporting.workspace.aggregate-results.project-files
                    // @terra-test-source reporting.workspace.aggregate-results.project-files
(file) =>
            results.some(
              // @terra-test-source reporting.workspace.aggregate-results.project-matches
                            // @terra-test-source reporting.workspace.aggregate-results.project-matches
(result) => result.project === name && result.file === file,
            ),
        ),
      }),
    );
  const nonce = `${process.pid}-${Date.now()}`;
  const workbookTemp = path.join(outputDir, `.report-${nonce}.xlsx`);
  const slideshowTemp = path.join(outputDir, `.report-${nonce}.pptx`);
  try {
    await writeSpreadsheet(workbookTemp, {
      results,
      runDiagnostics: fullDiagnostics,
      featureFiles: files,
      projects,
      workspaceState: { version: 1, results, runDiagnostics: fullDiagnostics },
    });
    await writeSlideshow(slideshowTemp, [], {
      author: "Terra Symposium Standards",
      company: "Terra Symposium Standards",
      emptyMessage:
        "This run records logic and contract test results. See report.xlsx for package and test-domain outcomes. No screenshot-backed browser tests ran.",
      subject:
        "JUnit results are logic and contract evidence. No screenshot-backed browser cases were included.",
      title: "Standards test results",
    });
    await rename(workbookTemp, path.join(outputDir, "report.xlsx"));
    await rename(slideshowTemp, path.join(outputDir, "report.pptx"));
    for (const area of ["packages", "apps"]) {
      for (const report of await findJUnitFiles(root, area))
        await rm(path.join(root, report), { force: true });
    }
    await pruneEmptyWorkspaceResultDirs(root);
    for (const entry of await readdir(outputDir))
      if (!reportNames.has(entry) && entry !== "images")
        await rm(path.join(outputDir, entry), { recursive: true, force: true });
  } finally {
    await Promise.all(
      [workbookTemp, slideshowTemp].map(
        // @terra-test-source reporting.workspace.aggregate-results.clean-temp
                // @terra-test-source reporting.workspace.aggregate-results.clean-temp
(file) => rm(file, { force: true }),
      ),
    );
  }
  return { results, reports };
}

/**
 * Converts a workspace runner exit argument into a report diagnostic.
 *
 * @param {string[]} args - Command-line arguments supplied to the reporter.
 * @return {string[]} One diagnostic when the runner failed, otherwise none.
 */
// @terra-test-source reporting.workspace.runner-diagnostic
// @terra-test-source reporting.workspace.runner-diagnostic
export function runnerDiagnostic(args) {
  for (const argument of args) {
    if (argument.startsWith("--runner-exit=")) {
      const code = argument.split("=")[1];
      return [`Workspace test runner exited with code ${code}.`];
    }
  }
  return [];
}

/*//////////////////////////////////////////////////
CLI
//////////////////////////////////////////////////*/

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const args = process.argv.slice(2);
  if (args[0] === "--prepare") {
    await prepareWorkspaceResults();
  } else {
    const diagnostics = runnerDiagnostic(args);
    const report = await aggregateWorkspaceResults(scriptRoot, diagnostics);
    console.log(
      `[REPORT] ${report.results.length} keyed test cases from ${report.reports.length} package JUnit files`,
    );
  }
}
