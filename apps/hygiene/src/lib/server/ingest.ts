/**
 * apps/hygiene/src/lib/server/ingest.ts
 * Validates, normalizes, and stores incoming repository reports.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { createHash } from 'node:crypto';
import { db } from './db.js';
import { parseBuildReport, parseHistReport, reportTgtsTrackedBranch } from './history.js';

// TYPES
import type { BuildReport, HistReport } from './history.js';

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

/**
 * Normalize report inputs before they are written to Neon.
 *
 * @param input Untrusted build report value to validate and normalize.
 *
 * @return The normalized report and its parsed test and quality counts.
 *
 * @throws {Error} If the report or its nested data fails validation.
 */
export function buildReportCounts(input: unknown): { report: BuildReport; tests: BuildReport['tests']; quality: BuildReport['quality'] } {
	const report = parseBuildReport(input);
	return { report, tests: report.tests, quality: report.quality };
}

/**
 * Give each build a stable numeric key so retries of the same payload are idempotent.
 *
 * @param report Build identity fields used to derive a stable key.
 *
 * @return A positive numeric identifier derived from the report identity hash.
 */
export function buildRunId(report: Pick<BuildReport, 'repository' | 'branch' | 'headSha' | 'completedAt'>): number {
	return Number.parseInt(createHash('sha256').update([report.repository.toLowerCase(), report.branch, report.headSha, report.completedAt].join('\0')).digest('hex').slice(0, 13), 16) + 1;
}

/**
 * Stores a history snapshot or delta if it is still eligible to update the branch.
 *
 * @param repoId Active repository's database ID.
 * @param runId Stable build or import identifier associated with the history report.
 * @param report Validated history snapshot or delta to persist.
 * @param completedAt Timestamp used to prevent an older snapshot replacing newer history.
 * @param sql Authorized caller's database SQL client for this report.
 */
async function persistHistReport(repoId: number, runId: number, report: HistReport, completedAt: string, sql: ReturnType<typeof db>): Promise<void> {
	const snapshot = report.mode === 'snapshot';
	await sql`WITH eligible AS (
		SELECT b.history_count
		FROM branches b JOIN repositories r ON r.id = b.repository_id
		WHERE b.repository_id = ${repoId} AND b.name = ${report.branch} AND b.enabled AND r.active
			AND ((${snapshot} AND (b.history_updated_at IS NULL OR b.history_updated_at <= ${completedAt}::timestamptz))
				OR (NOT ${snapshot} AND b.history_status = 'complete' AND b.history_head = ${report.baseSha}))
	), incoming AS (
		SELECT ordinality::integer AS ordinal, value->>'sha' AS sha, (value->>'authorDate')::timestamptz AS committed_at,
			(value->>'additions')::integer AS additions, (value->>'deletions')::integer AS deletions, (value->>'sourceLines')::integer AS source_lines
		FROM jsonb_array_elements(${JSON.stringify(report.commits)}::jsonb) WITH ORDINALITY AS item(value, ordinality)
	), recorded AS (
		INSERT INTO history_reports (repository_id, run_id, run_attempt, branch, mode, head_sha, imported_at)
		SELECT ${repoId}, ${runId}, 1, ${report.branch}, ${report.mode}, ${report.headSha}, now() FROM eligible
		ON CONFLICT (repository_id, run_id, run_attempt, branch) DO NOTHING
		RETURNING branch
	), upserted AS (
		INSERT INTO commits (repository_id, branch, position, sha, committed_at, additions, deletions, source_lines)
		SELECT ${repoId}, ${report.branch}, CASE WHEN ${snapshot} THEN incoming.ordinal ELSE eligible.history_count + incoming.ordinal END,
			incoming.sha, incoming.committed_at, incoming.additions, incoming.deletions, incoming.source_lines
		FROM eligible CROSS JOIN incoming CROSS JOIN recorded
		ON CONFLICT (repository_id, branch, sha) DO UPDATE SET position = excluded.position, committed_at = excluded.committed_at,
			additions = excluded.additions, deletions = excluded.deletions, source_lines = excluded.source_lines
		RETURNING sha
	), removed AS (
		DELETE FROM commits c WHERE ${snapshot} AND c.repository_id = ${repoId} AND c.branch = ${report.branch}
			AND EXISTS (SELECT 1 FROM recorded) AND NOT EXISTS (SELECT 1 FROM incoming WHERE incoming.sha = c.sha)
		RETURNING sha
	)
	UPDATE branches b SET history_head = ${report.headSha},
		history_count = CASE WHEN ${snapshot} THEN (SELECT count(*) FROM incoming) ELSE b.history_count + (SELECT count(*) FROM incoming) END,
		history_status = 'complete', history_updated_at = ${completedAt}::timestamptz, updated_at = now()
	WHERE b.repository_id = ${repoId} AND b.name = ${report.branch} AND EXISTS (SELECT 1 FROM recorded)`;
}

