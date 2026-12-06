/**
 * apps/hygiene/src/lib/server/history.ts
 * Parses test and hygiene reports into dashboard history records.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { parseJUnit, parseHygieneReport } from './metrics.js';

// TYPES
import type { HygieneCounts, TestCounts } from './metrics.js';

/*//////////////////////////////////////////////////
TYPES
//////////////////////////////////////////////////*/

/**
 * Per-commit history data retained for a repository branch.
 */
type HistCommit = { sha: string; authorDate: string; additions: number; deletions: number; sourceLines: number };

/**
 * Validated snapshot or delta containing the commits through a branch head.
 */
export type HistReport = {
	schemaVersion: 1;
	mode: 'snapshot' | 'delta';
	repository: string;
	branch: string;
	headSha: string;
	baseSha: string | null;
	generatedAt: string;
	commits: HistCommit[];
};

/**
 * Normalized build report containing summary counts and optional validated history.
 */
export type BuildReport = {
	schemaVersion: 1;
	repository: string;
	branch: string;
	headSha: string;
	completedAt: string;
	conclusion: 'success' | 'failure';
	tests: TestCounts | null;
	quality: QualityCounts | null;
	history: HistReport | null;
};

/*//////////////////////////////////////////////////
REGEX
//////////////////////////////////////////////////*/

const S_S_REGEX = /^[^/\s]+\/[^/\s]+$/;
const COMMIT_SHA = /^[a-f\d]{40}$/i;
const BRANCH_NAME = /^[A-Za-z0-9._/-]{1,100}$/;

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

/**
 * Reject malformed, unsupported, or repository-mismatched local Git reports.
 *
 * @param input Untrusted JSON value received from a history import or report.
 *
 * @returns A normalized report with validated repository, branch, commit, and timestamp fields.
 *
 * @throws {Error} If the schema, metadata, or any commit entry is invalid or inconsistent.
 */
export function parseHistReport(input: unknown): HistReport {
	if (!input || typeof input !== 'object') throw new Error('Invalid history report');
	const report = input as Record<string, unknown>;
	if (report.schemaVersion !== 1) throw new Error('Unsupported history report schema');
	if (report.mode !== 'snapshot' && report.mode !== 'delta') throw new Error('Invalid history report mode');
	if (typeof report.repository !== 'string' || !S_S_REGEX.test(report.repository)) throw new Error('Invalid history report repository');
	if (typeof report.branch !== 'string' || !BRANCH_NAME.test(report.branch) || report.branch.includes('..') || report.branch.startsWith('/')) throw new Error('Invalid history report branch');
	if (typeof report.headSha !== 'string' || !COMMIT_SHA.test(report.headSha)) throw new Error('Invalid history report head');
	if (report.baseSha !== null && (typeof report.baseSha !== 'string' || !COMMIT_SHA.test(report.baseSha))) throw new Error('Invalid history report base');
	if (report.mode === 'snapshot' && report.baseSha !== null) throw new Error('Snapshot reports cannot have a base commit');
	if (report.mode === 'delta' && report.baseSha === null) throw new Error('Delta reports require a base commit');
	if (typeof report.generatedAt !== 'string' || !Number.isFinite(Date.parse(report.generatedAt))) throw new Error('Invalid history report timestamp');
	if (!Array.isArray(report.commits)) throw new Error('Invalid history report commits');
	const seen = new Set<string>();
	const commits = report.commits.map((v): HistCommit => {
		if (!v || typeof v !== 'object') throw new Error('Invalid history report commit');
		const commit = v as Record<string, unknown>;
		if (typeof commit.sha !== 'string' || !COMMIT_SHA.test(commit.sha) || seen.has(commit.sha)) throw new Error('Invalid or duplicate history commit SHA');
		if (typeof commit.authorDate !== 'string' || !Number.isFinite(Date.parse(commit.authorDate))) throw new Error('Invalid history commit date');
		for (const key of ['additions', 'deletions', 'sourceLines'] as const) {
			if (!Number.isSafeInteger(commit[key]) || Number(commit[key]) < 0) throw new Error(`Invalid history commit ${key}`);
		}
		seen.add(commit.sha);
		return { sha: commit.sha, authorDate: commit.authorDate, additions: Number(commit.additions), deletions: Number(commit.deletions), sourceLines: Number(commit.sourceLines) };
	});
	if (report.mode === 'snapshot' && !commits.length) throw new Error('Snapshot report must include at least one commit');
	if (report.mode === 'delta' && !commits.length && report.baseSha !== report.headSha) throw new Error('Empty delta must have the head as its base commit');
	if (commits.length && commits.at(-1)?.sha !== report.headSha) throw new Error('History report does not end at its head commit');
	return {
		schemaVersion: 1,
		mode: report.mode,
		repository: report.repository,
		branch: report.branch,
		headSha: report.headSha,
		baseSha: report.baseSha as string | null,
		generatedAt: report.generatedAt,
		commits,
	};
}

