/**
 * packages/reporting/tests/core.test.mjs
 * Locks the framework-neutral reporting data contracts.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import test from 'node:test';
import { diagnosticCount, normVisualStatus, orderedFiles, resultsForFile, statusCounts, statusLabel } from '@terra-symposium/reporting/core';

/**
 * Creates the minimal report result shape used by framework-neutral contract tests.
 *
 * @param file Feature file path.
 * @param status Observed result status.
 *
 * @returns The result fixture.
 */
const reportResult = (file, status) => ({ file, status });

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

// @terra-test-id reporting.core.norm-visual-status
test('reporting.core.norm-visual-status keeps supported statuses and defaults unknown values to failed', () => {
	assert.equal(normVisualStatus('passed'), 'passed');
	assert.equal(normVisualStatus('timedOut'), 'timedOut');
	assert.equal(normVisualStatus(''), 'failed');
	assert.equal(normVisualStatus('unexpected'), 'failed');
});

// @terra-test-id reporting.core.status-label
test('reporting.core.status-label formats timeouts and keeps other status labels', () => {
	assert.equal(statusLabel('timedOut'), 'timed out');
	assert.equal(statusLabel('passed'), 'passed');
});

// @terra-test-id reporting.core.diagnostic-count
test('reporting.core.diagnostic-count ignores empty diagnostic lines', () => {
	assert.equal(diagnosticCount(''), 0);
	assert.equal(diagnosticCount('one\n\ntwo\n'), 2);
});

// @terra-test-id reporting.core.status-counts
test('reporting.core.status-counts initializes every status and counts observed results', () => {
	assert.deepEqual(statusCounts([]), { passed: 0, failed: 0, timedOut: 0, skipped: 0, interrupted: 0 });
	assert.deepEqual(statusCounts([reportResult('a', 'passed'), reportResult('b', 'timedOut'), reportResult('c', 'passed')]), { passed: 2, failed: 0, timedOut: 1, skipped: 0, interrupted: 0 });
});

// @terra-test-id reporting.core.ordered-files
test('reporting.core.ordered-files retains order and emits each configured or observed file once', () => {
	const run = {
		featureFiles: ['configured-b.spec.ts', 'absent.spec.ts', 'configured-a.spec.ts', 'configured-b.spec.ts'],
		results: [reportResult('configured-a.spec.ts', 'passed'), reportResult('extra.spec.ts', 'failed'), reportResult('configured-b.spec.ts', 'passed'), reportResult('extra.spec.ts', 'timedOut')],
	};
	assert.deepEqual(orderedFiles(run), ['configured-b.spec.ts', 'configured-a.spec.ts', 'extra.spec.ts']);
	assert.deepEqual(orderedFiles({ featureFiles: [], results: [] }), []);
});

// @terra-test-id reporting.core.results-for-file
test('reporting.core.results-for-file selects only the requested feature file', () => {
	const first = reportResult('a.spec.ts', 'passed');
	const second = reportResult('b.spec.ts', 'failed');
	const run = { results: [first, second, reportResult('a.spec.ts', 'skipped')] };
	assert.deepEqual(resultsForFile(run, 'a.spec.ts'), [first, run.results[2]]);
	assert.deepEqual(resultsForFile(run, 'missing.spec.ts'), []);
});

