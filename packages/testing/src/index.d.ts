/**
 * packages/testing/src/index.d.ts
 * A named repository-owned command with explicit test-file ownership.
 */

/*//////////////////////////////////////////////////
TYPES
//////////////////////////////////////////////////*/

/**
 * Describes one explicitly owned test suite and the command that runs it.
 */
export type TestSuite = {
	name: string;
	command: string;
	args?: string[];
	cwd?: string;
	owns: string[];
};

/**
 * A versioned list of repository-specific test suites.
 */
export type TestPlan = { version: 1; suites: TestSuite[]; coverage?: string };

/**
 * An assertion-bearing test file and its stable coverage identifier.
 */
export type CoverageTestRef = { id: string; file: string };

/**
 * A source behavior link or a reasoned exclusion from runtime coverage.
 */
export type CoverageItem =
	| { id: string; source: string; kind: 'behavior'; tests: CoverageTestRef[] }
	| {
			id: string;
			source: string;
			kind: 'excluded';
			category: 'callback' | 'owner-covered';
			reason: string;
			tests: CoverageTestRef[];
	  }
	| {
			id: string;
			source: string;
			kind: 'excluded';
			category: 'generated' | 'type-only' | 'framework' | 'external' | 'other';
			reason: string;
			tests?: CoverageTestRef[];
	  };

/**
 * Source scope and complete behavior or exclusion entries for a repository coverage plan.
 */
export type CoveragePlan = {
	version: 1;
	sources: string[];
	items: CoverageItem[];
};

/**
 * Aggregate result returned after shared and repository-specific checks run.
 */
export type TestPlanResult = {
	passed: number;
	failed: number;
	selected: string[];
};

/**
 * The fixed six viewport names and dimensions required by responsive acceptance.
 */
export type StandardViewportCatalog = {
	xs: { width: 390; height: 844 };
	sm: { width: 640; height: 800 };
	md: { width: 768; height: 900 };
	lg: { width: 1024; height: 768 };
	xl: { width: 1280; height: 720 };
	'2xl': { width: 1536; height: 864 };
};

/**
 * Reads and validates one repository test plan.
 *
 * @param root - Repository root.
 * @param manifestPath - Repository-relative plan path.
 *
 * @return The validated test plan, or an empty plan when the manifest is absent.
 */
export function readTestPlan(root: string, manifestPath?: string): TestPlan;
/**
 * Validates suite names, command vectors, and test ownership before any process starts.
 *
 * @param value - Parsed manifest value.
 * @param root - Repository root used to validate suite working directories.
 *
 * @return Nothing when valid; throws when the plan is malformed.
 */
export function validTestPlan(value: unknown, root: string): asserts value is TestPlan;
export const validateTestPlan: typeof validTestPlan;
/**
 * Reads and validates source function accounting and assertion-bearing test links.
 *
 * @param root Repository root.
 * @param manifestPath Repository-relative coverage manifest.
 *
 * @returns Validated coverage plan.
 */
export function readCoveragePlan(root: string, manifestPath?: string): CoveragePlan;
/**
 * Checks source marker coverage and test references against a repository.
 *
 * @param value Parsed coverage plan.
 * @param root Repository root used for source and test path validation.
 *
 * @returns Nothing when valid; throws if coverage is incomplete or malformed.
 */
export function validCoveragePlan(value: unknown, root: string): asserts value is CoveragePlan;
export const validateCoveragePlan: typeof validCoveragePlan;
/**
 * Runs shared policy checks and the selected repository suites serially.
 *
 * @param options - Repository root, manifest selection, and optional suite filter.
 *
 * @return Counts of passing and failing checks and the selected suite names.
 */
export function runTestPlan(options: { root: string; manifest?: string; suites?: string[]; sharedOnly?: boolean }): TestPlanResult;

/**
 * Reserve a fresh output folder for each project phase using the fixed viewport catalog.
 *
 * @param parent Directory for unique run folders.
 * @param phases Explicit phase names mapped to disjoint browser project names.
 * @param catalog Named viewport dimensions at the tested revision.
 * @param revision Source revision under test.
 * @param options Native HTML report switch.
 *
 * @return Root and environment overrides for each phase.
 */
export declare function prepareAcceptanceRun(
	parent: string,
	phases: Record<string, string[]>,
	catalog: StandardViewportCatalog,
	revision: string,
	options?: { htmlReport?: boolean; matrix?: 'standard' },
): { root: string; environments: Record<string, Record<string, string>> };
/**
 * Reserve an explicitly supplemental catalog distinct from the six standard viewports.
 *
 * @param parent Directory for unique run folders.
 * @param phases Explicit phase names mapped to disjoint browser project names.
 * @param catalog Nonstandard names mapped to positive integer dimensions.
 * @param revision Source revision under test.
 * @param options Required supplemental matrix identity and optional native HTML report switch.
 *
 * @return Root and environment overrides for each phase.
 */
export declare function prepareAcceptanceRun(
	parent: string,
	phases: Record<string, string[]>,
	catalog: Record<string, { width: number; height: number }>,
	revision: string,
	options: { matrix: 'supplement'; htmlReport?: boolean },
): { root: string; environments: Record<string, Record<string, string>> };
/**
 * Read the validated union of local phase reports.
 *
 * @param root Fresh output directory returned by prepareAcceptanceRun.
 *
 * @return Reconciled native test attempts and source revision.
 */
export declare function collectAcceptanceRun(root: string): {
	runId: string;
	revision: string;
	results: Array<{
		browserErrors: string;
		duration: number;
		error: string;
		file: string;
		groups: string;
		project: string;
		playwrightId: string;
		description?: string;
		retry: number;
		screenshot: string;
		status: 'passed' | 'failed' | 'timedOut' | 'skipped' | 'interrupted';
		terminalErrors: string;
		title: string;
		visual: string;
		viewport: string;
		viewportSize: string;
	}>;
};
