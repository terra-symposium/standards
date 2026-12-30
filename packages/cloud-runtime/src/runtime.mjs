#!/usr/bin/env node

/**
 * packages/cloud-runtime/src/runtime.mjs
 * Installs and verifies a pinned Infisical CLI and runs authorized child processes with a sanitized environment.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const INFISICAL_VER = '0.43.134';
export const INFISICAL_SHA256 = '8d9c853417359b35f95e0cd32f916218d20fc3cf9b2e0c261d8382dd00048ad1';
export const DEFAULT_TOOLS_DIR = '/workspace/.terra-tools';

const CLI_SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../bin/terra-cloud-runtime.mjs');
const RUNTIME_SRC = fileURLToPath(import.meta.url);

/**
 * Copies a runtime source file only when the destination bytes differ.
 *
 * @param src Source file path.
 * @param dest Generated destination path.
 */
function copyIfDifferent(src, dest) {
	if (resolve(src) !== resolve(dest)) copyFileSync(src, dest);
}

/**
 * Runs a setup subprocess synchronously with captured output by default.
 *
 * @param cmd Executable name.
 * @param args Command argument vector.
 * @param opts Spawn overrides.
 *
 * @returns Child process result.
 */
function run(cmd, args, opts = {}) {
	return spawnSync(cmd, args, { encoding: 'utf8', ...opts });
}

/**
 * Raises a runtime setup error with the supplied diagnostic.
 *
 * @param msg Failure diagnostic.
 */
function fail(msg) {
	throw new Error(msg);
}

/**
 * Verifies that the selected Infisical executable reports the pinned CLI version.
 *
 * @param cliPath Absolute CLI executable path.
 *
 * @returns Verified CLI version.
 */
export function verifyCli(cliPath) {
	if (!existsSync(cliPath)) fail('Infisical CLI is not installed; run `terra-cloud-runtime install`.');
	const result = run(cliPath, ['--version']);
	if (result.status !== 0) fail('Infisical CLI version check failed.');
	const ver = result.stdout.trim().split(/\s+/).at(-1);
	if (ver !== INFISICAL_VER) {
		fail(`Infisical CLI version mismatch (expected ${INFISICAL_VER}).`);
	}
	return ver;
}

/**
 * Installs or reuses the pinned Linux CLI after verifying its artifact checksum.
 *
 * @param toolsDir Generated tool installation directory.
 * @param platform Operating-system platform used to select the supported artifact.
 * @param arch CPU architecture used to verify platform support.
 *
 * @returns Verified CLI and runner paths with reuse status.
 */
export function installInfisical(toolsDir = process.env.TERRA_CLOUD_TOOLS_DIR || DEFAULT_TOOLS_DIR, platform = process.platform, arch = process.arch) {
	if (platform !== 'linux' || arch !== 'x64') {
		fail('Terra Cloud runtime currently supports Linux x64 environments only.');
	}
	const binDir = join(resolve(toolsDir), 'bin');
	const cliPath = join(binDir, 'infisical');
	const runtimePath = join(resolve(toolsDir), 'src', 'runtime.mjs');
	const runnerModulePath = join(binDir, 'terra-cloud-runtime.mjs');
	const runnerPath = join(binDir, 'terra-cloud-runtime');
	mkdirSync(binDir, { recursive: true, mode: 0o755 });

	if (existsSync(cliPath)) {
		try {
			verifyCli(cliPath);
			mkdirSync(dirname(runtimePath), { recursive: true });
			copyIfDifferent(RUNTIME_SRC, runtimePath);
			copyIfDifferent(CLI_SRC, runnerModulePath);
			writeRunner(runnerPath, runnerModulePath);
			return { cliPath, runnerPath, version: INFISICAL_VER, reused: true };
		} catch {
			// Replace stale or unverified installations from the pinned official artifact.
		}
	}

	const tempDir = mkdtempSync(join(tmpdir(), 'terra-cloud-runtime-'));
	const archive = join(tempDir, 'infisical.deb');
	const extracted = join(tempDir, 'extracted');
	try {
		const download = run('curl', [
			'-fSL',
			'--connect-timeout',
			'4',
			'--max-time',
			'60',
			'--retry',
			'0',
			'-o',
			archive,
			`https://artifacts-cli.infisical.com/deb/pool/stable/i/in/infisical_${INFISICAL_VER}_linux_amd64.deb`,
		]);
		if (download.status !== 0) fail(`Infisical artifact download failed (curl exit ${download.status ?? 'unknown'}).`);

		if (
			run('sha256sum', ['--check', '--status'], {
				input: `${INFISICAL_SHA256}  ${archive}\n`,
			}).status !== 0
		)
			fail('Infisical package checksum verification failed.');

		mkdirSync(extracted, { recursive: true });
		if (run('dpkg-deb', ['-x', archive, extracted]).status !== 0) fail('Infisical package extraction failed.');
		const extractedCli = join(extracted, 'usr', 'bin', 'infisical');
		if (!existsSync(extractedCli)) fail('Infisical package did not contain the expected executable.');
		copyFileSync(extractedCli, cliPath);
		chmodSync(cliPath, 0o755);
		// hygiene-ignore single-use -- Verify the installed CLI before writing launcher files; moving verification into the return value would mutate the installation before a failed version check.
		const ver = verifyCli(cliPath);
		mkdirSync(dirname(runtimePath), { recursive: true });
		copyIfDifferent(RUNTIME_SRC, runtimePath);
		copyIfDifferent(CLI_SRC, runnerModulePath);
		writeRunner(runnerPath, runnerModulePath);
		return { cliPath, runnerPath, version: ver, reused: false };
	} finally {
		rmSync(tempDir, { recursive: true, force: true });
	}
}

