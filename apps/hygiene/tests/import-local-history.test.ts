/** Tests the local history importer without connecting to Neon or another repository. */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { handleCliError, main } from "../scripts/import-local-history.js";
import { db } from "../src/lib/server/db.js";
import { ingestHistoryReport } from "../src/lib/server/ingest.js";

const history = {
  schemaVersion: 1,
  mode: "snapshot",
  repository: "terra-symposium/standards",
  branch: "main",
  headSha: "a".repeat(40),
  baseSha: null,
  generatedAt: "2026-12-04T00:00:00.000Z",
  commits: [
    {
      sha: "a".repeat(40),
      authorDate: "2026-12-03T00:00:00.000Z",
      additions: 4,
      deletions: 1,
      sourceLines: 18,
    },
  ],
} as const;

// @terra-test-id hygiene.import-local-history.validation
test("local history import validates CLI options and repository origin before database access", async () => {
  const checkout = createCheckout();
  try {
    let opened = false;
    const overrides = {
      db: (() => {
        opened = true;
        throw new Error("database should not open");
      }) as unknown as typeof db,
      localEnvPath: join(checkout.root, "absent.env"),
    };
    await assert.rejects(
      main(
        [
          "--repository",
          "bad",
          "--checkout",
          checkout.root,
          "--branch",
          "main",
        ],
        overrides,
      ),
      /owner\/name format/u,
    );
    await assert.rejects(
      main(
        [
          "--repository",
          "terra-symposium/other",
          "--checkout",
          checkout.root,
          "--branch",
          "main",
        ],
        overrides,
      ),
      /origin does not match/u,
    );
    assert.equal(opened, false);
  } finally {
    rmSync(checkout.parent, { recursive: true, force: true });
  }
});

// @terra-test-id hygiene.import-local-history.success
test("local history import ingests a validated snapshot from a detached worktree and removes it", async () => {
  const checkout = createCheckout();
  try {
    const ingested: unknown[][] = [];
    const statements: string[] = [];
    const logs: string[] = [];
    const sql = async (parts: TemplateStringsArray, ...values: unknown[]) => {
      const statement = parts.join("?");
      statements.push(statement);
      if (statement.includes("FROM repositories")) return [{ id: 12 }];
      if (statement.includes("FROM branches")) {
        assert.deepEqual(values, [12, "main"]);
        return [{ name: "main" }];
      }
      throw new Error(`Unexpected SQL: ${statement}`);
    };
    await main(argsFor(checkout.root), {
      db: (() => sql) as unknown as typeof db,
      createReport: (root, options) => {
        assert.notEqual(root, checkout.root);
        assert.equal(options.repository, "terra-symposium/standards");
        assert.equal(options.branch, "main");
        return history;
      },
      ingest: (async (...values: unknown[]) => {
        ingested.push(values);
      }) as typeof ingestHistoryReport,
      localEnvPath: join(checkout.root, "absent.env"),
      log: (message) => logs.push(message),
    });

    assert.equal(statements.length, 2);
    assert.equal(ingested.length, 1);
    assert.equal(ingested[0]?.[0], 12);
    assert.deepEqual(ingested[0]?.[1], history);
    assert.match(
      logs[0] ?? "",
      /Imported 1 commits for terra-symposium\/standards \(main\)/u,
    );
    assert.deepEqual(
      git(checkout.root, ["worktree", "list", "--porcelain"])
        .split("\n")
        .filter((line) => line.startsWith("worktree ")),
      [`worktree ${realpathSync(checkout.root)}`],
    );
  } finally {
    rmSync(checkout.parent, { recursive: true, force: true });
  }
});

// @terra-test-id hygiene.import-local-history.cleanup
test("local history import removes its temporary worktree when report generation fails", async () => {
  const checkout = createCheckout();
  try {
    const sql = async (parts: TemplateStringsArray) =>
      parts.join("?").includes("FROM repositories")
        ? [{ id: 12 }]
        : [{ name: "main" }];
    await assert.rejects(
      main(argsFor(checkout.root), {
        db: (() => sql) as unknown as typeof db,
        createReport: () => {
          throw new Error("report failed");
        },
        localEnvPath: join(checkout.root, "absent.env"),
        log: () => {},
      }),
      /report failed/u,
    );
    assert.deepEqual(
      git(checkout.root, ["worktree", "list", "--porcelain"])
        .split("\n")
        .filter((line) => line.startsWith("worktree ")),
      [`worktree ${realpathSync(checkout.root)}`],
    );
  } finally {
    rmSync(checkout.parent, { recursive: true, force: true });
  }
});

// @terra-test-id hygiene.import-local-history.cli-error
test("local history CLI error handler sanitizes unknown errors and sets a failing status", () => {
  const originalError = console.error;
  const originalExitCode = process.exitCode;
  const messages: unknown[] = [];
  console.error = (message) => messages.push(message);
  try {
    process.exitCode = 0;
    handleCliError("secret detail");
    assert.deepEqual(messages, ["Local history import failed."]);
    assert.equal(process.exitCode, 1);
  } finally {
    console.error = originalError;
    process.exitCode = originalExitCode;
  }
});

function createCheckout(): { parent: string; root: string } {
  const parent = mkdtempSync(join(tmpdir(), "standards-history-import-"));
  const root = join(parent, "standards");
  execFileSync("git", ["init", "-q", root]);
  execFileSync(
    "git",
    [
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "--allow-empty",
      "-m",
      "initial",
    ],
    { cwd: root },
  );
  execFileSync(
    "git",
    [
      "remote",
      "add",
      "origin",
      "https://github.com/Terra-Symposium/standards.git",
    ],
    { cwd: root },
  );
  return { parent, root };
}

function argsFor(checkout: string): string[] {
  return [
    "--repository",
    "terra-symposium/standards",
    "--checkout",
    checkout,
    "--branch",
    "main",
  ];
}

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}
