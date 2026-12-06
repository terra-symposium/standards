/**
 * apps/hygiene/tests/migrate.test.ts
 * Exercises migration ordering, parsing, and execution against isolated PGlite.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import test from "node:test";
import {
  applySqlMigrations,
  main,
  orderSqlMigrations,
  splitMigrationStatements,
} from "../scripts/migrate.js";

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

// @terra-test-id hygiene.migrations.order-and-split
test("migration filenames are filtered and sorted, and statement splitting drops blanks", () => {
  assert.deepEqual(
    orderSqlMigrations(["002.sql", "readme.md", "001.sql", "ignored.SQL"]),
    ["001.sql", "002.sql"],
  );
  assert.deepEqual(
    splitMigrationStatements(
      "  CREATE TABLE a(id int);\n\n INSERT INTO a VALUES (1); ; ",
    ),
    ["CREATE TABLE a(id int)", "INSERT INTO a VALUES (1)"],
  );
});

// @terra-test-id hygiene.migrations.apply-files
test("migration execution applies ordered fixture files in statement order to isolated PGlite", async () => {
  const root = mkdtempSync(join(tmpdir(), "standards-migrations-"));
  const directory = join(root, "migrations");
  mkdirSync(directory);
  writeFileSync(join(directory, "002.sql"), "INSERT INTO ledger VALUES (2);");
  writeFileSync(
    join(directory, "001.sql"),
    "CREATE TABLE ledger (id integer); INSERT INTO ledger VALUES (1);",
  );
  const database = new PGlite();
  try {
    const count = await applySqlMigrations(
      orderSqlMigrations(["002.sql", "001.sql"]),
      pathToFileURL(`${directory}/`),
      (file, encoding) => readFileSync(file, encoding),
      (statement) => database.exec(statement),
    );
    assert.equal(count, 3);
    assert.deepEqual(
      (await database.query("SELECT id FROM ledger ORDER BY id")).rows,
      [{ id: 1 }, { id: 2 }],
    );
  } finally {
    await database.close();
    rmSync(root, { recursive: true, force: true });
  }
});

// @terra-test-id hygiene.migrations.main-url-guard
test("migration main rejects a missing direct URL before listing files or connecting", async () => {
  let listed = false;
  let connected = false;
  await assert.rejects(
    main({
      env: {},
      directory: new URL("file:///unused/"),
      listFiles: () => {
        listed = true;
        return [];
      },
      readFile: () => "",
      connect: () => {
        connected = true;
        return { query: async () => undefined };
      },
      log: () => undefined,
    }),
    /A direct database URL is required/u,
  );
  assert.equal(listed, false);
  assert.equal(connected, false);
});

// @terra-test-id hygiene.migrations.main-applies
test("migration main selects the first configured direct URL and logs applied totals", async () => {
  const calls: string[] = [];
  const logs: string[] = [];
  const count = await main({
    env: {
      DATABASE_URL_UNPOOLED: "postgres://direct",
      NETLIFY_DATABASE_URL: "postgres://fallback",
    },
    directory: new URL("file:///migrations/"),
    listFiles: () => ["002.sql", "README.md", "001.sql"],
    readFile: (file) =>
      file.pathname.endsWith("001.sql") ? "SELECT 1; SELECT 2;" : "SELECT 3;",
    connect: (url) => {
      assert.equal(url, "postgres://direct");
      return { query: async (statement) => calls.push(statement) };
    },
    log: (message) => logs.push(message),
  });
  assert.equal(count, 3);
  assert.deepEqual(calls, ["SELECT 1", "SELECT 2", "SELECT 3"]);
  assert.deepEqual(logs, ["Applied 3 schema statements from 2 migrations."]);
});