/**
 * Validate a build upload and discard raw test and hygiene report contents.
 *
 * @param input Untrusted JSON value received from a build report upload.
 *
 * @returns A normalized report containing parsed test and hygiene counts and optional history.
 *
 * @throws {Error} If report metadata or nested test, hygiene, or history data is invalid.
 */
// @terra-test-source hygiene.history.parse-build-report
export function parseBuildReport(input: unknown): BuildReport {
	if (!input || typeof input !== 'object') throw new Error('Invalid build report');
	const report = input as Record<string, unknown>;
	if (report.schemaVersion !== 1) throw new Error('Unsupported build report schema');
	if (typeof report.repository !== 'string' || !S_S_REGEX.test(report.repository)) throw new Error('Invalid build report repository');
	if (typeof report.branch !== 'string' || !BRANCH_NAME.test(report.branch) || report.branch.includes('..') || report.branch.startsWith('/')) throw new Error('Invalid build report branch');
	if (typeof report.headSha !== 'string' || !COMMIT_SHA.test(report.headSha)) throw new Error('Invalid build report head');
	if (typeof report.completedAt !== 'string' || !Number.isFinite(Date.parse(report.completedAt))) throw new Error('Invalid build report timestamp');
	if (report.conclusion !== 'success' && report.conclusion !== 'failure') throw new Error('Invalid build report conclusion');
	const junitXml = report.junitXml == null ? null : report.junitXml;
	if (junitXml !== null && (typeof junitXml !== 'string' || Buffer.byteLength(junitXml, 'utf8') > 5_000_000)) throw new Error('Invalid JUnit report');
	const normCounts = { tests: junitXml === null ? null : parseJUnit(junitXml), quality: report.quality == null ? null : parseQualityReport(report.quality) };
	const hist = report.history == null ? null : parseHistReport(report.history);
	if (hist && (hist.repository.toLowerCase() !== report.repository.toLowerCase() || hist.branch !== report.branch || hist.headSha !== report.headSha))
		throw new Error('Build history report does not match repository, branch, or head');
	return {
		schemaVersion: 1,
		repository: report.repository,
		branch: report.branch,
		headSha: report.headSha,
		completedAt: report.completedAt,
		conclusion: report.conclusion,
		tests: normCounts.tests,
		quality: normCounts.quality,
		history: hist,
	};
}

/**
 * Pure branch guard used before a report is persisted.
 *
 * @param report Validated history report to check.
 * @param repo Canonical owner/name of the repository that received the report.
 * @param enabledBranches Branch names currently enabled for history collection.
 *
 * @returns Whether the report belongs to that repository and targets an enabled branch.
 */
export function reportTgtsTrackedBranch(report: HistReport, repo: string, enabledBranches: readonly string[]): boolean {
	return report.repository.toLowerCase() === repo.toLowerCase() && enabledBranches.includes(report.branch);
}
