/**
 * apps/hygiene/tests/migrations.test.ts
 * Executes the dashboard's ordered SQL migrations in an isolated PostgreSQL-compatible database.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import test from "node:test";

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

test("dashboard migrations create the current schema, defaults, and constraints", async () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const database = new PGlite();
  try {
    const migrationDirectory = join(root, "migrations");
    const initial = await readFile(
      join(migrationDirectory, "001_initial.sql"),
      "utf8",
    );
    await database.exec(initial);

    const tables = await database.query<{ tablename: string }>(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename",
    );
    assert.deepEqual(
      tables.rows.map(({ tablename }) => tablename),
      [
        "blob_lines",
        "branches",
        "commit_queue",
        "commits",
        "deliveries",
        "repositories",
        "runs",
        "sessions",
      ],
    );

    await database.exec(`
			ALTER TABLE branches ADD COLUMN backfill_cursor text;
			ALTER TABLE branches ADD COLUMN backfill_total integer;
			ALTER TABLE branches ADD COLUMN backfill_head text;
			ALTER TABLE branches ADD COLUMN backfill_status text;
			ALTER TABLE branches ADD COLUMN date_refresh_cursor text;
			ALTER TABLE branches ADD COLUMN date_refresh_status text;
		`);
    await database.exec(
      await readFile(
        join(migrationDirectory, "003_local_history_reports.sql"),
        "utf8",
      ),
    );
    await database.exec(
      await readFile(
        join(migrationDirectory, "004_build_report_tokens.sql"),
        "utf8",
      ),
    );
    await database.exec(
      await readFile(join(migrationDirectory, "005_run_source.sql"), "utf8"),
    );
    await database.exec(
      await readFile(
        join(migrationDirectory, "006_quality_policy_source.sql"),
        "utf8",
      ),
    );

    const branchColumns = await database.query<{ column_name: string }>(
      "SELECT column_name FROM information_schema.columns WHERE table_name = 'branches' ORDER BY column_name",
    );
    const branchNames = branchColumns.rows.map(
      ({ column_name }) => column_name,
    );
    assert.ok(branchNames.includes("history_head"));
    assert.ok(branchNames.includes("history_status"));
    for (const retired of [
      "backfill_cursor",
      "backfill_total",
      "backfill_head",
      "backfill_status",
      "date_refresh_cursor",
      "date_refresh_status",
    ])
      assert.ok(
        !branchNames.includes(retired),
        `${retired} should be removed by migration 003`,
      );

    await database.exec(`
			INSERT INTO repositories (id, installation_id, owner, name, private) VALUES (1, 10, 'terra', 'standards', false);
			INSERT INTO branches (repository_id, name) VALUES (1, 'main');
			INSERT INTO runs (repository_id, branch, run_id, run_attempt, head_sha, completed_at, conclusion)
			VALUES (1, 'main', 100, 1, 'abc', now(), 'success');
		`);
    const defaults = await database.query<{
      active: boolean;
      enabled: boolean;
      history_status: string;
      run_source: string;
    }>(
      `SELECT r.active, b.enabled, b.history_status, run.run_source
			 FROM repositories r JOIN branches b ON b.repository_id = r.id
			 JOIN runs run ON run.repository_id = r.id`,
    );
    assert.deepEqual(defaults.rows[0], {
      active: true,
      enabled: true,
      history_status: "pending",
      run_source: "github-actions",
    });

    const repositoryColumns = await database.query<{ column_name: string }>(
      "SELECT column_name FROM information_schema.columns WHERE table_name = 'repositories'",
    );
    assert.ok(
      repositoryColumns.rows.some(
        ({ column_name }) => column_name === "report_token_hash",
      ),
    );
    const runColumns = await database.query<{ column_name: string }>(
      "SELECT column_name FROM information_schema.columns WHERE table_name = 'runs'",
    );
    assert.ok(
      runColumns.rows.some(
        ({ column_name }) => column_name === "quality_policy_branch",
      ),
    );
    await assert.rejects(
      database.exec(
        `UPDATE runs SET run_source = 'unknown' WHERE run_id = 100`,
      ),
      /check constraint/i,
    );
    await database.exec(`
			INSERT INTO history_reports (repository_id, run_id, run_attempt, branch, mode, head_sha)
			VALUES (1, 100, 1, 'main', 'snapshot', 'abc');
		`);
    await assert.rejects(
      database.exec(
        `UPDATE history_reports SET mode = 'unknown' WHERE run_id = 100`,
      ),
      /check constraint/i,
    );

    await database.exec(`DELETE FROM repositories WHERE id = 1`);
    const cascade = await database.query<{ branches: number; runs: number }>(
      `SELECT
				(SELECT count(*)::int FROM branches WHERE repository_id = 1) AS branches,
				(SELECT count(*)::int FROM runs WHERE repository_id = 1) AS runs`,
    );
    assert.deepEqual(cascade.rows[0], { branches: 0, runs: 0 });

    for (const name of [
      "001_initial.sql",
      "003_local_history_reports.sql",
      "004_build_report_tokens.sql",
      "005_run_source.sql",
      "006_quality_policy_source.sql",
    ])
      await database.exec(
        await readFile(join(migrationDirectory, name), "utf8"),
      );
  } finally {
    await database.close();
  }
});
