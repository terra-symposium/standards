#!/usr/bin/env node
/**
 * docs/1-hygiene/2-additional-skills/hygiene/scripts/create-quality-chats.mjs
 * Creates isolated Codex chats for repository quality work.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { spawn, spawnSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const WORK_WORKTREE_CLONE_I_REGEX =
  /(?:^|[-_])(work|worktree|clone)(?:$|[-_])/i;

const defaultRoot = resolve(
  process.env.QUALITY_REPO_ROOT || `${homedir()}/Desktop`,
);
const ignoredDirNames = new Set([
  ".git",
  ".next",
  ".nuxt",
  ".turbo",
  ".venv",
  ".codex",
  ".cache",
  ".pnpm-store",
  "build",
  "coverage",
  "dist",
  "node_modules",
  "target",
  "vendor",
]);
// hygiene-ignore single-use -- Reuse the canonical remote alias map while deduplicating repository checkouts.
const canonicalRemoteAliases = new Map([
  [
    "github.com/terra-symposium/terra-symposium-website",
    "github.com/terra-symposium/website",
  ],
]);

// hygiene-ignore single-use -- Keep the documented parseArgs declaration so its parameter and return contract remains attached.
/**
 * Parses discovery, Cloud submission, concurrency, and dry-run options.
 *
 * @param args Command-line arguments following the script name.
 *
 * @return Normalized options for the repository batch.
 */
function parseArgs(args) {
  const opts = {
    concurrency: Number.POSITIVE_INFINITY,
    dryRun: false,
    env: "kai-macann-all",
    root: defaultRoot,
    skips: [],
  };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
      continue;
    }
    if (arg === "--dry-run") {
      opts.dryRun = true;
      continue;
    }
    if (["--root", "--env", "--skip", "--concurrency"].includes(arg)) {
      const val = args[index + 1];
      if (!val || val.startsWith("--"))
        throw new Error(`Missing value for ${arg}`);
      index += 1;
      if (arg === "--root") opts.root = resolve(val);
      if (arg === "--env") opts.env = val;
      if (arg === "--skip")
        opts.skips.push(
          ...val
            .split(",")
            .map((i) => i.trim().toLowerCase())
            .filter(Boolean),
        );
      if (arg === "--concurrency") {
        opts.concurrency = Number.parseInt(val, 10);
        if (!Number.isInteger(opts.concurrency) || opts.concurrency < 1)
          throw new Error("--concurrency must be a positive integer");
      }
      continue;
    }
    throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

// hygiene-ignore single-use -- Keep the documented findRepos declaration so its parameter and return contract remains attached.
/**
 * Finds Git repositories below a root without traversing dependency/build trees.
 *
 * @param root Directory from which repository discovery begins.
 *
 * @return Sorted repository paths found below the root.
 */
async function findRepos(root) {
  const repos = new Set();
  const visit = async (dir, depth = 0) => {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch (err) {
      if (
        err.code === "ENOENT" ||
        err.code === "EACCES" ||
        err.code === "EPERM"
      )
        return;
      throw err;
    }
    if (entries.some((e) => e.name === ".git")) repos.add(dir);
    if (depth >= 10) return;
    await Promise.all(
      entries
        .filter(
          (e) =>
            e.isDirectory() &&
            !e.isSymbolicLink() &&
            !ignoredDirNames.has(e.name),
        )
        .map((e) => visit(resolve(dir, e.name), depth + 1)),
    );
  };
  await visit(root);
  return [...repos].sort((f, s) => f.localeCompare(s));
}

/**
 * Reads one Git value, returning an empty string when the command fails.
 *
 * @param dir Repository whose Git metadata should be queried.
 * @param args Git subcommand and arguments.
 *
 * @return Trimmed standard output, or an empty string on command failure.
 */
function gitVal(dir, args) {
  const result = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
  if (result.status !== 0) return "";
  return result.stdout.trim();
}

/**
 * Canonicalizes an origin URL while applying known repository aliases.
 *
 * @param remote Git remote URL to normalize.
 *
 * @return Canonical host and repository path for the remote.
 */
