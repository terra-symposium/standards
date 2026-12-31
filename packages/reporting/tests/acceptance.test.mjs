/**
 * packages/reporting/tests/acceptance.test.mjs
 * Verify Playwright's native lifecycle, run isolation and visible PowerPoint evidence without a browser or server.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import sharp from 'sharp';
import { prepareAcceptanceRun, collectAcceptanceRun } from '../../testing/src/index.mjs';
import { writeSlideshow } from '../dist/lib/slideshow.js';

// COMPONENTS
import ProgressReporter from '../dist/lib/playwright.js';
import JSZip from 'jszip';

// DATA
import { VISUAL_VIEWPORTS } from '../dist/lib/viewports.js';

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

test('acceptance combines distinct named viewports and shows retries, skips, failures and missing evidence', async () => {
	const root = mkdtempSync(join(tmpdir(), 'terra-matrix-'));
	const fixture = mkdtempSync(join(process.cwd(), 'acceptance-fixture-'));
	try {
		const catalog = VISUAL_VIEWPORTS;
		const phases = { public: ['screens'], local: ['members'] };
		assert.throws(() => prepareAcceptanceRun(root, phases, { phone: { width: 400, height: 800 } }, 'fixture'), /exactly the six standard Terra viewports/u);
		assert.throws(() => prepareAcceptanceRun(root, phases, { ...catalog, xs: { width: 400, height: 800 } }, 'fixture'), /exactly the six standard Terra viewports/u);
		const plan = prepareAcceptanceRun(root, phases, catalog, 'fixture');
		const other = prepareAcceptanceRun(root, phases, catalog, 'fixture', {
			htmlReport: false,
		});
		assert.notEqual(plan.root, other.root);
		writeFileSync(
			join(fixture, 'example.spec.mjs'),
			`
 import {test} from '@playwright/test';
 test('retry flow',async({},info)=>{
 if(!info.retry)throw Error('deliberate retry');
 await info.attach('screenshot',{body:Buffer.from('${(
		await sharp(Buffer.from([255, 0, 0, 0, 0, 255, 0, 255, 0, 255, 255, 255]), {
			raw: { width: 2, height: 2, channels: 3 },
		})
			.resize(100, 100)
			.png()
			.toBuffer()
 ).toString('base64')}','base64'),contentType:'image/png'});
 });
 test('skip flow',()=>test.skip(true,'fixture unavailable'));
 test('uniform flow',async({},info)=>info.attach('screenshot',{body:Buffer.from('${(
		await sharp({
			create: { width: 100, height: 100, channels: 3, background: 'white' },
		})
			.png()
			.toBuffer()
 ).toString('base64')}','base64'),contentType:'image/png'}));
 test('failure flow',()=>{throw Error('deliberate failure')});
 `,
		);
		const cfg = join(fixture, 'playwright.config.mjs');
		writeFileSync(
			cfg,
			`
 import {withResponsivePlaywright} from '${new URL('../dist/lib/viewports.js', import.meta.url).href}';
 export default withResponsivePlaywright({workers:1,retries:1,testMatch:process.env.FIXTURE_MATCH || 'example.spec.mjs',projects:[{name:process.env.FIXTURE_PROJECT}],reporter:[['html',{outputFolder:'unused'}],['json',{outputFile:'unused.json'}]]},{viewportPolicy:'declared',loadTesting:{enabled:false}});
 `,
		);
		writeFileSync(join(fixture, 'smoke.setup.spec.mjs'), "import {test} from '@playwright/test'; test('single setup smoke',()=>{});\n");
		for (const [name, [project]] of Object.entries(phases)) {
			const result = spawnSync(process.execPath, [createRequire(import.meta.url).resolve('@playwright/test/cli'), 'test', '--config', cfg], {
				env: {
					...process.env,
					...plan.environments[name],
					FIXTURE_PROJECT: project,
					PW_VIEWPORTS: 'xs',
				},
				encoding: 'utf8',
			});
			assert.equal(result.status, 1, result.stderr);
			assert.ok(existsSync(join(plan.root, name, 'outcomes.json')), result.stderr + result.stdout);
			assert.ok(existsSync(join(plan.root, name, 'html/index.html')));
			const report = JSON.parse(readFileSync(join(plan.root, name, 'playwright.json'), 'utf8'));
			assert.deepEqual([report.stats.unexpected, report.stats.flaky, report.stats.skipped, report.stats.expected], [6, 6, 6, 6]);
		}
		const smoke = spawnSync(process.execPath, [createRequire(import.meta.url).resolve('@playwright/test/cli'), 'test', '--config', cfg], {
			env: {
				...process.env,
				...other.environments.local,
				FIXTURE_PROJECT: 'smoke-setup',
				FIXTURE_MATCH: 'smoke.setup.spec.mjs',
			},
			encoding: 'utf8',
		});
		assert.equal(smoke.status, 0, smoke.stderr + smoke.stdout);
		assert.ok(existsSync(join(other.root, 'local', 'playwright.json')));
		assert.equal(existsSync(join(other.root, 'local', 'html/index.html')), false);
		const { results } = collectAcceptanceRun(plan.root);
		assert.equal(results.length, 72);
		assert.equal(results.filter(r => r.screenshot).length, 12);
		const file = join(plan.root, 'combined.pptx');
		await writeSlideshow(file, results, { allAttempts: true });
		const zip = await JSZip.loadAsync(readFileSync(file));
		const slides = await Promise.all(zip.file(/^ppt\/slides\/slide\d+\.xml$/).map(e => e.async('string')));
		assert.equal(slides.length, 12);
		assert.equal((slides.join('').match(/<p:pic>/g) || []).length, 12);
		const notes = await Promise.all(zip.file(/^ppt\/notesSlides\/notesSlide\d+\.xml$/).map(e => e.async('string')));
		assert.ok(notes.join('').includes('retry 1'));
		for (const msg of ['Uniform screenshot omitted', 'fixture unavailable', 'deliberate failure', 'deliberate retry']) assert.ok(notes.join('').includes(msg), msg);
		const inventory = join(plan.root, 'public/outcomes.json');
		const payload = JSON.parse(readFileSync(inventory, 'utf8'));
		writeFileSync(inventory, JSON.stringify({ ...payload, runId: 'foreign' }));
		assert.throws(() => collectAcceptanceRun(plan.root), /unrelated/);
		writeFileSync(
			inventory,
			JSON.stringify({
				...payload,
				results: payload.results.filter(r => r.viewport !== 'xs'),
			}),
		);
		assert.throws(() => collectAcceptanceRun(plan.root), /Missing named viewport/);
		writeFileSync(
			inventory,
			JSON.stringify({
				...payload,
				results: payload.results.map((r, i) => (i ? r : { ...r, status: 'timedOut' })),
			}),
		);
		assert.throws(() => collectAcceptanceRun(plan.root), /Native status mismatch/);
		writeFileSync(inventory, JSON.stringify(payload));
		assert.equal(collectAcceptanceRun(plan.root).results.length, 72);
		if (process.env.TERRA_KEEP_SYNTHETIC === '1') console.log(file);
	} finally {
		rmSync(fixture, { recursive: true, force: true });
		if (process.env.TERRA_KEEP_SYNTHETIC !== '1') rmSync(root, { recursive: true, force: true });
	}
});

test('failed slideshow writes leave the collection marker unfinished', async () => {
	const root = mkdtempSync(join(tmpdir(), 'terra-unfinished-'));
	try {
		const reporter = new ProgressReporter({
			outputRoot: root,
			slideshowFile: 'images',
			screenshotOnlySlideshow: false,
			loadTesting: { enabled: false },
		});
		reporter.onBegin(
			{},
			{
				allTests: () => [
					{
						id: 'interrupted',
						title: 'did not start',
						location: { file: 'test.spec.ts' },
						titlePath: () => ['test.spec.ts', 'did not start'],
						parent: { project: () => ({ name: 'screen-xl' }) },
					},
				],
			},
		);
		await assert.rejects(reporter.onEnd(), /EISDIR|directory/);
		const marker = JSON.parse(readFileSync(join(root, 'screenshots', '.terra-playwright-run.json'), 'utf8'));
		assert.equal(marker.collectionFinished, false);
		assert.equal(marker.finishedAt, undefined);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('supplemental acceptance proves equal-size named cells independently and paginates without changing standard evidence', async () => {
	const root = mkdtempSync(join(tmpdir(), 'terra-supplement-matrix-'));
	const fixture = mkdtempSync(join(process.cwd(), 'acceptance-fixture-'));
	try {
		const catalog = {
			'under-boundary': { width: 639, height: 844 },
			'at-boundary': { width: 640, height: 844 },
			'over-boundary': { width: 641, height: 844 },
			'density-compact': { width: 1366, height: 768 },
			'login-compact': { width: 1366, height: 768 },
			'density-standard': { width: 1536, height: 864 },
			'login-standard': { width: 1536, height: 864 },
		};
		const phases = { screens: ['screen'] };
		assert.throws(() => prepareAcceptanceRun(root, phases, catalog, 'fixture'), /six standard Terra viewports/u);
		assert.throws(() => prepareAcceptanceRun(root, phases, { xs: { width: 390, height: 844 } }, 'fixture', { matrix: 'supplement' }), /nonstandard names/u);
		assert.throws(() => prepareAcceptanceRun(root, phases, { custom: { width: 1.5, height: 800 } }, 'fixture', { matrix: 'supplement' }), /positive integer/u);
		const plan = prepareAcceptanceRun(root, phases, catalog, 'fixture', { matrix: 'supplement', htmlReport: false });
		writeFileSync(
			join(fixture, 'example.spec.mjs'),
			`import {test, expect} from '@playwright/test';
 test('named viewport', async ({}, info) => {
  expect(info.project.use.viewport).toBeDefined();
  await info.attach('screenshot', {body: Buffer.from('${(
		await sharp(Buffer.from([255, 0, 0, 0, 0, 255, 0, 255, 0, 255, 255, 255]), { raw: { width: 2, height: 2, channels: 3 } })
			.resize(100, 100)
			.png()
			.toBuffer()
	).toString('base64')}', 'base64'), contentType:'image/png'});
 });`,
		);
		const cfg = join(fixture, 'playwright.config.mjs');
		writeFileSync(
			cfg,
			`import {withResponsivePlaywright} from '${new URL('../dist/lib/viewports.js', import.meta.url).href}';
 export default withResponsivePlaywright({workers:1,projects:[{name:'screen'}]},{viewportCatalog:JSON.parse(process.env.FIXTURE_CATALOG), loadTesting:{enabled:false}});`,
		);
		const env = { ...process.env, ...plan.environments.screens, FIXTURE_CATALOG: JSON.stringify(catalog) };
		const rejected = spawnSync(process.execPath, [createRequire(import.meta.url).resolve('@playwright/test/cli'), 'test', '--config', cfg, '--list'], {
			env: { ...env, FIXTURE_CATALOG: JSON.stringify({ ...catalog, 'login-standard': { width: 1, height: 1 } }) },
			encoding: 'utf8',
		});
		assert.notEqual(rejected.status, 0);
		assert.match(rejected.stderr + rejected.stdout, /exact prepared named viewport catalog/u);
		const ran = spawnSync(process.execPath, [createRequire(import.meta.url).resolve('@playwright/test/cli'), 'test', '--config', cfg], { env, encoding: 'utf8' });
		assert.equal(ran.status, 0, ran.stderr + ran.stdout);
		const { results } = collectAcceptanceRun(plan.root);
		assert.equal(results.length, 7);
		assert.equal(results.filter(r => r.viewportSize === '1366×768').length, 2);
		assert.equal(new Set(results.map(r => r.viewport)).size, 7);
		assert.ok(results.every(r => r.screenshot && existsSync(r.screenshot)));
		const file = join(plan.root, 'combined.pptx');
		await writeSlideshow(file, [...Object.entries(VISUAL_VIEWPORTS).map(([n, s]) => ({ ...results[0], viewport: n, viewportSize: s.width + '×' + s.height })), ...results], { allAttempts: true });
		const slides = await Promise.all((await JSZip.loadAsync(readFileSync(file))).file(/^ppt\/slides\/slide\d+\.xml$/).map(e => e.async('string')));
		assert.equal(slides.length, 3);
		assert.deepEqual(
			slides.map(x => (x.match(/<p:pic>/g) || []).length),
			[6, 6, 1],
		);
		assert.ok(!slides[0].includes('Supplemental'));
		assert.ok(slides[1].includes('Supplemental 1/2'));
		assert.ok(slides[2].includes('Supplemental 2/2'));
		if (process.env.TERRA_KEEP_SYNTHETIC === '1') console.log(file);
	} finally {
		rmSync(fixture, { recursive: true, force: true });
		if (process.env.TERRA_KEEP_SYNTHETIC !== '1') rmSync(root, { recursive: true, force: true });
	}
});
