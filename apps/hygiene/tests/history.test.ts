/**
 * apps/hygiene/tests/history.test.ts
 * Verify report parsing and history branch selection as pure contracts.
 */

import assert from "node:assert/strict";
import test from "node:test";
import {
  parseBuildReport,
  parseHistoryReport,
  reportTgtsTrackedBranch,
} from "../src/lib/server/history.js";

const head = "a".repeat(40);
const snapshot = {
  schemaVersion: 1,
  mode: "snapshot",
  repository: "Owner/Repo",
  branch: "main",
  headSha: head,
  baseSha: null,
  generatedAt: "2026-12-01T12:00:00.000Z",
  commits: [
    {
      sha: head,
      authorDate: "2026-12-01T11:00:00.000Z",
      additions: 3,
      deletions: 1,
      sourceLines: 20,
      ignored: "discard",
    },
  ],
};

// @terra-test-id hygiene.history.parse-snapshot-normalization
test("history snapshots retain validated fields and normalize each commit projection", () => {
  assert.deepEqual(parseHistoryReport(snapshot), {
    schemaVersion: 1,
    mode: "snapshot",
    repository: "Owner/Repo",
    branch: "main",
    headSha: head,
    baseSha: null,
    generatedAt: "2026-12-01T12:00:00.000Z",
    commits: [
      {
        sha: head,
        authorDate: "2026-12-01T11:00:00.000Z",
        additions: 3,
        deletions: 1,
        sourceLines: 20,
      },
    ],
  });
});

// @terra-test-id hygiene.history.parse-history-boundaries
test("history parser rejects invalid metadata, duplicate commits, and invalid snapshot or delta boundaries", () => {
  for (const [input, message] of [
    [null, /Invalid history report/u],
    [{ ...snapshot, schemaVersion: 2 }, /Unsupported history report schema/u],
    [
      { ...snapshot, repository: "owner" },
      /Invalid history report repository/u,
    ],
    [{ ...snapshot, branch: "../main" }, /Invalid history report branch/u],
    [
      { ...snapshot, generatedAt: "not-a-date" },
      /Invalid history report timestamp/u,
    ],
    [{ ...snapshot, commits: [] }, /Snapshot report must include/u],
    [
      { ...snapshot, commits: [snapshot.commits[0], snapshot.commits[0]] },
      /duplicate history commit SHA/u,
    ],
    [{ ...snapshot, headSha: "b".repeat(40) }, /does not end at its head/u],
    [
      { ...snapshot, commits: [{ ...snapshot.commits[0], sourceLines: -1 }] },
      /Invalid history commit sourceLines/u,
    ],
  ]) {
    assert.throws(() => parseHistoryReport(input), message);
  }
  const emptyDelta = { ...snapshot, mode: "delta", baseSha: head, commits: [] };
  assert.deepEqual(parseHistoryReport(emptyDelta).commits, []);
  assert.throws(
    () => parseHistoryReport({ ...emptyDelta, baseSha: "b".repeat(40) }),
    /Empty delta/u,
  );
});

// @terra-test-id hygiene.history.parse-build-report
test("build parser drops raw artifacts and returns metric counts with normalized history", () => {
  const report = parseBuildReport({
    schemaVersion: 1,
    repository: "owner/repo",
    branch: "main",
    headSha: head,
    completedAt: "2026-12-01T12:00:00.000Z",
    conclusion: "failure",
    junitXml:
      '<testsuite tests="2"><testcase name="ok"/><testcase name="bad"><failure/></testcase></testsuite>',
    quality: {
      schemaVersion: 1,
      checks: [{ name: "lint", status: "findings", findings: 2 }],
    },
    history: snapshot,
  });
  assert.deepEqual(report, {
    schemaVersion: 1,
    repository: "owner/repo",
    branch: "main",
    headSha: head,
    completedAt: "2026-12-01T12:00:00.000Z",
    conclusion: "failure",
    tests: { passed: 1, failed: 1, skipped: 0 },
    quality: { total: 1, enabled: 1, clean: 0, findings: 2 },
    history: parseHistoryReport(snapshot),
  });
  assert.ok(!("junitXml" in report));
  assert.throws(
    () => parseBuildReport({ schemaVersion: 2 }),
    /Unsupported build report schema/u,
  );
  assert.throws(
    () => parseBuildReport({ schemaVersion: 1 }),
    /Invalid build report repository/u,
  );
  assert.throws(
    () =>
      parseBuildReport({
        schemaVersion: 1,
        repository: "owner/repo",
        branch: "main",
        headSha: head,
        completedAt: "2026-12-01T12:00:00.000Z",
        conclusion: "success",
        junitXml: 42,
        quality: null,
        history: null,
      }),
    /Invalid JUnit report/u,
  );
  assert.throws(
    () =>
      parseBuildReport({
        schemaVersion: 1,
        repository: "owner/repo",
        branch: "main",
        headSha: head,
        completedAt: "2026-12-01T12:00:00.000Z",
        conclusion: "success",
        junitXml: null,
        quality: null,
        history: { ...snapshot, branch: "development" },
      }),
    /does not match repository/u,
  );
});

// @terra-test-id hygiene.history.tracked-branch
test("history branch guard requires a matching repository and exact enabled branch", () => {
  const report = parseHistoryReport(snapshot);
  assert.equal(
    reportTgtsTrackedBranch(report, "OWNER/REPO", ["main", "development"]),
    true,
  );
  assert.equal(reportTgtsTrackedBranch(report, "owner/other", ["main"]), false);
  assert.equal(
    reportTgtsTrackedBranch(report, "owner/repo", ["development"]),
    false,
  );
  assert.equal(reportTgtsTrackedBranch(report, "owner/repo", ["MAIN"]), false);
});
