/**
 * packages/testing/src/acceptance.mjs
 * Reserve independent artifact roots and verify a named viewport matrix before combining phases.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync, realpathSync } from 'node:fs';
import { join, resolve, basename, sep } from 'node:path';
import { randomUUID } from 'node:crypto';

const STANDARD_VIEWPORTS = [
	['xs', 390, 844],
	['sm', 640, 800],
	['md', 768, 900],
	['lg', 1024, 768],
	['xl', 1280, 720],
	['2xl', 1536, 864],
];

/**
 * Validate the explicitly selected acceptance matrix without treating custom dimensions as standard evidence.
 *
 * @param catalog Named viewport catalog.
 * @param matrix Standard or supplemental run identity.
 *
 * @return Whether viewport names and dimensions satisfy the selected matrix policy.
 */
function validAcceptanceCatalog(catalog, matrix) {
	if (matrix === 'standard') {
		if (!catalog || typeof catalog !== 'object') return false;
		const entries = Object.entries(catalog);
		return (
			entries.length === STANDARD_VIEWPORTS.length &&
			STANDARD_VIEWPORTS.every(([n, w, h], i) => {
				const [actualName, size] = entries[i] || [];
				return actualName === n && size?.width === w && size?.height === h;
			})
		);
	}
	if (matrix !== 'supplement' || !catalog || typeof catalog !== 'object' || Array.isArray(catalog)) return false;
	const entries = Object.entries(catalog);
	return (
		entries.length > 0 &&
		entries.every(
			([n, v]) =>
				/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(n) &&
				!STANDARD_VIEWPORTS.some(([s]) => s === n) &&
				!['all', 'default', 'computer', 'desktop', 'phone', 'tablet', 'wide', 'mobile', '__proto__', 'constructor', 'prototype'].includes(n) &&
				Number.isSafeInteger(v?.width) &&
				v.width > 0 &&
				Number.isSafeInteger(v?.height) &&
				v.height > 0,
		)
	);
}

/**
 * Compare exact ordered named dimensions without conflating duplicate sizes.
 *
 * @param expected Prepared catalog.
 * @param actual Catalog recorded by a phase or reporter.
 *
 * @return Whether both catalogs contain the same names, order and dimensions.
 */
function sameAcceptanceCatalog(expected, actual) {
	if (!actual || typeof actual !== 'object') return false;
	return Object.keys(expected).join(',') === Object.keys(actual).join(',') && Object.entries(expected).every(([n, s]) => actual[n]?.width === s.width && actual[n]?.height === s.height);
}

/**
 * Reserve a new run without inheriting credentials or runner options.
 *
 * @param parent Directory for unique run folders.
 * @param phases Explicit phase names mapped to disjoint browser project names.
 * @param catalog Named viewport dimensions at the tested revision.
 * @param revision Source revision under test.
 * @param opts Optional native HTML report switch and explicit supplemental matrix mode.
 *
 * @return Root and environment overrides for each phase.
 */
export function prepareAcceptanceRun(parent, phases, catalog, revision, opts = {}) {
	const projects = Object.values(phases).flat();
	if (!opts || typeof opts !== 'object' || (opts.htmlReport !== undefined && typeof opts.htmlReport !== 'boolean') || (opts.matrix !== undefined && !['standard', 'supplement'].includes(opts.matrix)))
		throw new Error('Acceptance options require an optional boolean htmlReport and standard or supplement matrix.');
	const htmlReport = opts.htmlReport ?? true;
	const matrix = opts.matrix ?? 'standard';
	if (!revision || !projects.length || new Set(projects).size !== projects.length) throw new Error('A revision and disjoint projects are required.');
	if (!validAcceptanceCatalog(catalog, matrix)) {
		if (matrix === 'standard') throw new Error('Responsive acceptance requires exactly the six standard Terra viewports: xs, sm, md, lg, xl, 2xl.');
		throw new Error('Supplemental acceptance requires disjoint nonstandard names and positive integer viewport dimensions.');
	}
	const cells = projects.flatMap(p => Object.keys(catalog).map(n => p + '-' + n));
	if (new Set(cells).size !== cells.length) throw new Error('Acceptance project viewport names must be disjoint.');
	for (const [name, group] of Object.entries(phases)) {
		if (!/^[a-zA-Z0-9_-]+$/.test(name) || !Array.isArray(group) || !group.length || group.some(p => typeof p !== 'string' || !p)) throw new Error('Invalid acceptance phase.');
	}
	mkdirSync(parent, { recursive: true });
	const root = mkdtempSync(join(realpathSync(parent), 'acceptance-'));
	const runId = randomUUID();
	writeFileSync(join(root, 'plan.json'), JSON.stringify({ runId, revision, phases, catalog, htmlReport, matrix }), { flag: 'wx' });
	const environments = {};
	for (const name of Object.keys(phases)) {
		const dir = join(root, name);
		mkdirSync(dir);
		writeFileSync(join(dir, 'phase.json'), JSON.stringify({ runId, name, revision, htmlReport, matrix, catalog }), { flag: 'wx' });
		environments[name] = {
			TERRA_ACCEPTANCE_PHASE_DIR: dir,
			TERRA_SCREENSHOT_RUN_ID: runId,
			TERRA_SCREENSHOT_RUN_FINALIZE: '1',
			PW_VIEWPORTS: 'all',
			PLAYWRIGHT_JSON_OUTPUT_FILE: join(dir, 'playwright.json'),
			PLAYWRIGHT_HTML_OUTPUT_DIR: join(dir, 'html'),
		};
	}
	return { root, environments };
}

