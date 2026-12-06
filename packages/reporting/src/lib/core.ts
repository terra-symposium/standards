/**
 * packages/reporting/src/lib/core.ts
 * Framework-neutral test evidence models and normalization helpers.
 */

/*//////////////////////////////////////////////////
TYPES
//////////////////////////////////////////////////*/

/**
 * A normalized Playwright result status used by both output writers.
 */
export type VisualStatus = (typeof VISUAL_STATUSES)[number];

/**
 * Grade assigned to one elapsed-time measurement.
 */
export type LoadGrade = (typeof LOAD_GRADES)[number];

/**
 * Kind of work timed by the load reporter.
 */
export type LoadMeasurementKind = "test" | "page" | "operation";

/**
 * Warning and hard-failure thresholds for one measured item, in milliseconds.
 */
export type LoadBudget = { warnMs: number; failMs: number };

/**
 * Partial budget accepted for per-test or per-operation overrides.
 */
export type LoadBudgetOverride = Partial<LoadBudget>;

/**
 * Input measurement accepted from a fixture or a supplemental test runner.
 */
export type LoadMeasurementInput = {
  name: string;
  kind: LoadMeasurementKind;
  durationMs: number;
  budget?: LoadBudgetOverride;
};

/**
 * Normalized timing measurement rendered in report artifacts.
 */
export type LoadMeasurement = LoadMeasurementInput & {
  budget: LoadBudget;
  grade: LoadGrade;
};

/**
 * Optional repo-level load testing settings read from hygiene.json.
 */
export type LoadTestingCfg = {
  enabled?: boolean;
  defaultBudget?: LoadBudgetOverride;
  testBudgets?: Record<string, LoadBudgetOverride>;
  operationBudgets?: Record<string, LoadBudgetOverride>;
};

/**
 * A completed or interrupted test result independent of a test framework's internal types.
 * Screenshot paths are resolved before the result is passed to artifact writers.
 */
export type VisualResult = {
  browserErrors: string;
  duration: number;
  error: string;
  file: string;
  groups: string;
  project: string;
  retry: number;
  screenshot: string;
  status: VisualStatus;
  terminalErrors: string;
  title: string;
  visual: string;
  viewport: string;
  viewportSize: string;
  /**
   * Timings collected for this test; absent for legacy/direct writer inputs.
   */
  loadMeasurements?: readonly LoadMeasurement[];
  /**
   * Stable repo-relative key used to match per-test load budgets.
   */
  loadTestId?: string;
};

/**
 * Playwright project files used to populate the project summary sheet.
 */
export type ProjectDefinition = {
  name: string;
  configuredFiles: readonly string[];
};

/**
 * All normalized evidence and run-level diagnostics for one report directory.
 */
export type ReportRun = {
  results: readonly VisualResult[];
  runDiagnostics: readonly string[];
  featureFiles: readonly string[];
  projects: readonly ProjectDefinition[];
  /**
   * Whether the reporter should render load timing sections, including an empty summary.
   */
  loadTestingEnabled?: boolean;
  /** Internal machine state embedded in a hidden workbook sheet. */
  workspaceState?: unknown;
};

/*//////////////////////////////////////////////////
CONFIG
//////////////////////////////////////////////////*/

/**
 * Status values emitted by the reporting pipeline.
 */
export const VISUAL_STATUSES = ['passed', 'failed', 'timedOut', 'skipped', 'interrupted'] as const;

/**
 * Load budget grades emitted by the shared timing reporter.
 */
export const LOAD_GRADES = ['pass', 'warning', 'fail'] as const;

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

/**
 * Converts an external status into the normalized reporting status set.
 *
 * @param val External status value.
 *
 * @return A supported reporting status, defaulting to `failed` for unknown values.
 */
// @terra-test-source reporting.core.norm-visual-status
export const normVisualStatus = (val: string): VisualStatus =>
  VISUAL_STATUSES.includes(val as VisualStatus)
    ? (val as VisualStatus)
    : "failed";

/**
 * Converts internal status casing into the label shown in artifacts.
 *
 * @param status Normalized reporting status.
 *
 * @return The human-readable artifact label.
 */
// @terra-test-source reporting.core.status-label
export const statusLabel = (status: VisualStatus): string =>
  status === "timedOut" ? "timed out" : status;

/**
 * Counts newline-delimited diagnostic messages while treating an empty value as zero.
 *
 * @param val Newline-delimited diagnostic text.
 *
 * @return The number of non-empty diagnostic lines.
 */
// @terra-test-source reporting.core.diagnostic-count
export const diagnosticCount = (val: string): number =>
  val ? val.split("\n").filter(Boolean).length : 0;

/**
 * Returns one count for every supported status, including statuses absent from the run.
 *
 * @param results Normalized results to count.
 *
 * @return A complete status-to-count map.
 */
// @terra-test-source reporting.core.status-counts
export const statusCounts = (
  results: readonly VisualResult[],
): Record<VisualStatus, number> => {
  const counts = Object.fromEntries(
    VISUAL_STATUSES.map(
      // @terra-test-source reporting.core.status-counts.initialize-status
      (s) => [s, 0],
    ),
  ) as Record<VisualStatus, number>;
  for (const result of results) counts[result.status] += 1;
  return counts;
};

/**
 * Preserves configured feature-file order and appends unexpected result files once.
 *
 * @param run Normalized run whose configured and observed files are ordered.
 *
 * @return Unique feature-file names in report order.
 */
// @terra-test-source reporting.core.ordered-files
export const orderedFiles = (run: ReportRun): string[] => [
  ...new Set(
    run.featureFiles.filter(
      // @terra-test-source reporting.core.ordered-files.configured
      (f) =>
        run.results.some(
          // @terra-test-source reporting.core.ordered-files.present
          (r) => r.file === f,
        ),
    ),
  ),
  ...run.results
    .map(
      // @terra-test-source reporting.core.ordered-files.result-file
      (r) => r.file,
    )
    .filter(
      // @terra-test-source reporting.core.ordered-files.unconfigured
      (f) => !run.featureFiles.includes(f),
    )
    .filter(
      // @terra-test-source reporting.core.ordered-files.unique
      (f, i, v) => v.indexOf(f) === i,
    ),
];

/**
 * Selects the normalized results that belong to one feature file.
 *
 * @param run Normalized run to search.
 * @param file Feature-file name to select.
 *
 * @return Results associated with the requested feature file.
 */
// @terra-test-source reporting.core.results-for-file
export const resultsForFile = (run: ReportRun, file: string): VisualResult[] =>
  run.results.filter(
    // @terra-test-source reporting.core.results-for-file.match
    (r) => r.file === file,
  );
