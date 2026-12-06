/**
 * packages/reporting/src/lib/load-testing.ts
 * Load timing configuration and grading helpers.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";

// DATA
import { LOAD_GRADES } from "./core.js";

// TYPES
import type {
  LoadBudget,
  LoadBudgetOverride,
  LoadGrade,
  LoadMeasurement,
  LoadMeasurementInput,
  LoadTestingCfg,
} from "./core.js";

/*//////////////////////////////////////////////////
CONFIG
//////////////////////////////////////////////////*/

/**
 * Default warning and failure thresholds used when a repo does not override them.
 */
export const DEFAULT_LOAD_BUDGET: LoadBudget = { warnMs: 2000, failMs: 5000 };

/*//////////////////////////////////////////////////
TYPES
//////////////////////////////////////////////////*/

/**
 * Fully normalized load testing settings.
 */
export type NormLoadTestingCfg = {
  enabled: boolean;
  defaultBudget: LoadBudget;
  testBudgets: Readonly<Record<string, LoadBudgetOverride>>;
  operationBudgets: Readonly<Record<string, LoadBudgetOverride>>;
  root?: string;
};
/**
 * Optional inputs that have higher precedence than hygiene.json values.
 */
export type LoadTestingOverrides = LoadTestingCfg;

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

// BUDGET VALIDATION
/**
 * Checks whether a parsed configuration value is a non-array record.
 *
 * @param val Candidate value read from repository or test configuration.
 *
 * @return `true` when the value is a non-array object.
 */
// @terra-test-source reporting.load-testing.is-record
const isRec = (val: unknown): val is Record<string, unknown> =>
  !!val && typeof val === "object" && !Array.isArray(val);
/**
 * Validates one partial budget and returns a fresh object.
 *
 * @param val Budget from hygiene.json or test code.
 * @param label Location used in configuration errors.
 *
 * @return A validated partial budget.
 */
// @terra-test-source reporting.load-testing.budget-override
const budgetOverride = (val: unknown, label: string): LoadBudgetOverride => {
  if (!isRec(val))
    throw new Error(
      `${label} must be an object with optional warnMs and failMs numbers.`,
    );
  const output: LoadBudgetOverride = {};
  for (const key of ["warnMs", "failMs"] as const) {
    if (val[key] === undefined) continue;
    if (
      typeof val[key] !== "number" ||
      !Number.isFinite(val[key]) ||
      val[key] < 0
    )
      throw new Error(`${label}.${key} must be a finite non-negative number.`);
    output[key] = val[key];
  }
  return output;
};
/**
 * Validates and copies a partial budget supplied by a test helper.
 *
 * @param val Partial threshold override supplied by the test helper.
 *
 * @return A validated partial budget.
 */
// @terra-test-source reporting.load-testing.valid-budget-override
export const validLoadBudgetOverride = (
  val: LoadBudgetOverride,
): LoadBudgetOverride => {
  const result = budgetOverride(val, "load budget override");
  if (
    result.warnMs !== undefined &&
    result.failMs !== undefined &&
    result.failMs <= result.warnMs
  )
    throw new Error("load budget override.failMs must be greater than warnMs.");
  return result;
};
/**
 * Validates a named budget map.
 *
 * @param val Named budget map from configuration.
 * @param label Location used in configuration errors.
 *
 * @return A validated map keyed by test identity or measurement name.
 */
// @terra-test-source reporting.load-testing.budget-map
const budgetMap = (
  val: unknown,
  label: string,
): Record<string, LoadBudgetOverride> => {
  if (val === undefined) return {};
  if (!isRec(val))
    throw new Error(
      `${label} must be an object keyed by test identity or measurement name.`,
    );
  return Object.fromEntries(
    Object.entries(val).map(
      // @terra-test-source reporting.load-testing.budget-map.entry
      ([k, b]) => [k, budgetOverride(b, `${label}.${k}`)],
    ),
  );
};
/**
 * Checks that a complete budget has an ordered warning/failure boundary.
 *
 * @param val Complete warning and failure thresholds to validate.
 * @param label Location used in configuration errors.
 *
 * @return The validated budget.
 */
// @terra-test-source reporting.load-testing.complete-budget
const completeBudget = (val: LoadBudget, label: string): LoadBudget => {
  if (val.failMs <= val.warnMs)
    throw new Error(`${label}.failMs must be greater than warnMs.`);
  return val;
};

// CONFIGURATION NORMALIZATION
/**
 * Normalizes raw settings and applies explicit options over hygiene.json settings.
 *
 * @param raw Values read from hygiene.json.
 * @param overrides Explicit reporting options with higher precedence.
 *
 * @return Validated settings with defaults applied.
 */
