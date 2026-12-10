/**
 * packages/testing/src/index.mjs
 * Discovers and runs configured repository test plans.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { readCoveragePlan, validateCoveragePlan as validCoveragePlan } from './coverage.mjs';

// hygiene-ignore single-use -- Preserve the published validator name while exposing its concise Hygiene name.
export const validateCoveragePlan = validCoveragePlan;
export { readCoveragePlan, validCoveragePlan };

/*//////////////////////////////////////////////////
CONFIG
//////////////////////////////////////////////////*/

const emptyTestPlan = { version: 1, suites: [] };
// @terra-test-source testing.runner.is-inside
/**
 * Checks whether one resolved path is the repository root or one of its descendants.
 *
 * @param root Absolute repository root.
 * @param path Absolute or root-relative path to check.
 *
 * @return Whether the path remains inside the repository boundary.
 */
const isInside = (root, path) => {
	const rel = relative(root, path);
	return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
};

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

// hygiene-ignore single-use -- Keep the documented listTestFiles declaration so its parameter and return contract remains attached.
/**
 * Recursively lists source files under tests directories and test-named files.
 *
 * @param root Directory to search for workspace tests.
 *
 * @return Repository-relative, slash-normalized test file paths.
 */
// @terra-test-source testing.runner.list-test-files
// @terra-test-source testing.runner.list-test-files
function listTestFiles(root) {
	const files = [];
	// @terra-test-source testing.runner.list-test-files.visit
	// @terra-test-source testing.runner.list-test-files.visit
	const visit = dir => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '.venv' || entry.name === 'dist') continue;
			const path = resolve(dir, entry.name);
			const child = relative(root, path).replaceAll('\\', '/');
			if (entry.isDirectory()) {
				if (entry.name === 'test' && !/(^|\/)skills\/test$/u.test(child) && !existsSync(resolve(path, 'SKILL.md')))
					throw new Error(`Legacy test directory ${child}; move it to tests/ and update its generator.`);
				visit(path);
			} else if (entry.isFile() && /\.(?:test|spec)\.[cm]?[jt]sx?$/u.test(entry.name)) {
				files.push(child);
			}
		}
	};
	visit(root);
	return files;
}

/**
 * Converts the supported glob syntax into a regular expression.
 *
 * @param pattern Glob pattern using `*`, `**`, and `?` wildcards.
 *
 * @return A regular expression that matches the complete normalized path.
 */
// @terra-test-source testing.runner.glob-regex
// @terra-test-source testing.runner.glob-regex
function globRegex(pattern) {
	let src = '^';
	for (let i = 0; i < pattern.length; i++) {
		const char = pattern[i];
		if (char === '*') {
			if (pattern[i + 1] === '*') {
				i++;
				if (pattern[i + 1] === '/') {
					i++;
					src += '(?:.*/)?';
				} else src += '.*';
			} else src += '[^/]*';
		} else if (char === '?') src += '[^/]';
		else src += char.replace(/[|\\{}()[\]^$+?.]/gu, '\\$&');
	}
	return new RegExp(`${src}$`, 'u');
}

/**
 * Checks the current GitHub event range against the shared linear-history policy.
 *
 * @param {string} root - Absolute repository root used for Git commands.
 *
 * @return {'passed'|'failed'|'skipped'} Whether the shared check passed or could run.
 */
