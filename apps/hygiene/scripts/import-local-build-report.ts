/**
 * apps/hygiene/scripts/import-local-build-report.ts
 * Imports test and Hygiene results from a verified local checkout.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { basename, join, resolve } from 'node:path';
import { db } from '../src/lib/server/db.js';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { ingestBuildReport } from '../src/lib/server/ingest.js';
import { parseBuildReport } from '../src/lib/server/history.js';
import { tmpdir } from 'node:os';
import { git, opt, optionalOpt, resRevision, validImportTgt } from './local-import-utils.js';

// TYPES
import type { db as Db } from '../src/lib/server/db.js';
import type { ingestBuildReport as Ingest } from '../src/lib/server/ingest.js';

// @terra-test-source hygiene.import-local-build-report.run
/**
 * Runs the requested local command in CI mode and returns its exit status.
 *
 * @param cmd Executable name.
 * @param args Command arguments.
 * @param cwd Local working directory.
 * @param spawn Child-process implementation.
 *
 * @returns Process status, or one if terminated without a status.
 */
export function run(cmd: string, args: string[], cwd: string, spawn: typeof spawnSync = spawnSync): number {
	const result = spawn(cmd, args, {
		cwd,
		stdio: 'ignore',
		env: { ...process.env, CI: 'true' },
	});
	if (result.error) throw result.error;
	return result.status ?? 1;
}
// @terra-test-source hygiene.import-local-build-report.main
/**
 * Imports verified local test and Hygiene reports into the Hygiene dashboard.
 *
 * @param args Command-line repository, checkout, branch and timestamp arguments.
 * @param overrides Optional synthetic fixture dependencies.
 *
 * @return Resolves after importing the report and cleaning up its temporary worktree.
 */
