import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, URL } from "node:url";
import test from "node:test";

const cli = fileURLToPath(new URL("../src/cli.mjs", import.meta.url));

const fixture = () => {
  const root = mkdtempSync(join(tmpdir(), "terra-testing-cli-"));
  mkdirSync(join(root, "tests"), { recursive: true });
  mkdirSync(join(root, "config"), { recursive: true });
  writeFileSync(join(root, "tests/one.test.mjs"), "export {};\n");
  return root;
};

// @terra-test-id testing.cli.validate-ownership
test("validate checks test ownership without executing suite commands", () => {
  const root = fixture();
  try {
    const marker = join(root, "suite-ran");
    writeFileSync(
      join(root, "config/tests.json"),
      JSON.stringify({
        version: 1,
        suites: [
          {
            name: "unit",
            command: process.execPath,
            args: [
              "-e",
              `require('node:fs').writeFileSync(${JSON.stringify(marker)}, '')`,
            ],
            owns: ["tests/**/*.test.mjs"],
          },
        ],
      }),
    );

    const result = spawnSync(
      process.execPath,
      [cli, "validate", "--root", root],
      {
        encoding: "utf8",
      },
    );

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Valid test manifest: 1 suite\./u);
    assert.throws(() => readFileSync(marker), { code: "ENOENT" });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// @terra-test-id testing.cli.explicit-manifest
test("validate reads an explicitly selected manifest path", () => {
  const root = fixture();
  try {
    mkdirSync(join(root, "plans"), { recursive: true });
    writeFileSync(
      join(root, "plans/custom.json"),
      JSON.stringify({
        version: 1,
        suites: [
          {
            name: "custom",
            command: process.execPath,
            args: [],
            owns: ["tests/**/*.test.mjs"],
          },
        ],
      }),
    );

    const result = spawnSync(
      process.execPath,
      [cli, "validate", "--root", root, "--manifest", "plans/custom.json"],
      { encoding: "utf8" },
    );

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Valid test manifest: 1 suite\./u);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// @terra-test-id testing.cli.validate-ownership
test("validate reports discovered test files omitted from suite ownership", () => {
  const root = fixture();
  try {
    writeFileSync(
      join(root, "config/tests.json"),
      JSON.stringify({
        version: 1,
        suites: [
          {
            name: "unit",
            command: "node",
            args: ["run-tests.mjs"],
            owns: ["tests/other.test.mjs"],
          },
        ],
      }),
    );

    const result = spawnSync(
      process.execPath,
      [cli, "validate", "--root", root],
      {
        encoding: "utf8",
      },
    );

    assert.equal(result.status, 1);
    assert.match(
      result.stderr,
      /Test files are not owned.*tests\/one\.test\.mjs/u,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// @terra-test-id testing.cli.reject-invalid-options
// @terra-test-id testing.cli.suite-filter-trim
test("validate rejects suite filters and unknown commands", () => {
  const filtered = spawnSync(
    process.execPath,
    [cli, "validate", "--suites", "unit"],
    {
      encoding: "utf8",
    },
  );
  assert.equal(filtered.status, 1);
  assert.match(filtered.stderr, /does not accept --suites/u);

  const unknown = spawnSync(process.execPath, [cli, "not-a-command"], {
    encoding: "utf8",
  });
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /Usage: test-runner/u);
});

// @terra-test-id testing.cli.run-selects-suites
test("run executes only suites selected through the CLI", () => {
  const root = fixture();
  try {
    const selected = join(root, "selected");
    const omitted = join(root, "omitted");
    writeFileSync(join(root, "tests/two.test.mjs"), "export {};\n");
    writeFileSync(
      join(root, "config/tests.json"),
      JSON.stringify({
        version: 1,
        suites: [
          {
            name: "unit",
            command: process.execPath,
            args: [
              "-e",
              `require('node:fs').writeFileSync(${JSON.stringify(selected)}, '')`,
            ],
            files: ["tests/one.test.mjs"],
          },
          {
            name: "browser",
            command: process.execPath,
            args: [
              "-e",
              `require('node:fs').writeFileSync(${JSON.stringify(omitted)}, '')`,
            ],
            files: ["tests/two.test.mjs"],
          },
        ],
      }),
    );

    const result = spawnSync(
      process.execPath,
      [cli, "run", "--root", root, "--suites", "unit"],
      {
        encoding: "utf8",
      },
    );

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /\[PASS\] unit/u);
    assert.doesNotThrow(() => readFileSync(selected));
    assert.throws(() => readFileSync(omitted), { code: "ENOENT" });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
