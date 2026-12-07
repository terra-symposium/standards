import assert from "node:assert/strict";
import test from "node:test";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validCoveragePlan } from "../src/index.mjs";

// @terra-test-id testing.coverage.expect-assertion
test("coverage accepts a direct expect matcher in a linked test callback", () => {
  const root = mkdtempSync(join(tmpdir(), "standards-coverage-expect-"));
  try {
    mkdirSync(join(root, "src"), { recursive: true });
    mkdirSync(join(root, "tests"), { recursive: true });
    writeFileSync(
      join(root, "src/account.ts"),
      "// @terra-test-source account.create\nexport function createAccount() { return { id: 1 }; }\n",
    );
    writeFileSync(
      join(root, "tests/account.test.ts"),
      "// @terra-test-id account.create.expected\ntest('creates an account', () => expect(createAccount()).toEqual({ id: 1 }));\n",
    );
    assert.doesNotThrow(() =>
      validCoveragePlan(
        {
          version: 1,
          sources: ["src/**/*.ts"],
          items: [
            {
              id: "account.create",
              source: "src/account.ts",
              kind: "behavior",
              tests: [
                {
                  id: "account.create.expected",
                  file: "tests/account.test.ts",
                },
              ],
            },
          ],
        },
        root,
      ),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// @terra-test-id testing.coverage.nested-executed-callback-assertions
test("coverage follows assertions through awaited local fixture callbacks and ignores detached callbacks", () => {
  const root = mkdtempSync(
    join(tmpdir(), "standards-coverage-nested-callback-"),
  );
  try {
    mkdirSync(join(root, "src"), { recursive: true });
    mkdirSync(join(root, "tests"), { recursive: true });
    writeFileSync(
      join(root, "src/account.ts"),
      "// @terra-test-source account.create\nexport function createAccount() { return true; }\n",
    );
    const planFor = (file) => ({
      version: 1,
      sources: ["src/**/*.ts"],
      items: [
        {
          id: "account.create",
          source: "src/account.ts",
          kind: "behavior",
          tests: [{ id: "account.create.expected", file }],
        },
      ],
    });
    writeFileSync(
      join(root, "tests/account.test.ts"),
      `import assert from 'node:assert/strict';
async function withClaimFixture(members, run) { await run(members); }
function withVerifiedUser(userId, run) { return run().finally(() => userId); }
async function ignoreCallback(run) { return Promise.resolve(run); }
function runSynchronously(run) { run(); }
// @terra-test-id account.create.expected
test('executes the claimed behavior inside its fixtures', async () => {
  await withVerifiedUser('teacher', () => withClaimFixture([], async () => {
    assert.equal(createAccount(), true);
  }));
});
// @terra-test-id account.create.detached
test('does not count a callback the helper ignores', async () => {
  await ignoreCallback(async () => assert.equal(createAccount(), true));
});
// @terra-test-id account.create.sync
test('counts a synchronously invoked callback', () => {
  runSynchronously(() => assert.equal(createAccount(), true));
});
`,
    );
    assert.doesNotThrow(() =>
      validCoveragePlan(planFor("tests/account.test.ts"), root),
    );
    assert.throws(
      () =>
        validCoveragePlan(
          {
            ...planFor("tests/account.test.ts"),
            items: [
              {
                ...planFor("tests/account.test.ts").items[0],
                tests: [
                  {
                    id: "account.create.detached",
                    file: "tests/account.test.ts",
                  },
                ],
              },
            ],
          },
          root,
        ),
      /must mark a test\(\) or it\(\) case with an assertion/u,
    );
    assert.doesNotThrow(() =>
      validCoveragePlan(
        {
          ...planFor("tests/account.test.ts"),
          items: [
            {
              ...planFor("tests/account.test.ts").items[0],
              tests: [
                { id: "account.create.sync", file: "tests/account.test.ts" },
              ],
            },
          ],
        },
        root,
      ),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// @terra-test-id testing.coverage.rejects-test-path-traversal
test("coverage rejects test references that escape tests by traversal or symlink", () => {
  const root = mkdtempSync(join(tmpdir(), "standards-coverage-test-path-"));
  try {
    mkdirSync(join(root, "src"), { recursive: true });
    mkdirSync(join(root, "tests"), { recursive: true });
    writeFileSync(
      join(root, "src/account.ts"),
      "// @terra-test-source account.create\nexport function createAccount() { return { id: 1 }; }\n// @terra-test-source account.label\nexport function accountLabel() { return 'account'; }\n",
    );
    writeFileSync(
      join(root, "src/outside.test.mjs"),
      "// @terra-test-id account.create.outside\ntest('outside tests', () => assert.ok(true));\n",
    );
    symlinkSync("../src/outside.test.mjs", join(root, "tests/linked.test.mjs"));

    const planFor = (file) => ({
      version: 1,
      sources: ["src/**/*.ts"],
      items: [
        {
          id: "account.create",
          source: "src/account.ts",
          kind: "behavior",
          tests: [{ id: "account.create.outside", file }],
        },
      ],
    });

    assert.throws(
      () => validCoveragePlan(planFor("tests/../src/outside.test.mjs"), root),
      /must reference a file under tests/u,
    );
    assert.throws(
      () => validCoveragePlan(planFor("tests/linked.test.mjs"), root),
      /must resolve to a file under tests/u,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// @terra-test-id testing.coverage.normalizes-windows-paths
test("coverage normalizes Windows separators in source scopes and behavior paths", () => {
  const root = mkdtempSync(join(tmpdir(), "standards-coverage-windows-paths-"));
  try {
    mkdirSync(join(root, "src"), { recursive: true });
    mkdirSync(join(root, "tests"), { recursive: true });
    writeFileSync(
      join(root, "src/account.ts"),
      "// @terra-test-source account.create\nexport function createAccount() { return { id: 1 }; }\n// @terra-test-source account.label\nexport function accountLabel() { return 'account'; }\n",
    );
    writeFileSync(
      join(root, "tests/account.test.ts"),
      "// @terra-test-id account.expected\ntest('creates an account and its label', () => { expect(createAccount()).toEqual({ id: 1 }); expect(accountLabel()).toBe('account'); });\n",
    );

    assert.doesNotThrow(() =>
      validCoveragePlan(
        {
          version: 1,
          sources: ["src\\**\\*.ts"],
          items: [
            {
              id: "account.create",
              source: "src\\account.ts",
              kind: "behavior",
              tests: [
                { id: "account.expected", file: "tests/account.test.ts" },
              ],
            },
            {
              id: "account.label",
              source: "src/account.ts",
              kind: "behavior",
              tests: [
                { id: "account.expected", file: "tests\\account.test.ts" },
              ],
            },
          ],
        },
        root,
      ),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
