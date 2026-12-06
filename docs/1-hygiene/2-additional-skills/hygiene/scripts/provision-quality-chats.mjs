#!/usr/bin/env node
/**
 * docs/1-hygiene/2-additional-skills/hygiene/scripts/provision-quality-chats.mjs
 * Prepares repositories and worktrees for quality review chats.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { execFile, spawn } from "node:child_process";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { promisify } from "node:util";
import { readdir } from "node:fs/promises";

const execFileAsync = promisify(execFile);
const PRUNED_DIRS = new Set([
  ".cache",
  ".git",
  ".next",
  ".playwright-mcp",
  ".pnpm-store",
  ".turbo",
  "build",
  "dist",
  "node_modules",
  "target",
  "vendor",
  "venv",
]);

// hygiene-ignore single-use -- Keep the documented options declaration so its parameter and return contract remains attached.
/**
 * Parses repository scan, Cloud environment, exclusion, and submission options.
 *
 * @param args Command-line arguments following the script name.
 *
 * @return Normalized root, environment, exclusions, and run mode.
 */
function opts(args) {
  const vals = {
    root: join(homedir(), "Desktop"),
    environment: "kai-macann-all",
    exclude: new Set(),
    dryRun: false,
    commit: false,
    push: false,
  };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--root") vals.root = args[++index];
    else if (arg === "--env") vals.environment = args[++index];
    else if (arg === "--exclude-repo")
      vals.exclude.add(args[++index].toLowerCase());
    else if (arg === "--dry-run") vals.dryRun = true;
    else if (arg === "--commit") vals.commit = true;
    else if (arg === "--push") {
      vals.commit = true;
      vals.push = true;
    } else if (arg === "--no-push") vals.push = false;
    else if (arg === "--help") {
      console.log(
        "Usage: provision-quality-chats.mjs [--root DIR] [--env ID] [--exclude-repo NAME] [--commit] [--push] [--dry-run]",
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  vals.root = resolve(vals.root);
  if (!vals.environment) throw new Error("--env requires an environment id.");
  return vals;
}

/**
 * Finds Git repositories recursively while pruning generated and dependency trees.
 *
 * @param dir Directory to inspect for a repository or child directories.
 *
 * @return Absolute paths for every repository discovered below the directory.
 */
async function findRepos(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  if (entries.some((e) => e.name === ".git")) return [dir];
  return (
    await Promise.all(
      entries
        .filter(
          (e) =>
            e.isDirectory() &&
            !e.name.startsWith(".") &&
            !PRUNED_DIRS.has(e.name.toLowerCase()),
        )
        .map((e) => findRepos(join(dir, e.name))),
    )
  ).flat();
}

/**
 * Converts the configured Git origin into a canonical remote identity.
 *
 * @param root Repository checkout whose `origin` remote should be read.
 *
 * @return Canonical host and repository path, such as `github.com/owner/name`.
 */
async function repoIdentity(root) {
  const { stdout } = await execFileAsync(
    "git",
    ["-C", root, "remote", "get-url", "origin"],
    { encoding: "utf8" },
  );
  const remote = stdout.trim();
  const ssh = /^(?:[^@]+@)?([^:]+):(.+)$/u.exec(remote);
  const parsed = remote.includes("://")
    ? new URL(remote)
    : ssh
      ? { hostname: ssh[1], pathname: `/${ssh[2]}` }
      : new URL(remote);
  return `${parsed.hostname}${parsed.pathname.replace(/\.git$/u, "")}`;
}

/**
 * Builds the one-line skill trigger scoped to one discovered repository.
 *
 * @param repo Repository name, identity, and workspace path.
 * @param opts Whether the user explicitly requested no push.
 *
 * @return Instructions to show or submit for this repository.
 */
function promptFor(repo, opts) {
  const publication = opts.push
    ? "The user authorized committing task-only changes and pushing them normally to the matching branch; verify the remote SHA afterward."
    : opts.commit
      ? "The user authorized committing task-only changes locally. Do not push."
      : "Do not commit or push; the user has not authorized publication.";
  return `Read and follow the Terra Standards Hygiene skill for repository ${repo.identity.split("/").slice(-2).join("/")}. Verify the Cloud checkout remote, contents, and branch before editing. ${publication}`;
}

/**
 * Starts one Cloud task and captures its process result.
 *
 * @param repo Repository record being submitted.
 * @param env Cloud environment selected by the caller.
 * @param prompt Task instructions scoped to this repository.
 *
 * @return Promise resolving with the child process result.
 */
function submit(repo, env, prompt) {
  return new Promise((resTask) => {
    console.log(`[${repo.name}] submitting`);
    const child = spawn(
      "codex",
      ["cloud", "exec", "-c", 'model="gpt-6-luna"', "--env", env, prompt],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    let output = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => (output += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk) => (output += chunk));
    child.on("error", (err) => resTask({ repository: repo, error: err }));
    child.on("close", (code) =>
      resTask({ repository: repo, code, output: output.trim() }),
    );
  });
}

// hygiene-ignore single-use -- Keep the documented main declaration so its parameter and return contract remains attached.
/**
 * Discovers repositories, validates Cloud access, and submits selected tasks.
 */
async function main() {
  const cfg = opts(process.argv.slice(2));
  const selected = (
    await Promise.all(
      (await findRepos(cfg.root)).map(async (r) => ({
        root: r,
        name: basename(r),
        identity: await repoIdentity(r),
        cloudPath: `/workspace/${basename(r)}`,
      })),
    )
  ).filter(
    (r) =>
      !cfg.exclude.has(r.name.toLowerCase()) &&
      !cfg.exclude.has(r.identity.split("/").at(-1)?.toLowerCase() ?? ""),
  );
  if (!selected.length)
    throw new Error(`No repositories found beneath ${cfg.root}.`);
  const duplicateNames = selected
    .map((r) => r.name)
    .filter((n, i, a) => a.indexOf(n) !== i);
  if (duplicateNames.length)
    throw new Error(
      `Cloud checkout names are ambiguous: ${[...new Set(duplicateNames)].join(", ")}`,
    );

  if (cfg.dryRun) {
    for (const repo of selected) {
      console.log(`\n[${repo.name}] ${repo.identity} → ${repo.cloudPath}`);
      console.log(promptFor(repo, cfg));
    }
    console.log(
      `\nDry run: ${selected.length} repository tasks; no Cloud tasks created.`,
    );
    return;
  }

  try {
    await execFileAsync(
      "codex",
      ["cloud", "list", "--json", "--limit", "1", "--env", cfg.environment],
      { encoding: "utf8" },
    );
  } catch (err) {
    throw new Error(
      `Cannot use Cloud environment "${cfg.environment}" with the authenticated Codex CLI. No tasks were created. ${err instanceof Error ? err.message : String(err)}`,
      {
        cause: err,
      },
    );
  }
  const tasks = await Promise.all(
    selected.map((r) => submit(r, cfg.environment, promptFor(r, cfg))),
  );
  for (const task of tasks) {
    console.log(`\n[${task.repository.name}]`);
    if (task.output) console.log(task.output);
    if (task.error) console.error(task.error.message);
    else if (task.code !== 0)
      console.error(`Cloud submission exited with ${task.code}.`);
  }
  if (tasks.some((t) => t.error || t.code !== 0)) process.exitCode = 1;
}

try {
  await main();
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
}