export async function main(
	args: string[] = process.argv.slice(2),
	overrides: {
		db?: typeof Db;
		run?: (cmd: string, args: string[], cwd: string) => number;
		ingest?: typeof Ingest;
		localEnvPath?: string;
		log?: (msg: string) => void;
	} = {},
): Promise<void> {
	const localEnv = overrides.localEnvPath ?? resolve(fileURLToPath(new URL('..', import.meta.url)), '.env.local');
	if (existsSync(localEnv)) process.loadEnvFile(localEnv);
	const repo = opt(args, '--repository');
	const checkout = resolve(opt(args, '--checkout'));
	const branch = opt(args, '--branch');
	const reqCompletedAt = optionalOpt(args, '--completed-at');
	validImportTgt(repo, checkout, branch);
	if (reqCompletedAt && !Number.isFinite(Date.parse(reqCompletedAt))) throw new Error('Invalid report timestamp.');
	const sql = (overrides.db ?? db)();
	const repoRow = (await sql`SELECT id FROM repositories WHERE active AND lower(owner || '/' || name) = lower(${repo})`)[0] as { id: number } | undefined;
	if (!repoRow) throw new Error('Repository is not connected to this dashboard database.');
	if (!(await sql`SELECT name FROM branches WHERE repository_id = ${repoRow.id} AND name = ${branch} AND enabled`).length) throw new Error(`Branch ${branch} is not enabled for ${repo}.`);
	// hygiene-ignore single-use -- Resolve the authorized revision before allocating temporary directories so invalid refs leave no worktree artifacts.
	const revision = resRevision(checkout, branch);
	const tmpRoot = mkdtempSync(join(tmpdir(), 'hygiene-report-'));
	const worktree = join(tmpRoot, basename(checkout) || 'checkout');
	const reports = join(tmpRoot, 'reports');
	const junitPath = join(reports, 'junit.xml');
	const hygienePath = join(reports, 'hygiene.json');
	mkdirSync(reports);
	try {
		git(checkout, ['worktree', 'add', '--detach', worktree, revision]);
		for (const dir of ['node_modules', 'astro/node_modules', 'sanity/node_modules']) {
			const dependencyPath = join(checkout, dir);
			if (!existsSync(dependencyPath)) throw new Error(`Install dependencies before importing reports; missing ${dir}.`);
			symlinkSync(dependencyPath, join(worktree, dir), 'dir');
		}
		const hygieneCfgPath = join(worktree, 'config/hygiene.json');
		const hygienePolicyBranch = existsSync(hygieneCfgPath) ? branch : 'development';
		if (!existsSync(hygieneCfgPath)) {
			// hygiene-ignore single-use -- Read the branch policy before creating its destination directory.
			const sharedPolicy = git(checkout, ['show', 'origin/development:config/hygiene.json']);
			mkdirSync(join(worktree, 'config'), { recursive: true });
			writeFileSync(hygieneCfgPath, `${sharedPolicy}\n`);
		}
		const testStatus = (overrides.run ?? run)(
			'pnpm',
			['dlx', '--package', 'node@24', 'node', '--import', 'tsx', '--test', '--test-reporter=junit', `--test-reporter-destination=${junitPath}`, 'functions/maintenance-commands/providers.test.ts'],
			join(worktree, 'sanity'),
		);
		const hygieneStatus = (overrides.run ?? run)(
			'pnpm',
			[
				'dlx',
				'--package',
				'node@24',
				'--package',
				'@terra-symposium/hygiene@latest',
				'hygiene',
				'hygiene',
				'--all',
				'--warn',
				'--skip-commands',
				'--skip-recommendations',
				'--report-json',
				hygienePath,
			],
			worktree,
		);
		// hygiene-ignore single-use -- Read the JUnit artifact before resolving the checkout head and parsing the report.
		const junitXml = existsSync(junitPath) ? readFileSync(junitPath, 'utf8') : null;
		// hygiene-ignore single-use -- Read the Hygiene artifact before resolving the checkout head and parsing the report.
		const hygiene = existsSync(hygienePath) ? (JSON.parse(readFileSync(hygienePath, 'utf8')) as unknown) : null;
		const headSha = git(worktree, ['rev-parse', 'HEAD']);
		const report = parseBuildReport({
			schemaVersion: 1,
			repository: repo,
			branch,
			headSha,
			completedAt: reqCompletedAt ?? new Date().toISOString(),
			conclusion: testStatus === 0 && hygieneStatus === 0 ? 'success' : 'failure',
			junitXml,
			quality: hygiene,
			history: null,
		});
		await (overrides.ingest ?? ingestBuildReport)(Number(repoRow.id), report, 'local', hygienePolicyBranch);
		// hygiene-ignore single-use -- Prepare the test summary before any report lines are emitted.
		const testCounts = report.tests ? `${report.tests.passed} passed, ${report.tests.failed} failed, ${report.tests.skipped} skipped` : 'JUnit report missing';
		// hygiene-ignore single-use -- Prepare the Hygiene summary before any report lines are emitted.
		const hygieneCounts = report.quality
			? `${report.quality.clean}/${report.quality.enabled} clean checks, ${report.quality.findings} findings, ${report.quality.total} total checks`
			: 'Terra Hygiene report missing';
		(overrides.log ?? console.info)(`Imported local report for ${repo} (${branch}) at ${headSha.slice(0, 9)}.`);
		(overrides.log ?? console.info)(`Terra Hygiene policy: ${hygienePolicyBranch} branch configuration${hygienePolicyBranch === branch ? '' : ' (the target branch has no config/hygiene.json)'}.`);
		(overrides.log ?? console.info)(`Tests: ${testCounts}; command exit ${testStatus}.`);
		(overrides.log ?? console.info)(`Hygiene: ${hygieneCounts}; command exit ${hygieneStatus}.`);
	} finally {
		try {
			git(checkout, ['worktree', 'remove', '--force', worktree]);
		} catch {
			/* Worktree creation may have failed. */
		}
		rmSync(tmpRoot, { recursive: true, force: true });
	}
}

// @terra-test-source hygiene.import-local-build-report.cli-error
/**
 * Reports a known CLI failure without exposing unknown error objects.
 *
 * @param err Error thrown by the importer.
 */
export function handleCliErr(err: unknown): void {
	console.error(err instanceof Error ? err.message : 'Local report import failed.');
	process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) void main().catch(handleCliErr);