/**
 * Writes an executable launcher for the installed runtime module.
 *
 * @param path Generated launcher path.
 * @param modulePath Installed JavaScript module path.
 */
function writeRunner(path, modulePath) {
	writeFileSync(
		path,
		['#!/usr/bin/env bash', 'set -euo pipefail', 'runner_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"', `exec node "$runner_dir/${modulePath.split('/').at(-1)}" "$@"`, ''].join('\n'),
		{ mode: 0o755 },
	);
	chmodSync(path, 0o755);
}

/**
 * Builds a child environment with the verified tool directory first on PATH.
 *
 * @param env Inherited environment.
 * @param toolsDir Generated tool installation directory.
 *
 * @returns Environment containing the verified tool paths.
 */
export function runtimeEnvironment(env = process.env, toolsDir = env.TERRA_CLOUD_TOOLS_DIR || DEFAULT_TOOLS_DIR) {
	const resolvedToolsDir = resolve(toolsDir);
	const binDir = join(resolvedToolsDir, 'bin');
	verifyCli(join(binDir, 'infisical'));
	// hygiene-ignore single-use -- Read the caller-provided PATH before spreading its other properties so observable getter evaluation order remains stable.
	const currPath = (env.PATH || '').split(':').filter(Boolean);
	return {
		...env,
		TERRA_CLOUD_TOOLS_DIR: resolvedToolsDir,
		PATH: [binDir, ...currPath.filter(e => resolve(e) !== binDir)].join(':'),
	};
}

// hygiene-ignore single-use -- This exported runtime helper is included in the published package and owns child signal forwarding and cleanup as one callable boundary.
/**
 * Runs an authorized child command with inherited IO and forwards process signals.
 *
 * @param cmd Executable name.
 * @param args Command argument vector.
 * @param env Prepared environment; secret bootstrap variables are removed.
 *
 * @returns Promise resolving to the child exit status.
 */
export function runCmd(cmd, args, env = runtimeEnvironment()) {
	const childEnv = { ...env };
	delete childEnv.INFISICAL_TOKEN;
	delete childEnv.TERRA_INFISICAL_TOKEN_FILE;
	return new Promise((resPromise, reject) => {
		const child = spawn(cmd, args, { stdio: 'inherit', env: childEnv });
		const forwardSignal = signal => child.kill(signal);
		const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
		for (const signal of signals) process.on(signal, forwardSignal);
		const removeSignalHandlers = () => {
			for (const signal of signals) process.removeListener(signal, forwardSignal);
		};
		child.once('error', err => {
			removeSignalHandlers();
			reject(err);
		});
		child.once('exit', (code, signal) => {
			removeSignalHandlers();
			resPromise(code ?? { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 }[signal] ?? 1);
		});
	});
}