/**
 * Check phase provenance, completed reports, attempts and coverage without conflating equal dimensions.
 *
 * @param root Fresh directory returned by prepareAcceptanceRun.
 *
 * @return Validated attempts for the allAttempts slideshow writer.
 */
export function collectAcceptanceRun(root) {
	const read = file => JSON.parse(readFileSync(file, 'utf8'));
	const { runId, revision, phases, catalog, htmlReport = true, matrix = 'standard' } = read(join(root, 'plan.json'));
	if (!validAcceptanceCatalog(catalog, matrix)) throw new Error('Invalid acceptance catalog.');
	const results = [];
	for (const [name, projects] of Object.entries(phases)) {
		const dir = resolve(root, name);
		if (basename(dir) !== name || !dir.startsWith(resolve(root) + sep) || realpathSync(dir) !== dir) throw new Error('Invalid phase path.');
		const phase = read(join(dir, 'phase.json'));
		const marker = read(join(dir, 'captures', '.terra-playwright-run.json'));
		const payload = read(join(dir, 'outcomes.json'));
		if (
			phase.name !== name ||
			phase.revision !== revision ||
			(phase.htmlReport ?? true) !== htmlReport ||
			(phase.matrix ?? 'standard') !== matrix ||
			(phase.catalog !== undefined && !sameAcceptanceCatalog(catalog, phase.catalog)) ||
			(matrix === 'supplement' && !sameAcceptanceCatalog(catalog, payload.catalog)) ||
			[phase, marker, payload].some(e => e.runId !== runId) ||
			!marker.collectionFinished
		)
			throw new Error('Incomplete or unrelated acceptance phase: ' + name);
		if (htmlReport && !existsSync(join(dir, 'html', 'index.html'))) throw new Error('Missing HTML report in ' + name);
		const attempts = new Map();
		function visit(suite) {
			for (const spec of suite.specs ?? [])
				for (const test of spec.tests) {
					for (const attempt of test.results) {
						const key = JSON.stringify([spec.id, test.projectName, attempt.retry]);
						if (attempts.has(key)) throw new Error('Duplicate native attempt in ' + name);
						attempts.set(key, attempt.status);
					}
				}
			for (const nested of suite.suites ?? []) visit(nested);
		}
		visit(read(join(dir, 'playwright.json')));
		const cells = new Map();
		const observed = new Set();
		for (const row of payload.results) {
			const size = catalog[row.viewport];
			if (!projects.includes(row.project) || !Object.hasOwn(catalog, row.viewport) || row.viewportSize !== size.width + '×' + size.height) throw new Error('Unexpected project or viewport in ' + name);
			if (row.screenshot && (!existsSync(row.screenshot) || !realpathSync(row.screenshot).startsWith(realpathSync(join(dir, 'reports')) + sep)))
				throw new Error('Missing or foreign evidence in ' + name);
			const attempt = JSON.stringify([row.playwrightId, row.project + '-' + row.viewport, row.retry]);
			if (
				attempts.get(attempt) !== row.status &&
				!(row.status === 'interrupted' && !attempts.has(attempt) && marker.expectedTestIds.includes(row.playwrightId) && !marker.completedTestIds.includes(row.playwrightId))
			)
				throw new Error('Native status mismatch in ' + name);
			attempts.delete(attempt);
			observed.add(row.project);
			const key = JSON.stringify([row.project, row.file, row.groups, row.title, row.viewport]);
			const retries = cells.get(key) ?? new Set();
			if (retries.has(row.retry)) throw new Error('Duplicate attempt in ' + name);
			retries.add(row.retry);
			cells.set(key, retries);
			results.push(row);
		}
		for (const project of projects) if (!observed.has(project)) throw new Error('Missing project: ' + project);
		for (const key of cells.keys()) {
			const identity = JSON.parse(key).slice(0, -1);
			for (const viewport of Object.keys(catalog)) if (!cells.has(JSON.stringify([...identity, viewport]))) throw new Error('Missing named viewport: ' + viewport + ' for ' + identity.join(' / '));
		}
		if (attempts.size) throw new Error('Missing native attempts in ' + name);
		if (cells.size !== marker.expectedTestCount) throw new Error('Unexpected test inventory in ' + name);
	}
	return { runId, revision, results };
}
