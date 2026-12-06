/**
 * apps/hygiene/tests/repo.test.ts
 * Exercises branch tracking and repository history responses without Neon or GitHub.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { createHandler } from "../netlify/functions/repo.mts";
import type { db } from "../src/lib/server/db.js";
import { score } from "../src/lib/server/metrics.js";

const user = { github_user_id: 7, github_login: "kai", access_token: "access" };

function database(respond: (query: string, values: unknown[]) => unknown[]) {
  const calls: { query: string; values: unknown[] }[] = [];
  const sql = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.join("?");
    calls.push({ query, values });
    return Promise.resolve(respond(query, values));
  };
  return { db: (() => sql) as unknown as typeof db, calls };
}

const repo = {
  id: 3,
  owner: "terra",
  name: "docs",
  private: false,
  installation_id: 10,
};

// @terra-test-id hygiene.repo.authorization
test("repository route rejects anonymous, invalid, inaccessible, and untracked requests", async () => {
  const state = database((query) =>
    query.includes("SELECT id") ? [repo] : [],
  );
  const base = { db: state.db, canReadRepo: async () => true, score };
  assert.equal(
    (
      await createHandler({ ...base, session: async () => null })(
        new Request("https://app.test/api/repo?id=3"),
      )
    ).status,
    401,
  );
  assert.equal(
    (
      await createHandler({ ...base, session: async () => user })(
        new Request("https://app.test/api/repo?id=0"),
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await createHandler({
        ...base,
        session: async () => user,
        canReadRepo: async () => false,
      })(new Request("https://app.test/api/repo?id=3"))
    ).status,
    404,
  );
  assert.equal(
    (
      await createHandler({ ...base, session: async () => user })(
        new Request("https://app.test/api/repo?id=3"),
      )
    ).status,
    404,
  );
});

// @terra-test-id hygiene.repo.branch-tracking
test("repository route updates only safe branch names with an origin-bound POST", async () => {
  const previousOrigin = process.env.APP_ORIGIN;
  process.env.APP_ORIGIN = "https://app.test";
  try {
    const state = database((query) =>
      query.includes("SELECT id") ? [repo] : [],
    );
    const handler = createHandler({
      session: async () => user,
      db: state.db,
      canReadRepo: async () => true,
      score,
    });
    const post = (body: unknown, origin = "https://app.test") =>
      handler(
        new Request("https://app.test/api/repo?id=3", {
          method: "POST",
          headers: { origin, "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      );
    assert.equal(
      (await post({ branch: "main", enabled: true }, "https://evil.test"))
        .status,
      403,
    );
    assert.equal(
      (await post({ branch: "../secret", enabled: true })).status,
      400,
    );
    assert.equal((await post({ branch: "main", enabled: "yes" })).status, 400);
    assert.deepEqual(
      await (await post({ branch: "release/2026", enabled: false })).json(),
      { ok: true },
    );
    const write = state.calls.at(-1)!;
    assert.match(write.query, /INSERT INTO branches/u);
    assert.deepEqual(write.values, [3, "release/2026", false]);
  } finally {
    if (previousOrigin === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = previousOrigin;
  }
});

// @terra-test-id hygiene.repo.history-pagination
test("repository route returns selected branch history and clamps commit pagination", async () => {
  const state = database((query) => {
    if (query.includes("SELECT id")) return [repo];
    if (query.includes("SELECT name, enabled"))
      return [
        {
          name: "main",
          enabled: true,
          history_status: "complete",
          history_count: 50,
        },
      ];
    if (query.includes("SELECT run_id"))
      return [
        {
          run_id: 11,
          run_attempt: 1,
          tests_passed: 9,
          tests_failed: 1,
          tests_skipped: 0,
          checks_total: 2,
          checks_enabled: 2,
          checks_clean: 2,
          quality_findings: 0,
        },
      ];
    if (query.includes("SELECT count(*)")) return [{ total: 50 }];
    if (query.includes("SELECT position, sha"))
      return [{ position: 26, sha: "sha-26" }];
    if (query.includes("SELECT position, committed_at"))
      return [{ position: 1, committed_at: "2026-01-01", source_lines: 4 }];
    return [];
  });
  const handler = createHandler({
    session: async () => user,
    db: state.db,
    canReadRepo: async () => true,
    score,
  });
  const response = await handler(
    new Request("https://app.test/api/repo?id=3&branch=main&commitPage=99"),
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  const result = (await response.json()) as {
    repository: unknown;
    commitPage: number;
    commitPageSize: number;
    commitTotal: number;
    commits: unknown[];
    latestCommit: unknown;
    runs: { metrics: unknown }[];
  };
  assert.deepEqual(result.repository, {
    id: 3,
    owner: "terra",
    name: "docs",
    private: false,
  });
  assert.equal(result.commitPage, 2);
  assert.equal(result.commitPageSize, 25);
  assert.equal(result.commitTotal, 50);
  assert.equal(result.commits.length, 1);
  assert.deepEqual(result.latestCommit, { position: 26, sha: "sha-26" });
  assert.deepEqual(result.runs[0].metrics, {
    tests: { passed: 9, failed: 1, skipped: 0 },
    quality: { total: 2, enabled: 2, clean: 2, findings: 0 },
    testRate: 0.9,
    qualityRate: 1,
    score: 95,
  });
  assert.ok(state.calls.some((call) => call.query.includes("OFFSET")));
});
