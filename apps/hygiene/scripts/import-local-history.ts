/**
 * apps/hygiene/scripts/import-local-history.ts
 * Imports local Git history into the Hygiene dashboard database.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { basename, join, resolve } from 'node:path';
import { createHistoryReport as createHistReport } from '@terra-symposium/hygiene/reports/history';
import { db } from '../src/lib/server/db.js';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ingestHistReport } from '../src/lib/server/ingest.js';
import { parseHistReport } from '../src/lib/server/history.js';
import { tmpdir } from 'node:os';
import { git, opt, resRevision, validImportTgt } from './local-import-utils.js';

// TYPES
import type { db as Db } from '../src/lib/server/db.js';

// @terra-test-source hygiene.import-local-history.main
// @terra-test-source hygiene.import-local-history.option
// @terra-test-source hygiene.import-local-history.git
/**
 * Imports a validated history snapshot from a detached temporary worktree.
 *
 * @param args Command-line options naming the repository, checkout and branch.
 * @param overrides Optional runtime dependencies for controlled test fixtures.
 */
export async function main(
	args: string[] = process.argv.slice(2),
	overrides: {
		db?: typeof Db;
		createReport?: (...args: Parameters<typeof createHistReport>) => unknown;
		ingest?: typeof ingestHistReport;
		localEnvPath?: string;
		log?: (msg: string) => void;
	} = {},
): Promise<void> {
	const localEnvPath = overrides.localEnvPath ?? resolve(fileURLToPath(new URL('..', import.meta.url)), '.env.local');
	if (existsSync(localEnvPath)) process.loadEnvFile(localEnvPath);
	const repo = opt(args, '--repository');
	const checkout = resolve(opt(args, '--checkout'));
	const branch = opt(args, '--branch');
	validImportTgt(repo, checkout, branch);
	const sql = (overrides.db ?? db)();
	const repoRow = (await sql`SELECT id FROM repositories WHERE active AND lower(owner || '/' || name) = lower(${repo})`)[0] as { id: number } | undefined;
	if (!repoRow) throw new Error('Repository is not connected to this dashboard database.');
	if (!(await sql`SELECT name FROM branches WHERE repository_id = ${repoRow.id} AND name = ${branch} AND enabled`).length) throw new Error(`Branch ${branch} is not enabled for ${repo}.`);
	// hygiene-ignore single-use -- Resolve the authorized revision before allocating temporary directories so invalid refs leave no worktree artifacts.
	const revision = resRevision(checkout, branch);
	const tmpRoot = mkdtempSync(join(tmpdir(), 'hygiene-history-'));
	const worktree = join(tmpRoot, basename(checkout) || 'checkout');
	try {
		git(checkout, ['worktree', 'add', '--detach', worktree, revision]);
		const hist = parseHistReport((overrides.createReport ?? createHistReport)(worktree, { repository: repo, branch, baseSha: null }));
		await (overrides.ingest ?? ingestHistReport)(repoRow.id, hist);
		(overrides.log ?? console.info)(`Imported ${hist.commits.length.toLocaleString()} commits for ${repo} (${branch}) through ${hist.headSha.slice(0, 9)}.`);
	} finally {
		try {
			git(checkout, ['worktree', 'remove', '--force', worktree]);
		} catch {
			/* Worktree may not have been created. */
		}
		rmSync(tmpRoot, { recursive: true, force: true });
	}
}

// @terra-test-source hygiene.import-local-history.cli-error
/**
 * Reports a sanitized importer error and signals CLI failure.
 *
 * @param err Thrown error or unknown failure value.
 */
export function handleCliErr(err: unknown): void {
	console.error(err instanceof Error ? err.message : 'Local history import failed.');
	process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) void main().catch(handleCliErr);
