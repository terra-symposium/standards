import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ensureWorkspaceJunitDirs } from "../../src/app/workspace-results.ts";

// @terra-test-id standards.hygiene.workspace-junit-dirs
test("workspace JUnit directories are created for package and app test roots", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "workspace-junit-dirs-"));
  try {
    await mkdir(path.join(root, "packages", "one", "tests"), {
      recursive: true,
    });
    await mkdir(path.join(root, "apps", "two", "tests"), {
      recursive: true,
    });
    await mkdir(path.join(root, "packages", "no-tests"), {
      recursive: true,
    });

    const results = ensureWorkspaceJunitDirs(root);

    assert.deepEqual(results, [
      path.join(root, "packages", "one", "tests", "results"),
      path.join(root, "apps", "two", "tests", "results"),
    ]);
    for (const dir of results)
      assert.equal((await stat(dir)).isDirectory(), true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("workspace JUnit directory preparation is safe to repeat", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "workspace-junit-repeat-"));
  try {
    await mkdir(path.join(root, "packages", "one", "tests"), {
      recursive: true,
    });
    await mkdir(path.join(root, "apps"), { recursive: true });

    const first = ensureWorkspaceJunitDirs(root);
    const second = ensureWorkspaceJunitDirs(root);

    assert.deepEqual(second, first);
    assert.equal((await stat(first[0])).isDirectory(), true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
