/**
 * apps/hygiene/src/lib/server/metrics.ts
 * Parses hygiene reports and calculates dashboard metrics.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// COMPONENTS
import { XMLParser } from 'fast-xml-parser';

/*//////////////////////////////////////////////////
TYPES
//////////////////////////////////////////////////*/

/**
 * Passed, failed, and skipped testcase totals parsed from a JUnit report.
 */
export type TestCounts = { passed: number; failed: number; skipped: number };

/**
 * Total, enabled, clean, and finding counts parsed from a Terra Hygiene report.
 */
export type QualityCounts = { total: number; enabled: number; clean: number; findings: number };

/**
 * Generic XML node used while traversing parsed JUnit content.
 */
type XmlNode = Record<string, unknown>;

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

/**
 * Count testcases once; suite totals can double count nested suites.
 *
 * @param xml JUnit XML document to parse.
 *
 * @return Counts of individual passed, failed, and skipped testcases.
 */
// @terra-test-source hygiene.metrics.junit
export function parseJUnit(xml: string): TestCounts {
	// hygiene-ignore single-use -- Parse the XML before creating counters and walking the resulting tree.
	const root = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', allowBooleanAttributes: true }).parse(xml) as XmlNode;
	const counts: TestCounts = { passed: 0, failed: 0, skipped: 0 };
	(
		// @terra-test-source hygiene.metrics.junit.visit
		function visit(val: unknown): void {
			if (Array.isArray(val)) {
				for (const item of val) visit(item);
				return;
			}
			if (!val || typeof val !== 'object') return;
			const node = val as XmlNode;
			if ('testcase' in node) {
				for (const test of [node.testcase].flat() as XmlNode[]) {
					if ('failure' in test || 'error' in test) counts.failed++;
					else if ('skipped' in test) counts.skipped++;
					else counts.passed++;
				}
			}
			if ('testsuite' in node) visit(node.testsuite);
			if ('testsuites' in node) visit(node.testsuites);
		}
	)(root);
	return counts;
}

/**
 * Validates a Terra Hygiene JSON report and summarizes its check statuses.
 *
 * @param input Untrusted report value to validate.
 *
 * @return Total, non-skipped, clean, and finding counts.
 *
 * @throws {Error} If the report schema or a check entry is invalid.
 */
export function parseHygieneReport(input: unknown): HygieneCounts {
	if (!input || typeof input !== 'object') throw new Error('Invalid hygiene report');
	const report = input as Record<string, unknown>;
	if (report.schemaVersion !== 1 || !Array.isArray(report.checks)) throw new Error('Unsupported hygiene report schema');
	const names = new Set<string>();
	let enabled = 0;
	let c = 0;
	let findings = 0;
	for (const val of report.checks) {
		if (!val || typeof val !== 'object') throw new Error('Invalid hygiene check');
		const check = val as Record<string, unknown>;
		if (
			typeof check.name !== 'string' ||
			names.has(check.name) ||
			!['passed', 'findings', 'failed', 'skipped'].includes(String(check.status)) ||
			!Number.isSafeInteger(check.findings) ||
			Number(check.findings) < 0
		)
			throw new Error('Invalid hygiene check');
		names.add(check.name);
		if (check.status !== 'skipped') enabled++;
		if (check.status === 'passed' && check.findings === 0) c++;
		findings += Number(check.findings);
	}
	return { total: names.size, enabled, clean: c, findings };
}

/**
 * Calculates the dashboard score and component rates when both inputs are available.
 *
 * @param tests Parsed test totals, or `null` when no test report is available.
 * @param hygiene Parsed hygiene totals, or `null` when no hygiene report is available.
 *
 * @return Both input summaries, their rates, and the rounded combined score when calculable.
 */
// @terra-test-source hygiene.metrics.score
export function score(
	tests: TestCounts | null,
	hygiene: HygieneCounts | null,
): { tests: TestCounts | null; hygiene: HygieneCounts | null; testRate: number | null; hygieneRate: number | null; score: number | null } {
	const testTotal = tests ? tests.passed + tests.failed : 0;
	const testRate = tests && testTotal > 0 ? tests.passed / testTotal : null;
	const hygieneRate = hygiene && hygiene.enabled > 0 ? hygiene.clean / hygiene.enabled : null;
	return { tests, hygiene, testRate, hygieneRate, score: testRate === null || hygieneRate === null ? null : Math.round(50 * (testRate + hygieneRate)) };
}