// @terra-test-id reporting.core.full-slideshow-visible-seconds
test('reporting.core.full-slideshow-visible-seconds preserves all viewport rows and labels test and actual load separately', async () => {
	const [{ default: fs }, { default: os }, { default: path }, { default: JSZip }, { writeSlideshow }] = await Promise.all([
		import('node:fs/promises'),
		import('node:os'),
		import('node:path'),
		import('jszip'),
		import('../dist/lib/slideshow.js'),
	]);
	const root = await fs.mkdtemp(path.join(os.tmpdir(), 'reporting-seconds-'));
	try {
		const file = path.join(root, 'report.pptx');
		const budget = { warnMs: 2000, failMs: 5000 };
		const viewports = ['xs', 'sm', 'md', 'lg', 'xl', '2xl'];
		const results = viewports.map((v, i) => ({
			file: 'test.spec.ts',
			groups: 'test group',
			title: 'rendered test',
			project: 'browser',
			description: 'Verify the real dashboard contents.',
			status: i === 2 ? 'skipped' : i === 1 ? 'failed' : 'passed',
			retry: 0,
			screenshot: '',
			duration: i === 2 ? 0 : 1234,
			viewport: v,
			viewportSize: [390, 640, 768, 1024, 1280, 1536][i] + '×900',
			visual: 'No visual surface',
			browserErrors: i === 1 ? 'Browser diagnostic A\nBrowser diagnostic B' : '',
			terminalErrors: i === 1 ? 'Private terminal diagnostic' : '',
			error: i === 1 ? 'Detailed failure message' : '',
			loadMeasurements:
				i === 0
					? [
							{ name: 'test duration', kind: 'test', durationMs: 1234, grade: 'pass', budget },
							{ name: 'page load', kind: 'page', durationMs: 678, grade: 'pass', budget },
							{ name: 'operation', kind: 'operation', durationMs: 321, grade: 'pass', budget },
						]
					: i === 3
						? [{ name: 'slow operation', kind: 'operation', durationMs: 6200, grade: 'fail', budget }]
						: [],
		}));
		await writeSlideshow(file, results, { loadTestingEnabled: true });
		const archive = await JSZip.loadAsync(await fs.readFile(file));
		const xml = await archive.file('ppt/slides/slide2.xml').async('string');
		assert.match(xml, /Test: 1\.23 s/);
		assert.match(xml, /Load \(max\): 0\.68 s/);
		assert.match(xml, /Test: --/);
		assert.match(xml, /Load \(max\): --/);
		assert.match(xml, /Verify the real dashboard contents/);
		assert.match(xml, /1 test failure · 1 timing failure · 4 warnings · 1 skipped/);
		assert.match(xml, /FFF1F2/);
		assert.match(xml, /⚠️/);
		assert.match(xml, /Slow/);
		assert.doesNotMatch(xml, /Detailed failure message|Private terminal diagnostic|Browser diagnostic|Load fail|sm · 640×900 · failed/);
		assert.equal(archive.file('ppt/slides/slide3.xml'), null);
		const notes = await archive.file('ppt/notesSlides/notesSlide2.xml').async('string');
		assert.match(notes, /Detailed failure message/);
		assert.match(notes, /Private terminal diagnostic/);
		assert.match(notes, /Browser diagnostic A/);
		assert.match(notes, /slow operation/);
		assert.match(notes, /1\/6 viewport test failures; 1\/6 viewport timing failures/);
		assert.match(notes, /4 warning items/);
		assert.equal((xml.match(/SCREENSHOT MISSING/g) || []).length, 6);
		let position = -1;
		for (const viewport of viewports) {
			const next = xml.indexOf(viewport + ' ·', position + 1);
			assert.ok(next > position, viewport + ' must appear in ascending viewport order');
			position = next;
		}
	} finally {
		await fs.rm(root, { recursive: true, force: true });
	}
});

// @terra-test-id reporting.core.slideshow.warning-tone-and-retries
test('reporting.core.slideshow uses caution for warning-only final retries and retains legacy hierarchy', async () => {
	const [{ default: fs }, { default: os }, { default: path }, { default: JSZip }, { writeSlideshow }] = await Promise.all([
		import('node:fs/promises'),
		import('node:os'),
		import('node:path'),
		import('jszip'),
		import('../dist/lib/slideshow.js'),
	]);
	const root = await fs.mkdtemp(path.join(os.tmpdir(), 'reporting-warning-tone-'));
	try {
		const file = path.join(root, 'report.pptx');
		const result = {
			file: 'warning.spec.ts',
			groups: 'Existing test hierarchy',
			title: 'warn only',
			project: 'browser',
			status: 'passed',
			retry: 1,
			screenshot: '',
			duration: 2800,
			viewport: 'xs',
			viewportSize: '390×900',
			visual: 'No visual surface',
			browserErrors: '',
			terminalErrors: '',
			error: '',
			loadMeasurements: [{ name: 'test duration', kind: 'test', durationMs: 2800, grade: 'warning', budget: { warnMs: 2000, failMs: 5000 } }],
		};
		await writeSlideshow(file, [result, { ...result, status: 'failed', retry: 0, error: 'Earlier retry error' }], { loadTestingEnabled: false });
		const archive = await JSZip.loadAsync(await fs.readFile(file));
		const xml = await archive.file('ppt/slides/slide1.xml').async('string');
		assert.match(xml, /FFFBEB/);
		assert.doesNotMatch(xml, /FFF1F2/);
		assert.match(xml, /0 test failures · 0 timing failures · 1 warning/);
		assert.match(xml, /Existing test hierarchy/);
		assert.match(xml, /⚠️/);
		assert.match(xml, /Test: 2\.80 s/);
		assert.doesNotMatch(await archive.file('ppt/notesSlides/notesSlide1.xml').async('string'), /Earlier retry error/);
		assert.equal(archive.file('ppt/slides/slide2.xml'), null);
	} finally {
		await fs.rm(root, { recursive: true, force: true });
	}
});
