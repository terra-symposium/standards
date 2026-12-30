/**
 * packages/reporting/tests/core.test.mjs
 * Locks the framework-neutral reporting data contracts.
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { diagnosticCount, normVisualStatus, orderedFiles, resultsForFile, statusCounts, statusLabel } from '@terra-symposium/reporting/core';

const reportResult = (file, status) => ({ file, status });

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
		import('node:fs/promises'), import('node:os'), import('node:path'), import('jszip'), import('../dist/lib/slideshow.js'),
	]);
	const root = await fs.mkdtemp(path.join(os.tmpdir(), 'reporting-seconds-'));
	try {
		const file = path.join(root, 'report.pptx');
		const budget = { warnMs: 2000, failMs: 5000 };
		const viewports = ['xs', 'sm', 'md', 'lg', 'xl', '2xl'];
		const results = viewports.map((viewport, index) => ({
			file: 'test.spec.ts', groups: 'test group', title: 'rendered test', project: 'browser',
			status: index === 2 ? 'skipped' : 'passed', retry: 0, screenshot: '', duration: index === 2 ? 0 : 1234,
			viewport, viewportSize: [390,640,768,1024,1280,1536][index] + '×900',
			visual: 'No visual surface', browserErrors: '', terminalErrors: '', error: '',
			loadMeasurements: index === 0 ? [
				{ name: 'test duration', kind: 'test', durationMs: 1234, grade: 'pass', budget },
				{ name: 'page load', kind: 'page', durationMs: 678, grade: 'pass', budget },
				{ name: 'operation', kind: 'operation', durationMs: 321, grade: 'pass', budget },
			] : [],
		}));
		await writeSlideshow(file, results, { loadTestingEnabled: true });
		const archive = await JSZip.loadAsync(await fs.readFile(file));
		const xml = await archive.file('ppt/slides/slide2.xml').async('string');
		assert.match(xml, /Test: 1\.23 s/);
		assert.match(xml, /Load \(max\): 0\.68 s/);
		assert.match(xml, /Test: --/);
		assert.match(xml, /Load \(max\): --/);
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
