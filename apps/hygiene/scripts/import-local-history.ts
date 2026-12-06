/** Imports local Git history into the Hygiene dashboard database. */
import { basename, join, resolve } from 'node:path';
import { db } from '../src/lib/server/db.js';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ingestHistReport } from '../src/lib/server/ingest.js';
import { parseHistReport } from '../src/lib/server/history.js';
import { tmpdir } from 'node:os';
import { git, opt, resRevision, validImportTgt } from './local-import-utils.js';
import type { HistoryReport } from '../src/lib/server/history.js';
import type { db as Db } from '../src/lib/server/db.js';

type Overrides = {
  db?: typeof Db;
  createReport?: typeof createHistoryReport;
  ingest?: typeof ingestHistoryReport;
  localEnvPath?: string;
  log?: (message: string) => void;
};

// @terra-test-source hygiene.import-local-history.main
// @terra-test-source hygiene.import-local-history.option
// @terra-test-source hygiene.import-local-history.git
export async function main(args: string[] = process.argv.slice(2), overrides: Overrides = {}): Promise<void> {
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
	const revision = resRevision(checkout, branch);
	const tmpRoot = mkdtempSync(join(tmpdir(), 'hygiene-history-'));
	const worktree = join(tmpRoot, basename(checkout) || 'checkout');
	try {
		git(checkout, ['worktree', 'add', '--detach', worktree, revision]);
		const hist = parseHistReport(createHistoryReport(worktree, { repository: repo, branch, baseSha: null }));
		await ingestHistReport(repoRow.id, parseHistReport(hist));
		console.info(`Imported ${hist.commits.length.toLocaleString()} commits for ${repo} (${branch}) through ${hist.headSha.slice(0, 9)}.`);
	} finally {
		try { git(checkout, ['worktree', 'remove', '--force', worktree]); } catch { /* Worktree may not have been created. */ }
		rmSync(tmpRoot, { recursive: true, force: true });
	}
}

// @terra-test-source hygiene.import-local-history.cli-error
export function handleCliError(error: unknown): void {
  console.error(
    error instanceof Error ? error.message : "Local history import failed.",
  );
  process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1])
  void main().catch(handleCliError);