function runLinearHist(root) {
	const eventPath = process.env.GITHUB_EVENT_PATH;
	const eventName = process.env.GITHUB_EVENT_NAME;
	if (!eventPath || !existsSync(eventPath)) {
		console.log('[SKIP] shared:linear-history (no GitHub event range)');
		return 'skipped';
	}
	let event;
	try {
		event = JSON.parse(readFileSync(eventPath, 'utf8'));
	} catch (err) {
		console.error(`[FAIL] shared:linear-history (cannot read GitHub event: ${err instanceof Error ? err.message : String(err)})`);
		return 'failed';
	}
	let base;
	let head;
	if (eventName === 'pull_request') {
		const tgtBranch = event.pull_request?.base?.ref;
		if (!['development', 'main'].includes(tgtBranch)) {
			console.log(`[SKIP] shared:linear-history (PR targets ${tgtBranch ?? 'an unknown branch'})`);
			return 'skipped';
		}
		base = event.pull_request?.base?.sha;
		head = event.pull_request?.head?.sha;
	} else if (eventName === 'push') {
		base = event.before;
		head = event.after;
		if (typeof base === 'string' && /^0+$/u.test(base)) {
			console.log('[SKIP] shared:linear-history (initial branch push has no prior range)');
			return 'skipped';
		}
	} else {
		console.log(`[SKIP] shared:linear-history (unsupported event: ${eventName ?? 'unknown'})`);
		return 'skipped';
	}
	if (typeof base !== 'string' || typeof head !== 'string' || !base || !head) {
		console.error('[FAIL] shared:linear-history (event is missing its base or head commit)');
		return 'failed';
	}
	const git = (args, opts = {}) =>
		spawnSync('git', args, {
			cwd: root,
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'pipe'],
			...opts,
		});
	for (const sha of [base, head]) {
		if (git(['cat-file', '-e', `${sha}^{commit}`]).status === 0) continue;
		git(['fetch', '--no-tags', '--depth=1', 'origin', sha]);
		if (git(['cat-file', '-e', `${sha}^{commit}`]).status !== 0) {
			console.error(`[FAIL] shared:linear-history (commit ${sha} is unavailable)`);
			return 'failed';
		}
	}
	if (git(['merge-base', '--is-ancestor', base, head]).status !== 0) {
		console.error(`[FAIL] shared:linear-history (base ${base} is not an ancestor of ${head}; rebase the branch)`);
		return 'failed';
	}
	const range = `${base}..${head}`;
	const merges = git(['rev-list', '--merges', range]);
	if (merges.status !== 0) {
		console.error(`[FAIL] shared:linear-history (could not inspect commit range ${range})`);
		return 'failed';
	}
	if (merges.stdout.trim()) {
		console.error(`Merge commits are not permitted in ${range}:\n${merges.stdout.trim()}`);
		return 'failed';
	}
	console.log(`[PASS] shared:linear-history (${range})`);
	return 'passed';
}

/**
 * Loads and validates one repository test plan.
 *
 * @param {string} root Repository root.
 * @param {string} manifestPath Repository-relative plan path.
 *
 * @return {{version: 1, suites: Array<{name: string, command: string, args: string[], cwd?: string, owns?: string[]}>}}
 */
// @terra-test-source testing.runner.read-test-plan
// @terra-test-source testing.runner.read-test-plan
export function readTestPlan(root, manifestPath = defaultManifestPath(root)) {
	const absoluteRoot = resolve(root);
	if (!manifestPath) return emptyTestPlan;
	if (isAbsolute(manifestPath) || !isInside(absoluteRoot, resolve(absoluteRoot, manifestPath))) throw new Error(`Test manifest must be inside the repository: ${manifestPath}`);
	const absoluteManifest = resolve(absoluteRoot, manifestPath);
	if (!existsSync(absoluteManifest)) return emptyTestPlan;
	const plan = JSON.parse(readFileSync(absoluteManifest, 'utf8'));
	validateTestPlan(plan, absoluteRoot);
	return plan;
}

// hygiene-ignore single-use -- Keep the documented defaultManifestPath declaration so its parameter and return contract remains attached.
/**
 * Prefer the centralized config location while retaining compatibility with existing consumers.
 *
 * @param {string} root Repository root.
 *
 * @return {string} Repository-relative manifest path.
 */
// @terra-test-source testing.runner.default-manifest-path
// @terra-test-source testing.runner.default-manifest-path
function defaultManifestPath(root) {
	const absoluteRoot = resolve(root);
	if (existsSync(resolve(absoluteRoot, 'config/tests.json'))) return 'config/tests.json';
	if (existsSync(resolve(absoluteRoot, 'config/terra-tests.json'))) return 'config/terra-tests.json';
	if (existsSync(resolve(absoluteRoot, 'tests/tests.json'))) return 'tests/tests.json';
	if (existsSync(resolve(absoluteRoot, 'tests/terra-tests.json'))) return 'tests/terra-tests.json';
	if (existsSync(resolve(absoluteRoot, '.tests.json'))) return '.tests.json';
	if (existsSync(resolve(absoluteRoot, '.terra-tests.json'))) return '.terra-tests.json';
	return '.tests.json';
}