// hygiene-ignore single-use -- Keep report ingestion exported for the HTTP endpoint and future ingestion callers.
/**
 * Persist a local history import without presenting it as a CI build.
 *
 * @param repoId Database ID of the repository that owns the imported history.
 * @param input Untrusted history report to validate and persist.
 * @param database Database client factory, defaulting to the configured server database.
 *
 * @throws {Error} If the report does not match an active repository or enabled branch.
 */
export async function ingestHistReport(repoId: number, input: unknown, database: typeof db = db): Promise<void> {
	const report = parseHistReport(input);
	const sql = database();
	const repo = (await sql`SELECT owner, name FROM repositories WHERE id = ${repoId} AND active`)[0] as { owner: string; name: string } | undefined;
	if (!repo || `${repo.owner}/${repo.name}`.toLowerCase() !== report.repository.toLowerCase()) throw new Error('report does not match an active repository');
	if (!(await sql`SELECT name FROM branches WHERE repository_id = ${repoId} AND name = ${report.branch} AND enabled`).length) throw new Error('branch is not enabled');
	await persistHistReport(repoId, buildRunId({ repository: report.repository, branch: report.branch, headSha: report.headSha, completedAt: report.generatedAt }), report, report.generatedAt, sql);
}

/**
 * Persist only normalized build metrics and history metadata from a validated report.
 *
 * @param repoId Database ID of the repository that owns the build report.
 * @param report Validated build report to persist.
 * @param src Origin label stored with the build record.
 * @param qualityPolicyBranch Branch whose quality configuration produced the report, if known.
 * @param database Database client factory, defaulting to the configured server database.
 *
 * @throws {Error} If the report does not match an active repository or enabled branch.
 */
export async function ingestBuildReport(
	repoId: number,
	report: BuildReport,
	src: 'github-actions' | 'local' = 'github-actions',
	qualityPolicyBranch: string | null = null,
	database: typeof db = db,
): Promise<void> {
	const sql = database();
	const repo = (await sql`SELECT owner, name FROM repositories WHERE id = ${repoId} AND active`)[0] as { owner: string; name: string } | undefined;
	if (!repo || `${repo.owner}/${repo.name}`.toLowerCase() !== report.repository.toLowerCase()) throw new Error('report does not match an active repository');
	if (!(await sql`SELECT name FROM branches WHERE repository_id = ${repoId} AND name = ${report.branch} AND enabled`).length) throw new Error('branch is not enabled');
	const runId = buildRunId(report);
	await sql`INSERT INTO runs (repository_id, branch, run_id, run_attempt, head_sha, completed_at, conclusion, tests_passed, tests_failed, tests_skipped, checks_enabled, checks_total, checks_clean, quality_findings, run_source, quality_policy_branch)
		VALUES (${repoId}, ${report.branch}, ${runId}, 1, ${report.headSha}, ${report.completedAt}, ${report.conclusion}, ${report.tests?.passed ?? null}, ${report.tests?.failed ?? null}, ${report.tests?.skipped ?? null}, ${report.quality?.enabled ?? null}, ${report.quality?.total ?? null}, ${report.quality?.clean ?? null}, ${report.quality?.findings ?? null}, ${src}, ${qualityPolicyBranch})
		ON CONFLICT (repository_id, run_id, run_attempt) DO UPDATE SET branch = excluded.branch, head_sha = excluded.head_sha, completed_at = excluded.completed_at,
			conclusion = excluded.conclusion, tests_passed = excluded.tests_passed, tests_failed = excluded.tests_failed, tests_skipped = excluded.tests_skipped,
			checks_enabled = excluded.checks_enabled, checks_total = excluded.checks_total, checks_clean = excluded.checks_clean,
			quality_findings = excluded.quality_findings, run_source = excluded.run_source, quality_policy_branch = excluded.quality_policy_branch, processed_at = now()`;
	if (report.history && reportTgtsTrackedBranch(report.history, `${repo.owner}/${repo.name}`, [report.branch])) await persistHistReport(repoId, runId, report.history, report.completedAt, sql);
}
