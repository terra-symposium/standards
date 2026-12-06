/**
 * packages/hygiene/src/app/workspace-results.ts
 * Prepares package-local result folders for workspace JUnit capture.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { resolve } from "node:path";

/*//////////////////////////////////////////////////
FUNCTIONS
//////////////////////////////////////////////////*/

/**
 * Ensures every package test root has a directory for its JUnit reporter.
 *
 * @param root - Standards workspace root.
 *
 * @returns The paths created or confirmed for package-local JUnit output.
 */
// @terra-test-source hygiene.workspace.ensure-junit-dirs
// @terra-test-source hygiene.workspace.ensure-junit-dirs
export function ensureWorkspaceJunitDirs(root: string): string[] {
  const resultsDirs: string[] = [];
  for (const area of ["packages", "apps"]) {
    for (const entry of readdirSync(resolve(root, area), {
      withFileTypes: true,
    })) {
      if (!entry.isDirectory()) continue;
      const testsDir = resolve(root, area, entry.name, "tests");
      if (!existsSync(testsDir)) continue;
      const resultsDir = resolve(testsDir, "results");
      mkdirSync(resultsDir, { recursive: true });
      resultsDirs.push(resultsDir);
    }
  }
  return resultsDirs;
}
