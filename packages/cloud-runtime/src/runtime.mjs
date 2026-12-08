#!/usr/bin/env node
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const INFISICAL_VERSION = "0.43.134";
export const INFISICAL_SHA256 =
  "8d9c853417359b35f95e0cd32f916218d20fc3cf9b2e0c261d8382dd00048ad1";
export const DEFAULT_TOOLS_DIR = "/workspace/.terra-tools";

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CLI_SOURCE = join(PACKAGE_ROOT, "bin", "terra-cloud-runtime.mjs");
const RUNTIME_SOURCE = fileURLToPath(import.meta.url);

function copyIfDifferent(source, destination) {
  if (resolve(source) !== resolve(destination))
    copyFileSync(source, destination);
}

function run(command, args, options = {}) {
  return spawnSync(command, args, { encoding: "utf8", ...options });
}

function fail(message) {
  throw new Error(message);
}

export function verifyCli(cliPath) {
  if (!existsSync(cliPath))
    fail("Infisical CLI is not installed; run `terra-cloud-runtime install`.");
  const result = run(cliPath, ["--version"]);
  if (result.status !== 0) fail("Infisical CLI version check failed.");
  const version = result.stdout.trim().split(/\s+/).at(-1);
  if (version !== INFISICAL_VERSION) {
    fail(`Infisical CLI version mismatch (expected ${INFISICAL_VERSION}).`);
  }
  return version;
}

export function installInfisical(
  toolsDir = process.env.TERRA_CLOUD_TOOLS_DIR || DEFAULT_TOOLS_DIR,
  platform = process.platform,
  arch = process.arch,
) {
  if (platform !== "linux" || arch !== "x64") {
    fail("Terra Cloud runtime currently supports Linux x64 environments only.");
  }
  const binDir = join(resolve(toolsDir), "bin");
  const cliPath = join(binDir, "infisical");
  const runtimePath = join(resolve(toolsDir), "src", "runtime.mjs");
  const runnerModulePath = join(binDir, "terra-cloud-runtime.mjs");
  const runnerPath = join(binDir, "terra-cloud-runtime");
  mkdirSync(binDir, { recursive: true, mode: 0o755 });

  if (existsSync(cliPath)) {
    try {
      verifyCli(cliPath);
      mkdirSync(dirname(runtimePath), { recursive: true });
      copyIfDifferent(RUNTIME_SOURCE, runtimePath);
      copyIfDifferent(CLI_SOURCE, runnerModulePath);
      writeRunner(runnerPath, runnerModulePath);
      return { cliPath, runnerPath, version: INFISICAL_VERSION, reused: true };
    } catch {
      // Replace stale or unverified installations from the pinned official artifact.
    }
  }

  const tempDir = mkdtempSync(join(tmpdir(), "terra-cloud-runtime-"));
  const archive = join(tempDir, "infisical.deb");
  const extracted = join(tempDir, "extracted");
  try {
    const artifactUrl = `https://artifacts-cli.infisical.com/deb/pool/stable/i/in/infisical_${INFISICAL_VERSION}_linux_amd64.deb`;
    const download = run("curl", [
      "-fSL",
      "--connect-timeout",
      "4",
      "--max-time",
      "60",
      "--retry",
      "0",
      "-o",
      archive,
      artifactUrl,
    ]);
    if (download.status !== 0)
      fail(
        `Infisical artifact download failed (curl exit ${download.status ?? "unknown"}).`,
      );

    const checksum = run("sha256sum", ["--check", "--status"], {
      input: `${INFISICAL_SHA256}  ${archive}\n`,
    });
    if (checksum.status !== 0)
      fail("Infisical package checksum verification failed.");

    mkdirSync(extracted, { recursive: true });
    const extraction = run("dpkg-deb", ["-x", archive, extracted]);
    if (extraction.status !== 0) fail("Infisical package extraction failed.");
    const extractedCli = join(extracted, "usr", "bin", "infisical");
    if (!existsSync(extractedCli))
      fail("Infisical package did not contain the expected executable.");
    copyFileSync(extractedCli, cliPath);
    chmodSync(cliPath, 0o755);
    const version = verifyCli(cliPath);
    mkdirSync(dirname(runtimePath), { recursive: true });
    copyIfDifferent(RUNTIME_SOURCE, runtimePath);
    copyIfDifferent(CLI_SOURCE, runnerModulePath);
    writeRunner(runnerPath, runnerModulePath);
    return { cliPath, runnerPath, version, reused: false };
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

function writeRunner(path, modulePath) {
  const moduleName = modulePath.split("/").at(-1);
  const source = [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    'runner_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"',
    `exec node "$runner_dir/${moduleName}" "$@"`,
    "",
  ].join("\n");
  writeFileSync(path, source, { mode: 0o755 });
  chmodSync(path, 0o755);
}

export function runtimeEnvironment(
  env = process.env,
  toolsDir = env.TERRA_CLOUD_TOOLS_DIR || DEFAULT_TOOLS_DIR,
) {
  const resolvedToolsDir = resolve(toolsDir);
  const binDir = join(resolvedToolsDir, "bin");
  const cliPath = join(binDir, "infisical");
  verifyCli(cliPath);
  const currentPath = (env.PATH || "").split(":").filter(Boolean);
  return {
    ...env,
    TERRA_CLOUD_TOOLS_DIR: resolvedToolsDir,
    PATH: [
      binDir,
      ...currentPath.filter((entry) => resolve(entry) !== binDir),
    ].join(":"),
  };
}

export function runCommand(command, args, env = runtimeEnvironment()) {
  const childEnv = { ...env };
  delete childEnv.INFISICAL_TOKEN;
  delete childEnv.TERRA_INFISICAL_TOKEN_FILE;
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, { stdio: "inherit", env: childEnv });
    const forwardSignal = (signal) => child.kill(signal);
    const signals = ["SIGINT", "SIGTERM", "SIGHUP"];
    for (const signal of signals) process.on(signal, forwardSignal);
    const removeSignalHandlers = () => {
      for (const signal of signals)
        process.removeListener(signal, forwardSignal);
    };
    child.once("error", (error) => {
      removeSignalHandlers();
      reject(error);
    });
    child.once("exit", (code, signal) => {
      removeSignalHandlers();
      const signalExitCode = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 };
      resolvePromise(code ?? signalExitCode[signal] ?? 1);
    });
  });
}