/**
 * Validates suite names, command vectors, and test ownership before any process starts.
 *
 * @param {unknown} val Untrusted parsed plan.
 * @param {string} root Repository root.
 *
 * @return {asserts value is {version: 1, suites: Array<{name: string, command: string, args: string[], cwd?: string, owns?: string[]}>}}
 */
// @terra-test-source testing.runner.validate-test-plan
// @terra-test-source testing.runner.validate-test-plan
export function validateTestPlan(val, root) {
	if (!val || typeof val !== 'object' || Array.isArray(val)) throw new Error('Test plan must be a JSON object.');
	const plan = /** @type {Record<string, unknown>} */ (val);
	if (plan.version !== 1 || !Array.isArray(plan.suites)) throw new Error('Test plan must have version 1 and a suites array.');
	if (plan.coverage !== undefined) {
		if (typeof plan.coverage !== 'string' || !plan.coverage.trim()) throw new Error('Test plan coverage must be a repository-relative manifest path.');
		readCoveragePlan(root, plan.coverage);
	}
	const names = new Set();
	const cmds = new Set();
	const owners = new Map();
	const ownedFiles = new Map();
	const testFiles = listTestFiles(resolve(root));
	for (const [index, raw] of plan.suites.entries()) {
		if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`Test suite ${index + 1} must be an object.`);
		const suite = /** @type {Record<string, unknown>} */ (raw);
		if (typeof suite.name !== 'string' || !/^[a-z0-9][a-z0-9-]*$/u.test(suite.name)) throw new Error(`Test suite ${index + 1} has an invalid name.`);
		if (names.has(suite.name)) throw new Error(`Duplicate test suite name: ${suite.name}`);
		names.add(suite.name);
		if (typeof suite.command !== 'string' || suite.command.trim() === '') throw new Error(`Test suite ${suite.name} must name a command.`);
		if (
			suite.args !== undefined &&
			(!Array.isArray(suite.args) ||
				suite.args.some(
					// @terra-test-source testing.runner.validate-test-plan.args
					// @terra-test-source testing.runner.validate-test-plan.args
					a => typeof a !== 'string',
				))
		)
			throw new Error(`Test suite ${suite.name} args must be strings.`);
		const absoluteCwd = resolve(root, typeof suite.cwd === 'string' ? suite.cwd : '.');
		if (!isInside(resolve(root), absoluteCwd)) throw new Error(`Test suite ${suite.name} working directory must be inside the repository.`);
		const cmdKey = JSON.stringify([suite.command, /** @type {string[]} */ (suite.args ?? []), relative(resolve(root), absoluteCwd)]);
		if (cmds.has(cmdKey)) throw new Error(`Duplicate test command in suite ${suite.name}; each command must run once.`);
		cmds.add(cmdKey);
		const exactFiles = suite.files !== undefined;
		if (exactFiles && suite.owns !== undefined) throw new Error(`Test suite ${suite.name} must use either files or owns, not both.`);
		if (
			suite.modules !== undefined &&
			(!Array.isArray(suite.modules) ||
				suite.modules.some(
					// @terra-test-source testing.runner.validate-test-plan.modules
					// @terra-test-source testing.runner.validate-test-plan.modules
					o => typeof o !== 'string' || o.trim() === '',
				))
		)
			throw new Error(`Test suite ${suite.name} modules must be repository-relative file paths.`);
		const primaryOwners = exactFiles ? suite.files : suite.owns;
		if (
			!Array.isArray(primaryOwners) ||
			primaryOwners.some(
				// @terra-test-source testing.runner.validate-test-plan.primary-owners
				// @terra-test-source testing.runner.validate-test-plan.primary-owners
				o => typeof o !== 'string' || o.trim() === '',
			)
		)
			throw new Error(`Test suite ${suite.name} must declare non-empty repository-relative files or owns globs.`);
		const suiteOwners = [...primaryOwners, ...(suite.modules ?? [])];
		if (
			suiteOwners.some(
				// @terra-test-source testing.runner.validate-test-plan.owns
				// @terra-test-source testing.runner.validate-test-plan.owns
				o => typeof o !== 'string' || o.trim() === '',
			)
		)
			throw new Error(`Test suite ${suite.name} must declare non-empty repository-relative files or owns globs.`);
		for (const owner of new Set(/** @type {string[]} */ (suiteOwners))) {
			const norm = owner.replaceAll('\\', '/').replace(/\/+$/u, '');
			if (!norm || isAbsolute(norm) || norm === '..' || norm.startsWith('../') || norm.split('/').includes('..')) throw new Error(`Test suite ${suite.name} has an invalid owner: ${owner}`);
			if ((exactFiles || suite.modules?.includes(owner)) && !existsSync(resolve(root, norm))) throw new Error(`Test suite ${suite.name} lists a missing test or support file: ${norm}`);
			if (owners.has(norm)) throw new Error(`Test ownership overlaps: ${norm} is claimed by ${owners.get(norm)} and ${suite.name}.`);
			owners.set(norm, suite.name);
			for (const file of testFiles.filter(
				// @terra-test-source testing.runner.validate-test-plan.glob
				// @terra-test-source testing.runner.validate-test-plan.glob
				p => globRegex(norm).test(p),
			)) {
				const prev = ownedFiles.get(file);
				if (prev && prev !== suite.name) throw new Error(`Test file ownership overlaps: ${file} is claimed by ${prev} and ${suite.name}.`);
				ownedFiles.set(file, suite.name);
			}
		}
	}
	const omitted = testFiles.filter(
		// @terra-test-source testing.runner.validate-test-plan.unowned
		// @terra-test-source testing.runner.validate-test-plan.unowned
		f => !ownedFiles.has(f),
	);
	if (omitted.length) throw new Error(`Test files are not owned by any suite: ${omitted.join(', ')}`);
}