function remoteIdentity(remote) {
  const val = remote.trim().toLowerCase();
  const url = /^[a-z][a-z\d+.-]*:\/\//i.test(val) ? new URL(val) : undefined;
  const ssh = url ? undefined : val.match(/^(?:[^@]+@)?([^:]+):(.+)$/);
  const norm = (
    url
      ? `${url?.port ? `${url.hostname}:${url.port}` : url?.hostname}${url.pathname}`
      : ssh
        ? `${ssh[1]}/${ssh[2]}`
        : val
  )
    .replace(/\.git$/, "")
    .replace(/\/+$/, "");
  return canonicalRemoteAliases.get(norm) || norm;
}

// hygiene-ignore single-use -- Keep the documented uniqueRepos declaration so its parameter and return contract remains attached.
/**
 * Collapses duplicate worktrees or clones that share one remote identity.
 *
 * @param repos Repository paths discovered under the configured root.
 *
 * @return One preferred checkout for each canonical repository identity.
 */
function uniqueRepos(repos) {
  const groups = new Map();
  for (const repo of repos) {
    const remote = gitVal(repo, ["remote", "get-url", "origin"]);
    const commonDir = resolve(
      repo,
      gitVal(repo, ["rev-parse", "--git-common-dir"]) || ".git",
    );
    // hygiene-ignore single-use -- Resolve the Git directory before deriving identity so Git failures keep their original order.
    const gitDir = resolve(
      repo,
      gitVal(repo, ["rev-parse", "--git-dir"]) || ".git",
    );
    const identity = remote ? remoteIdentity(remote) : commonDir;
    const candidates = groups.get(identity) || [];
    candidates.push({ commonDir, gitDir, repository: repo });
    groups.set(identity, candidates);
  }
  return [...groups.values()]
    .map(
      (c) =>
        c.sort((f, s) => {
          const firstWorktree = f.gitDir === f.commonDir ? 0 : 1;
          const secondWorktree = s.gitDir === s.commonDir ? 0 : 1;
          if (firstWorktree !== secondWorktree)
            return firstWorktree - secondWorktree;
          const firstTaskCheckout = WORK_WORKTREE_CLONE_I_REGEX.test(
            basename(f.repository),
          )
            ? 1
            : 0;
          const secondTaskCheckout = WORK_WORKTREE_CLONE_I_REGEX.test(
            basename(s.repository),
          )
            ? 1
            : 0;
          if (firstTaskCheckout !== secondTaskCheckout)
            return firstTaskCheckout - secondTaskCheckout;
          return (
            f.repository.length - s.repository.length ||
            f.repository.localeCompare(s.repository)
          );
        })[0].repository,
    )
    .sort((f, s) => f.localeCompare(s));
}

/**
 * Checks whether an explicit skip matches a repository name or path segment.
 *
 * @param repo Repository checkout path to test.
 * @param root Search root used to compute relative path segments.
 * @param skips Lowercase repository names or path segments to omit.
 *
 * @return Whether the repository matches an explicit skip.
 */
function isSkipped(repo, root, skips) {
  return (
    skips.includes(basename(repo).toLowerCase()) ||
    relative(root, repo)
      .toLowerCase()
      .split(/[\\/]/)
      .some((s) => skips.includes(s))
  );
}

/**
 * Builds the worker prompt with repository identity, branch, and skill instructions.
 *
 * @param repo Repository checkout assigned to the worker.
 * @param skillText Full Hygiene skill text to include in the prompt.
 *
 * @return Instructions scoped to exactly one repository.
 */
function taskPrompt(repo, skillText) {
  return [
    "Run a full Hygiene sweep for this one repository as a single-repository worker. Do not create additional chats.",
    `Repository: ${basename(repo)}`,
    `Current branch: ${gitVal(repo, ["branch", "--show-current"]) || "(detached HEAD)"}`,
    "",
    "Read and follow the embedded Terra Standards Hygiene skill below. First confirm this checkout matches the requested repository and branch by checking its origin, contents, and Git state. Use the repository’s own Hygiene wrapper or check script, fix its findings, and continue until every configured check is green. Preserve unrelated work and checker rules. Do not commit or push unless the user separately authorized that action for this task. Never force-push.",
    "",
    "## Terra Standards Hygiene skill",
    "",
    skillText.trim(),
  ].join("\n");
}

