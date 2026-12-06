import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  DEFAULT_LOAD_BUDGET,
  gradeLoad,
  gradeLoadMeasurement,
  loadGradeCounts,
  loadTestId,
  normLoadTestingCfg,
  readLoadTestingCfg,
  timeLoadOp,
  validLoadBudgetOverride,
} from "../dist/lib/load-testing.js";

// @terra-test-id reporting.load-testing.normalize-precedence
test("normalization applies option precedence and merges named budgets", () => {
  const normalized = normLoadTestingCfg(
    {
      defaultBudget: { warnMs: 1000, failMs: 4000 },
      testBudgets: {
        alpha: { warnMs: 1500, failMs: 5000 },
        retained: { warnMs: 2000 },
      },
      operationBudgets: { save: { warnMs: 2500, failMs: 7000 } },
    },
    {
      enabled: false,
      defaultBudget: { warnMs: 1200 },
      testBudgets: {
        alpha: { failMs: 6000 },
        added: { warnMs: 1700, failMs: 6200 },
      },
    },
  );
  assert.deepEqual(normalized, {
    enabled: false,
    defaultBudget: { warnMs: 1200, failMs: 4000 },
    testBudgets: {
      alpha: { warnMs: 1500, failMs: 6000 },
      retained: { warnMs: 2000 },
      added: { warnMs: 1700, failMs: 6200 },
    },
    operationBudgets: { save: { warnMs: 2500, failMs: 7000 } },
  });
  assert.deepEqual(normLoadTestingCfg(), {
    enabled: true,
    defaultBudget: DEFAULT_LOAD_BUDGET,
    testBudgets: {},
    operationBudgets: {},
  });
});

// @terra-test-id reporting.load-testing.validation
test("budget validation rejects malformed records, thresholds, maps, and enable flags", () => {
  assert.throws(() => validLoadBudgetOverride(null), /must be an object/u);
  assert.throws(
    () => validLoadBudgetOverride({ warnMs: -1 }),
    /finite non-negative/u,
  );
  assert.throws(
    () => validLoadBudgetOverride({ warnMs: 5, failMs: 5 }),
    /greater than warnMs/u,
  );
  assert.throws(
    () => normLoadTestingCfg({ testBudgets: [] }),
    /must be an object keyed/u,
  );
  assert.throws(
    () =>
      normLoadTestingCfg({ testBudgets: { bad: { warnMs: 8, failMs: 7 } } }),
    /greater than warnMs/u,
  );
  assert.throws(
    () => normLoadTestingCfg({ enabled: "yes" }),
    /enabled must be a boolean/u,
  );
});

// @terra-test-id reporting.load-testing.read-config
test("configuration reader uses explicit files and the repository config fallback", async () => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "reporting-load-config-"),
  );
  const previous = process.cwd();
  try {
    await fs.mkdir(path.join(root, "config"));
    await fs.writeFile(
      path.join(root, "config/quality.json"),
      JSON.stringify({
        root: "workspace",
        loadTesting: {
          enabled: false,
          defaultBudget: { warnMs: 500, failMs: 900 },
        },
      }),
    );
    process.chdir(root);
    assert.deepEqual(readLoadTestingCfg(), {
      enabled: false,
      defaultBudget: { warnMs: 500, failMs: 900 },
      testBudgets: {},
      operationBudgets: {},
      root: path.join(await fs.realpath(root), "config/workspace"),
    });
    assert.equal(
      readLoadTestingCfg(path.join(root, "missing.json")).enabled,
      true,
    );
    const malformed = path.join(root, "malformed.json");
    await fs.writeFile(malformed, "{");
    assert.throws(
      () => readLoadTestingCfg(malformed),
      /Could not read load testing settings/u,
    );
    const wrongShape = path.join(root, "shape.json");
    await fs.writeFile(wrongShape, "[]");
    assert.throws(
      () => readLoadTestingCfg(wrongShape),
      /must contain a JSON object/u,
    );
    const wrongLoad = path.join(root, "load.json");
    await fs.writeFile(wrongLoad, JSON.stringify({ loadTesting: [] }));
    assert.throws(
      () => readLoadTestingCfg(wrongLoad),
      /loadTesting.*must be an object/u,
    );
    const wrongEnabled = path.join(root, "enabled.json");
    await fs.writeFile(
      wrongEnabled,
      JSON.stringify({ loadTesting: { enabled: 1 } }),
    );
    assert.throws(
      () => readLoadTestingCfg(wrongEnabled),
      /enabled.*must be a boolean/u,
    );
  } finally {
    process.chdir(previous);
    await fs.rm(root, { recursive: true, force: true });
  }
});

