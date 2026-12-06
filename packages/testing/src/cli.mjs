#!/usr/bin/env node
/**
 * packages/testing/src/cli.mjs
 * Runs repository test plans from the command line.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { resolve } from "node:path";
import { readTestPlan, runTestPlan } from "./index.mjs";

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

// hygiene-ignore single-use -- Keep the documented parseArgs declaration so its parameter and return contract remains attached.
// @terra-test-source testing.cli.parse-args
/**
 * Parses the workspace test-runner command-line options.
 *
 * @param args Arguments following the CLI executable name.
 *
 * @return The selected command, root, manifest, suites, and shared-suite mode.
 */
// @terra-test-source testing.cli.parse-args
function parseArgs(args) {
  const [cmd, ...rest] = args;
  if (!["run", "validate"].includes(cmd))
    throw new Error(
      "Usage: test-runner <run|validate> [--root <path>] [--manifest <path>] [--suites <name,name>] [--shared-only]",
    );
  const opts = {
    root: process.cwd(),
    manifest: undefined,
    suites: [],
    sharedOnly: false,
  };
  for (let index = 0; index < rest.length; index++) {
    const flag = rest[index];
    const val = rest[index + 1];
    if (flag === "--root" && val) {
      opts.root = resolve(val);
      index++;
    } else if (flag === "--manifest" && val) {
      opts.manifest = val;
      index++;
    } else if (flag === "--suites" && val) {
      opts.suites = val
        .split(",")
        .map(
          // @terra-test-source testing.cli.suite-filter-trim
                    // @terra-test-source testing.cli.suite-filter-trim
(n) => n.trim(),
        )
        .filter(Boolean);
      index++;
    } else if (flag === "--shared-only") {
      opts.sharedOnly = true;
    } else {
      throw new Error(`Unknown or incomplete argument: ${flag}`);
    }
  }
  if (cmd === "validate" && (opts.suites.length || opts.sharedOnly))
    throw new Error(
      "The validate command does not accept --suites or --shared-only.",
    );
  return { ...opts, command: cmd };
}
try {
  const options = parseArgs(process.argv.slice(2));
  if (options.command === "validate") {
    const plan = readTestPlan(options.root, options.manifest);
    console.log(
      `Valid test manifest: ${plan.suites.length} suite${plan.suites.length === 1 ? "" : "s"}.`,
    );
  } else if (runTestPlan(options).failed) process.exitCode = 1;
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
}