// @terra-test-source reporting.load-testing.normalize-config
export const normLoadTestingCfg = (
  raw: LoadTestingCfg = {},
  overrides: LoadTestingOverrides = {},
): NormLoadTestingCfg => {
  const rawDefault = budgetOverride(
    raw.defaultBudget ?? {},
    "loadTesting.defaultBudget",
  );
  const optDefault = budgetOverride(
    overrides.defaultBudget ?? {},
    "loadTesting options.defaultBudget",
  );
  const defaultBudget = completeBudget(
    {
      failMs:
        optDefault.failMs ?? rawDefault.failMs ?? DEFAULT_LOAD_BUDGET.failMs,
      warnMs:
        optDefault.warnMs ?? rawDefault.warnMs ?? DEFAULT_LOAD_BUDGET.warnMs,
    },
    "loadTesting.defaultBudget",
  );
  /**
   * Merges one named budget map over another while retaining unmentioned entries.
   *
   * @param base Existing named budgets that retain lower precedence.
   * @param additional Named budgets that override matching base entries.
   *
   * @return A new map with additional budgets merged over the base entries.
   */
  // @terra-test-source reporting.load-testing.merge-budget-maps
  const mergeMaps = (
    base: Record<string, LoadBudgetOverride>,
    additional: Record<string, LoadBudgetOverride>,
  ): Record<string, LoadBudgetOverride> => {
    const merged: Record<string, LoadBudgetOverride> = { ...base };
    for (const [key, val] of Object.entries(additional))
      merged[key] = { ...merged[key], ...val };
    return merged;
  };
  const testBudgets = mergeMaps(
    budgetMap(raw.testBudgets, "loadTesting.testBudgets"),
    budgetMap(overrides.testBudgets, "loadTesting options.testBudgets"),
  );
  const opBudgets = mergeMaps(
    budgetMap(raw.operationBudgets, "loadTesting.operationBudgets"),
    budgetMap(
      overrides.operationBudgets,
      "loadTesting options.operationBudgets",
    ),
  );
  for (const [key, value] of Object.entries(testBudgets))
    completeBudget(
      { ...defaultBudget, ...value },
      `loadTesting.testBudgets.${key}`,
    );
  for (const [key, value] of Object.entries(opBudgets))
    completeBudget(
      { ...defaultBudget, ...value },
      `loadTesting.operationBudgets.${key}`,
    );
  const enabled = overrides.enabled ?? raw.enabled ?? true;
  if (typeof enabled !== "boolean")
    throw new Error("loadTesting.enabled must be a boolean.");
  return { enabled, defaultBudget, testBudgets, operationBudgets: opBudgets };
};

// REPOSITORY CONFIGURATION FILE
/**
 * Reads load settings from a repository's root or config/hygiene.json and applies explicit overrides.
 * Missing hygiene configuration preserves the shared 2s/5s defaults.
 *
 * @param file Optional hygiene.json path; defaults to the root file, then config/hygiene.json.
 * @param overrides Explicit settings with higher precedence than the file.
 *
 * @return Validated and normalized settings.
 */
