/**
 * packages/hygiene/tests/runner/typecheck-discovery.test.mjs
 * Checks typecheck command discovery across repository packages.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  discoverTypecheckTgts,
  main,
  runTypecheckTgts,
} from "../../../../config/scripts/typecheck.mjs";

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

test('typecheck discovery finds configured package and app projects and rejects missing scripts', () => {
	const root = mkdtempSync(join(tmpdir(), 'typecheck-discovery-'));
	try {
		const packageDir = join(root, 'packages', 'typed');
		const appDir = join(root, 'apps', 'site');
		for (const dir of [packageDir, appDir]) {
			mkdirSync(join(dir, 'config'), { recursive: true });
			mkdirSync(join(dir, 'src'), { recursive: true });
			writeFileSync(join(dir, 'config', 'tsconfig.json'), '{}\n');
			writeFileSync(join(dir, 'src', 'index.ts'), 'export {}\n');
		}
		writeFileSync(join(packageDir, 'package.json'), JSON.stringify({ name: 'typed', scripts: { typecheck: 'tsc --noEmit -p config/tsconfig.json' } }));
		writeFileSync(join(appDir, 'package.json'), JSON.stringify({ name: 'site', scripts: { build: 'astro build' } }));
		assert.throws(() => discoverTypecheckTgts(root), /apps\/site.*no package\.json typecheck script/u);

    writeFileSync(
      join(appDir, "package.json"),
      JSON.stringify({ name: "site", scripts: { typecheck: "astro check" } }),
    );
    mkdirSync(join(root, "packages", "node_modules", "nested"), {
      recursive: true,
    });
    writeFileSync(
      join(root, "packages", "node_modules", "nested", "package.json"),
      JSON.stringify({ name: "ignored", scripts: { typecheck: "tsc" } }),
    );
    writeFileSync(
      join(root, "packages", "node_modules", "nested", "index.ts"),
      "export {}\n",
    );
    assert.deepEqual(
      discoverTypecheckTgts(root).map(({ name: n, script: s }) => ({
        name: n,
        script: s,
      })),
      [
        { name: "site", script: "typecheck" },
        { name: "typed", script: "typecheck" },
      ],
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// @terra-test-id standards.typecheck.source-detection
test("typecheck discovery uses authored nested TypeScript and ignores declarations and dependency trees", () => {
  const root = mkdtempSync(join(tmpdir(), "typecheck-source-detection-"));
  try {
    const workspace = join(root, "packages", "source-only");
    mkdirSync(join(workspace, "src", "nested"), { recursive: true });
    mkdirSync(join(workspace, "node_modules", "dependency"), {
      recursive: true,
    });
    writeFileSync(
      join(workspace, "package.json"),
      JSON.stringify({ name: "source-only", scripts: { typecheck: "tsc" } }),
    );
    writeFileSync(
      join(workspace, "src", "index.d.ts"),
      "export type Value = string;\n",
    );
    writeFileSync(
      join(workspace, "node_modules", "dependency", "index.ts"),
      "export {};\n",
    );
    assert.deepEqual(discoverTypecheckTgts(root), []);

    writeFileSync(
      join(workspace, "src", "nested", "index.ts"),
      "export const value = 1;\n",
    );
    assert.throws(
      () => discoverTypecheckTgts(root),
      /packages\/source-only has TypeScript source but no tsconfig\.json/u,
    );
    mkdirSync(join(workspace, "config"), { recursive: true });
    writeFileSync(join(workspace, "config", "tsconfig.json"), "{}\n");
    assert.deepEqual(
      discoverTypecheckTgts(root).map(({ name: n }) => n),
      ["source-only"],
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// @terra-test-id standards.typecheck.run-targets
test("typecheck runner stops at the first failure and propagates spawn errors", () => {
  const root = "/repo";
  // hygiene-ignore single-use -- Keep the typecheck target inventory named while asserting command dispatch.
  const tgts = [
    { directory: "/repo/packages/first", name: "first", script: "typecheck" },
    { directory: "/repo/apps/second", name: "second", script: "typecheck" },
  ];
  const invocations = [];
  // hygiene-ignore single-use -- Capture the command exit status before asserting its output and side effects.
  const status = runTypecheckTgts(tgts, root, (cmd, args, opts) => {
    invocations.push({ command: cmd, args, cwd: opts.cwd });
    return { status: 2 };
  });
  assert.equal(status, 2);
  assert.deepEqual(invocations, [
    {
      command: "pnpm",
      args: ["--dir", "packages/first", "run", "typecheck"],
      cwd: root,
    },
  ]);
  assert.throws(
    () =>
      runTypecheckTgts([tgts[0]], root, () => ({
        error: new Error("spawn failed"),
      })),
    /spawn failed/u,
  );
});

// @terra-test-id standards.typecheck.main
test("typecheck main rejects empty inventories, dispatches targets, and records failures", () => {
  const root = mkdtempSync(join(tmpdir(), "typecheck-main-"));
  const originalExitCode = process.exitCode;
  try {
    assert.throws(
      () => main(root, () => assert.fail("must not spawn")),
      /No TypeScript workspaces/u,
    );
    const workspace = join(root, "apps", "site");
    mkdirSync(join(workspace, "config"), { recursive: true });
    mkdirSync(join(workspace, "src"), { recursive: true });
    writeFileSync(join(workspace, "config", "tsconfig.json"), "{}\n");
    writeFileSync(join(workspace, "src", "index.ts"), "export {};\n");
    writeFileSync(
      join(workspace, "package.json"),
      JSON.stringify({ name: "site", scripts: { typecheck: "astro check" } }),
    );
    const invocations = [];
    assert.equal(
      main(root, (command, args) => {
        invocations.push({ command, args });
        return { status: 0 };
      }),
      0,
    );
    assert.deepEqual(invocations, [
      { command: "pnpm", args: ["--dir", "apps/site", "run", "typecheck"] },
    ]);
    assert.equal(
      main(root, () => ({ status: 3 })),
      3,
    );
    assert.equal(process.exitCode, 3);
  } finally {
    process.exitCode = originalExitCode;
    rmSync(root, { recursive: true, force: true });
  }
});