export const validTestPlan = validateTestPlan;

/**
 * Runs the requested suites serially and aggregates failures into one process result.
 *
 * @param {string} root - Absolute repository root.
 * @param {string} [manifest] - Repository-relative test manifest path.
 * @param {string[]} [req] - Optional suite names to run from the manifest.
 * @param {boolean} [sharedOnly] - Run only shared checks without custom suites.
 *
 * @return {{passed: number, failed: number, selected: string[]}}
 */
export function runTestPlan({ root, manifest, suites: req = [], sharedOnly = false }) {
	const absoluteRoot = resolve(root);
	const allSuites = /** @type {Array<{name: string, command: string, args?: string[], cwd?: string}>} */ ((sharedOnly ? emptyTestPlan : readTestPlan(absoluteRoot, manifest)).suites);
	const selected = sharedOnly ? [] : req.length ? allSuites.filter(s => req.includes(s.name)) : allSuites;
	const known = new Set(allSuites.map(s => s.name));
	const unknown = req.filter(n => !known.has(n));
	if (unknown.length) throw new Error(`Unknown test suite${unknown.length === 1 ? '' : 's'}: ${unknown.join(', ')}`);
	let passed = 0;
	let failed = 0;
	let skipped = 0;
	const sharedStatus = runLinearHist(absoluteRoot);
	if (sharedStatus === 'passed') passed++;
	else if (sharedStatus === 'failed') failed++;
	else skipped++;
	for (const suite of selected) {
		console.log(`\n[TEST] ${suite.name}`);
		const result = spawnSync(suite.command, suite.args ?? [], {
			cwd: resolve(absoluteRoot, suite.cwd ?? '.'),
			stdio: 'inherit',
			shell: process.platform === 'win32',
			env: process.env,
		});
		if (result.error || result.status !== 0) {
			failed += 1;
			console.error(`[FAIL] ${suite.name}${result.error ? `: ${result.error.message}` : ` (exit ${result.status ?? 1})`}`);
		} else {
			passed += 1;
			console.log(`[PASS] ${suite.name}`);
		}
	}
	console.log(`\nTest checks: ${passed} passed, ${failed} failed, ${skipped} skipped`);
	return {
		passed,
		failed,
		selected: ['shared:linear-history', ...selected.map(({ name: n }) => n)],
	};
}