// @terra-test-source reporting.load-testing.read-config
export const readLoadTestingCfg = (file: string | undefined = undefined, overrides: LoadTestingOverrides = {}): NormLoadTestingCfg => {
	const rootCfg = path.resolve(process.cwd(), 'hygiene.json');
	const cfgFile = path.resolve(file ?? (fs.existsSync(rootCfg) ? rootCfg : path.resolve(process.cwd(), 'config/hygiene.json')));
	if (!fs.existsSync(cfgFile)) return { ...normLoadTestingCfg({}, overrides), root: process.cwd() };
	let parsed: unknown;
	try {
		parsed = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
	} catch (err) {
		throw new Error(`Could not read load testing settings from ${cfgFile}: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
	}
	if (!isRec(parsed)) throw new Error(`hygiene configuration at ${cfgFile} must contain a JSON object.`);
	const root = typeof parsed.root === 'string' ? path.resolve(path.dirname(cfgFile), parsed.root) : path.dirname(cfgFile);
	if (parsed.loadTesting === undefined) return { ...normLoadTestingCfg({}, overrides), root };
	if (!isRec(parsed.loadTesting)) throw new Error(`loadTesting in ${cfgFile} must be an object.`);
	const raw = parsed.loadTesting as LoadTestingCfg;
	if (raw.enabled !== undefined && typeof raw.enabled !== 'boolean') throw new Error(`loadTesting.enabled in ${cfgFile} must be a boolean.`);
	return { ...normLoadTestingCfg(raw, overrides), root };
};

// MEASUREMENT IDENTITY AND GRADING
/**
 * Creates a stable test-budget key from a repository-relative file and full title path.
 *
 * @param file Absolute or relative test file path.
 * @param titlePath Full test title path, including describe groups.
 * @param root Repository root used to make the file portion portable.
 *
 * @return A stable `<file>::<title path>` identifier.
 */
// @terra-test-source reporting.load-testing.test-id
export const loadTestId = (
  file: string,
  titlePath: readonly string[],
  root = process.cwd(),
): string => {
  const normalizedFile = path.isAbsolute(file)
    ? path.relative(root, file)
    : path.normalize(file);
  return `${normalizedFile.split(path.sep).join("/")}::${titlePath.join(" › ")}`;
};
/**
 * Grades one duration against an ordered budget.
 *
 * @param durationMs Elapsed time in milliseconds.
 * @param budget Warning and failure thresholds.
 *
 * @return Pass, warning, or failure grade.
 */
// @terra-test-source reporting.load-testing.grade
export const gradeLoad = (
  durationMs: number,
  budget: LoadBudget,
): LoadGrade => {
  if (!Number.isFinite(durationMs) || durationMs < 0)
    throw new Error("Load duration must be a finite non-negative number.");
  if (durationMs > budget.failMs) return LOAD_GRADES[2];
  if (durationMs > budget.warnMs) return LOAD_GRADES[1];
  return LOAD_GRADES[0];
};
/**
 * Resolves and grades one measurement using tests/helper overrides, named config, and defaults.
 *
 * @param input Raw timing measurement.
 * @param cfg Normalized timing settings used as the fallback budget source.
 * @param testId Stable test key for per-test budgets.
 * @param testOverride Optional budget set directly by the test fixture.
 *
 * @return A normalized measurement ready for artifacts.
 */
// @terra-test-source reporting.load-testing.grade-measurement
export const gradeLoadMeasurement = (
  input: LoadMeasurementInput,
  cfg: NormLoadTestingCfg,
  testId: string,
  testOverride?: LoadBudgetOverride,
): LoadMeasurement => {
  const configuredBudget =
    input.kind === "test"
      ? cfg.testBudgets[testId]
      : cfg.operationBudgets[input.name];
  const budget = completeBudget(
    {
      warnMs:
        input.budget?.warnMs ??
        (input.kind === "test" ? testOverride?.warnMs : undefined) ??
        configuredBudget?.warnMs ??
        cfg.defaultBudget.warnMs,
      failMs:
        input.budget?.failMs ??
        (input.kind === "test" ? testOverride?.failMs : undefined) ??
        configuredBudget?.failMs ??
        cfg.defaultBudget.failMs,
    },
    `load budget for ${input.name}`,
  );
  return { ...input, budget, grade: gradeLoad(input.durationMs, budget) };
};
/**
 * Summarizes how many load measurements landed in each grade.
 *
 * @param measurements Measurements to count.
 *
 * @return Counts including grades that did not occur.
 */
// @terra-test-source reporting.load-testing.grade-counts
export const loadGradeCounts = (
  measurements: readonly Pick<LoadMeasurement, "grade">[],
): Record<LoadGrade, number> => {
  const counts: Record<LoadGrade, number> = { fail: 0, pass: 0, warning: 0 };
  for (const item of measurements) counts[item.grade] += 1;
  return counts;
};

// OPERATION TIMING
/**
 * Times an operation, records its duration even when it throws, and preserves its value/error.
 *
 * @param name Stable human-readable operation name.
 * @param op Operation whose elapsed time is recorded, including when it throws.
 * @param rec Callback that receives the completed measurement.
 * @param budget Optional helper-level budget override.
 *
 * @return The operation result, or its original rejection after recording elapsed time.
 */
// @terra-test-source reporting.load-testing.time-operation
export const timeLoadOp = async <T>(
  name: string,
  op: () => T | Promise<T>,
  rec: (measurement: LoadMeasurementInput) => void,
  budget?: LoadBudgetOverride,
): Promise<T> => {
  if (!name.trim()) throw new Error("A named load measurement is required.");
  const valid = budget ? validLoadBudgetOverride(budget) : undefined;
  return await (
    // @terra-test-source reporting.load-testing.time-operation.finalize
    async (start) => {
      try {
        return await op();
      } finally {
        rec({
          name,
          kind: "operation",
          durationMs: performance.now() - start,
          ...(valid ? { budget: valid } : {}),
        });
      }
    }
  )(performance.now());
};
