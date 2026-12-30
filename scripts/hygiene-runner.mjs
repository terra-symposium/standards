#!/usr/bin/env node
/**
 * scripts/hygiene-runner.mjs
 * Runs Hygiene with the repository configuration and package context.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const script = fileURLToPath(import.meta.url);
const root = dirname(dirname(script));
const cwd = resolve(process.cwd());
const packagePath = relative(root, cwd);
if (packagePath.startsWith('..' + sep) || packagePath === '..') throw new Error(`Hygiene must run inside ${root}`);
const repoPackage = packagePath === '' || packagePath === 'config';
const baseCfg = [join(root, 'hygiene.json'), join(root, 'config/hygiene.json')].find(existsSync);
if (!baseCfg) throw new Error(`Missing hygiene.json in ${root}`);
const args = process.argv.slice(2).filter(a => a !== '--');
const repoName = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).name === 'standards-workspace-adapter' ? 'standards' : basename(root);

if (process.env.HYGIENE_RUNNER_SCOPE_ONLY === '1') {
	console.log(JSON.stringify({ root, repoName, package: packagePath || '.', scope: repoPackage ? 'repository' : 'package', config: baseCfg, args }));
	process.exit(0);
}

if ((repoName === 'uni' || repoName === 'standards') && process.env.HYGIENE_RUNNER_UV_ACTIVE !== '1') {
	const env = { ...process.env, HYGIENE_RUNNER_UV_ACTIVE: '1' };
	if (repoName === 'uni') env.UV_PROJECT_ENVIRONMENT = join(root, 'dist/cache/hygiene-venv');
	if (repoName === 'standards') {
		env.UV_PROJECT_ENVIRONMENT = join(root, 'dist/cache/venv');
		mkdirSync(join(root, 'dist/cache/apps/hygiene/astro-types/collections'), { recursive: true });
		mkdirSync(join(root, 'dist/cache/dependencies/apps/hygiene/node_modules/.astro/vite-sync'), { recursive: true });
	}
	const result = spawnSync('uv', ['run', '--project', repoName === 'uni' ? join(root, 'config') : root, '--locked', '--', process.execPath, script, ...args], { cwd, env, stdio: 'inherit' });
	if (result.error) throw result.error;
	process.exit(result.status ?? 1);
}

const raw = JSON.parse(readFileSync(baseCfg, 'utf8'));
raw.root = root;
raw.configRoot = existsSync(join(root, 'config')) ? join(root, 'config') : root;
const genLinks = [];
const scan = [root];
const pruned = new Set(['.git', 'node_modules', 'dist', 'target', '.venv', 'vendor']);
while (scan.length) {
	const dir = scan.pop();
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const path = join(dir, entry.name);
		if (entry.isSymbolicLink()) {
			if (raw.extensions?.some(e => entry.name.endsWith(e)) && statSync(path, { throwIfNoEntry: false })?.isDirectory()) genLinks.push(relative(root, path));
		} else if (entry.isDirectory() && !pruned.has(entry.name)) scan.push(path);
	}
}
raw.skippedFiles = [...new Set([...(raw.skippedFiles ?? []), ...genLinks])];
/**
 * Identifies repository commands that Hygiene must not invoke recursively.
 *
 * @param entry Configured command with a name and optional arguments.
 *
 * @returns Whether the command would launch a build or test suite.
 */
const isBuildOrTest = entry => {
	return /(^|[^a-z])(build|test)([^a-z]|$)/.test(String(entry.name ?? '').toLowerCase()) || (entry.args ?? []).map(String).some(a => /^(?:test(?::.*)?|build(?::.*)?|docs:build)$/.test(a));
};
raw.hygieneCommands = (raw.hygieneCommands ?? []).filter(e => !isBuildOrTest(e));
if (!repoPackage) {
	raw.sourceRoots = [packagePath];
	raw.includeRoots = [];
	raw.lintRoots = [packagePath];
	raw.hygieneCommands = [];
	raw.recommendationCommands = [];
	raw.enabledChecks = {
		...raw.enabledChecks,
		knip: false,
		diff: false,
		github: false,
		command: false,
		'documented-cmds': false,
	};
}
const cacheRoot = join(root, 'dist/cache/hygiene-runner');
mkdirSync(cacheRoot, { recursive: true });
const tmpDir = mkdtempSync(join(cacheRoot, 'run-'));
const cfgPath = join(tmpDir, 'hygiene.json');
writeFileSync(cfgPath, JSON.stringify(raw));
try {
	let modulePath;
	if (repoName === 'standards' && existsSync(join(root, 'packages/hygiene/dist/lib/runner.js'))) modulePath = join(root, 'packages/hygiene/dist/lib/runner.js');
	else {
		for (const manifest of [join(cwd, 'package.json'), join(root, 'package.json'), join(root, 'config/package.json')]) {
			if (!existsSync(manifest)) continue;
			try {
				modulePath = createRequire(manifest).resolve('@terra-symposium/hygiene/cli');
				break;
			} catch (err) {
				if (err.code !== 'MODULE_NOT_FOUND') throw err;
			}
		}
	}
	if (!modulePath) throw new Error('Install @terra-symposium/hygiene in this repository before running Hygiene.');
	if (
		args[0] === 'hygiene' &&
		!args.includes('--warn') &&
		!args.includes('--strict') &&
		!args.includes('--fix') &&
		!args.includes('--safe-fix') &&
		readFileSync(modulePath, 'utf8').includes('Options: --all, --warn, --fix')
	)
		args.push('--fix');
	const { runHygieneFromCfg } = await import(pathToFileURL(modulePath).href);
	await runHygieneFromCfg(cfgPath, args);
} finally {
	rmSync(tmpDir, { recursive: true, force: true });
}