// @terra-test-id reporting.load-testing.test-identity
test("load test identity normalizes absolute paths and preserves the complete title path", () => {
  assert.equal(
    loadTestId("/repo/tests/site.spec.ts", ["site", "loads home"], "/repo"),
    "tests/site.spec.ts::site › loads home",
  );
  assert.equal(
    loadTestId("tests/a.test.ts", ["case"], "/repo"),
    "tests/a.test.ts::case",
  );
});

// @terra-test-id reporting.load-testing.grade-boundaries
test("load grades honor exact thresholds and reject invalid durations", () => {
  assert.equal(gradeLoad(2000, DEFAULT_LOAD_BUDGET), "pass");
  assert.equal(gradeLoad(2001, DEFAULT_LOAD_BUDGET), "warning");
  assert.equal(gradeLoad(5000, DEFAULT_LOAD_BUDGET), "warning");
  assert.equal(gradeLoad(5001, DEFAULT_LOAD_BUDGET), "fail");
  assert.throws(
    () => gradeLoad(-1, DEFAULT_LOAD_BUDGET),
    /finite non-negative/u,
  );
  assert.throws(
    () => gradeLoad(Number.POSITIVE_INFINITY, DEFAULT_LOAD_BUDGET),
    /finite non-negative/u,
  );
});

// @terra-test-id reporting.load-testing.measurement-precedence
test("measurement grading applies direct, test, configured, and default budgets in order", () => {
  const cfg = normLoadTestingCfg({
    defaultBudget: { warnMs: 100, failMs: 500 },
    testBudgets: { "test-id": { warnMs: 200, failMs: 600 } },
    operationBudgets: { save: { warnMs: 300, failMs: 700 } },
  });
  assert.deepEqual(
    gradeLoadMeasurement(
      { name: "case", kind: "test", durationMs: 250 },
      cfg,
      "test-id",
      { warnMs: 150 },
    ).budget,
    { warnMs: 150, failMs: 600 },
  );
  assert.deepEqual(
    gradeLoadMeasurement(
      {
        name: "case",
        kind: "test",
        durationMs: 250,
        budget: { warnMs: 80, failMs: 400 },
      },
      cfg,
      "test-id",
      { warnMs: 150 },
    ).budget,
    { warnMs: 80, failMs: 400 },
  );
  assert.deepEqual(
    gradeLoadMeasurement(
      { name: "save", kind: "operation", durationMs: 350 },
      cfg,
      "test-id",
      { warnMs: 50 },
    ).budget,
    { warnMs: 300, failMs: 700 },
  );
  assert.deepEqual(
    gradeLoadMeasurement(
      { name: "other", kind: "operation", durationMs: 50 },
      cfg,
      "test-id",
    ).budget,
    cfg.defaultBudget,
  );
  assert.throws(
    () =>
      gradeLoadMeasurement(
        { name: "case", kind: "test", durationMs: 1, budget: { failMs: 1 } },
        cfg,
        "test-id",
      ),
    /greater than warnMs/u,
  );
});

// @terra-test-id reporting.load-testing.grade-counts
test("load grade counts include zero categories and handle an empty inventory", () => {
  assert.deepEqual(loadGradeCounts([]), { fail: 0, pass: 0, warning: 0 });
  assert.deepEqual(
    loadGradeCounts([
      { grade: "pass" },
      { grade: "fail" },
      { grade: "pass" },
      { grade: "warning" },
    ]),
    { fail: 1, pass: 2, warning: 1 },
  );
});

// @terra-test-id reporting.load-testing.time-operation
test("operation timing records returned values, errors, and validated budgets", async () => {
  const records = [];
  assert.equal(
    await timeLoadOp(
      "cache read",
      () => 42,
      (value) => records.push(value),
      { warnMs: 1, failMs: 4 },
    ),
    42,
  );
  assert.equal(records[0].name, "cache read");
  assert.equal(records[0].kind, "operation");
  assert.ok(records[0].durationMs >= 0);
  assert.deepEqual(records[0].budget, { warnMs: 1, failMs: 4 });
  await assert.rejects(
    () =>
      timeLoadOp(
        "failed read",
        () => Promise.reject(new Error("read failed")),
        (value) => records.push(value),
      ),
    /read failed/u,
  );
  assert.equal(records[1].name, "failed read");
  assert.equal(records[1].kind, "operation");
  assert.ok(records[1].durationMs >= 0);
  await assert.rejects(
    () =>
      timeLoadOp(
        " ",
        () => 1,
        () => undefined,
      ),
    /named load measurement is required/u,
  );
  await assert.rejects(
    () =>
      timeLoadOp(
        "bad budget",
        () => 1,
        () => undefined,
        { warnMs: 5, failMs: 4 },
      ),
    /greater than warnMs/u,
  );
});