// hygiene-ignore single-use -- Keep the documented printHelp declaration so its parameter and return contract remains attached.
/**
 * Prints the supported command-line options.
 */
function printHelp() {
  process.stdout.write(
    [
      "Create one Codex Cloud Hygiene task for every discovered Git repository in a single concurrent batch.",
      "",
      "Usage: node create-quality-chats.mjs [options]",
      "",
      "Options:",
      `  --root <path>          Repository search root (default: ${defaultRoot})`,
      "  --env <id>             Codex Cloud environment (default: kai-macann-all)",
      "  --skip <name[,name]>   Exclude repository names or path segments (repeatable)",
      "  --concurrency <count>  Maximum simultaneous submissions (default: all)",
      "  --dry-run              List the batch without creating Cloud tasks",
      "  --help                 Show this message",
      "",
    ].join("\n"),
  );
}

/**
 * Starts one repository task and streams its output with a repository label.
 *
 * @param repo Checkout assigned to the task.
 * @param env Codex Cloud environment identifier.
 * @param prompt Scoped task instructions.
 *
 * @return Exit code from the Cloud command, or `1` when it cannot start.
 */
function submitTask(repo, env, prompt) {
  return new Promise((resTask) => {
    const child = spawn("codex", ["cloud", "exec", "--env", env, prompt], {
      cwd: repo,
      stdio: ["ignore", "pipe", "pipe"],
    });
    for (const [stream, output] of [
      ["stdout", child.stdout],
      ["stderr", child.stderr],
    ]) {
      output.on("data", (chunk) => {
        for (const line of chunk.toString().split(/(?<=\n)/)) {
          if (line) process[stream].write(`[${basename(repo)}] ${line}`);
        }
      });
    }
    child.on("error", (err) => {
      process.stderr.write(`[${basename(repo)}] ${err.message}\n`);
      resTask(1);
    });
    child.on("close", (code) => resTask(code ?? 1));
  });
}

// hygiene-ignore single-use -- Keep the documented main declaration so its parameter and return contract remains attached.
/**
 * Discovers the repository batch and submits tasks within the concurrency limit.
 *
 * @return Resolves after the selected tasks have been submitted or reports an error.
 */
async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }
  const skillText = await readFile(
    resolve(fileURLToPath(new URL("..", import.meta.url)), "_SKILL.md"),
    "utf8",
  );
  const found = await findRepos(opts.root);
  const unique = uniqueRepos(found);
  const repos = unique.filter((r) => !isSkipped(r, opts.root, opts.skips));
  if (!repos.length)
    throw new Error(
      `No repositories found under ${opts.root} after exclusions`,
    );
  const missingRemotes = repos.filter(
    (r) => !gitVal(r, ["remote", "get-url", "origin"]),
  );
  if (missingRemotes.length)
    throw new Error(
      `Cannot provision Cloud tasks without an origin remote:\n${missingRemotes.map((r) => `- ${relative(opts.root, r)}`).join("\n")}`,
    );
  process.stdout.write(
    `Selected ${repos.length} unique repositories under ${opts.root}; skipped ${unique.length - repos.length} by request and collapsed ${found.length - unique.length} duplicate worktrees or remotes.\n`,
  );
  if (opts.dryRun) {
    for (const repo of repos) {
      process.stdout.write(
        `DRY RUN ${relative(opts.root, repo)}: codex cloud exec --env ${opts.env} <Hygiene task>\n`,
      );
    }
    return;
  }
  let nextIndex = 0;
  let failed = 0;
  await Promise.all(
    Array.from(
      { length: Math.min(repos.length, opts.concurrency) },
      async () => {
        while (nextIndex < repos.length) {
          const repo = repos[nextIndex];
          nextIndex += 1;
          if (
            (await submitTask(repo, opts.env, taskPrompt(repo, skillText))) !==
            0
          )
            failed += 1;
        }
      },
    ),
  );
  process.stdout.write(
    `Submitted ${repos.length - failed}/${repos.length} Cloud tasks.\n`,
  );
  if (failed) process.exitCode = 1;
}

try {
  await main();
} catch (err) {
  process.stderr.write(`${err.message}\n`);
  process.exitCode = 1;
}
