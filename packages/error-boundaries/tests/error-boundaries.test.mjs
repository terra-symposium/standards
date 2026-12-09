/**
 * packages/error-boundaries/tests/error-boundaries.test.mjs
 * Verifies shared error-boundary exports and recovery behavior.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import test from 'node:test';
import { terraErrBoundaryIntegration } from '../dist/lib/astro-integration.js';
import { errStatusCopy } from '../dist/lib/astro.js';
import { errDigest } from '../dist/lib/next.js';
import { reportBoundaryErr } from '../dist/lib/report.js';
import { withErrBoundary } from '../dist/components/react.js';

// COMPONENTS
import React from 'react';
import { ErrBoundary } from '../dist/components/react.js';

// DATA
import { ERR_STATUS_COPY } from '../dist/lib/astro.js';

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

test('exports the shared boundary lifecycle and HOC', () => {
	assert.equal(typeof ErrBoundary, 'function');
	assert.equal(typeof withErrBoundary, 'function');
});

test('Astro integration injects a pre-hydration page boundary', () => {
	let injected;
	terraErrBoundaryIntegration().hooks['astro:config:setup']({
		injectScript: (stage, content) => {
			injected = { stage, content };
		},
	});
	assert.equal(injected.stage, 'before-hydration');
	assert.match(injected.content, /astro:hydration-error/u);
	assert.match(injected.content, /data-terra-hydration-fallback/u);
	assert.match(injected.content, /role', 'alert'/u);
});

test('captures component metadata and exposes reset-key recovery state', () => {
	const reports = [];
	const err = new Error('broken');
	assert.deepEqual(ErrBoundary.getDerivedStateFromError(err), { error: err });
	new ErrBoundary({ fallback: React.createElement('div'), onError: (reportedErr, report) => reports.push({ error: reportedErr, ...report }), resetKey: 'first' }).componentDidCatch(err, {
		componentStack: '\n    at Panel',
	});
	assert.deepEqual(reports, [{ error: err, name: 'Component', componentStack: '\n    at Panel' }]);
	assert.equal(
		withErrBoundary(
			/**
			 * Supplies a small component for checking the generated HOC display name.
			 *
			 * @return A React element used by the error-boundary wrapper.
			 */
			function Panel() {
				return React.createElement('div');
			},
			'Panel',
		).displayName,
		'withErrBoundary(Panel)',
	);
});

test('reports only after the configured receiver accepts a boundary failure', async () => {
	// hygiene-ignore single-use -- The browser globals must be restored after this test's mocks.
	const origGlobals = { window: globalThis.window, fetch: globalThis.fetch };
	const submissions = [];
	try {
		globalThis.window = { location: { pathname: '/docs/example/' }, __terraBoundaryReporting: { endpoint: '/api/error-report', site: 'docs' } };
		globalThis.fetch = async (url, req) => {
			submissions.push({ url, body: JSON.parse(req.body) });
			return { ok: true };
		};
		assert.equal(await reportBoundaryErr(new Error('broken'), 'Panel'), true);
		assert.equal(submissions[0].url, '/api/error-report');
		assert.equal(submissions[0].body.route, '/docs/example/');
		assert.equal(submissions[0].body.component, 'Panel');
		globalThis.window.__terraBoundaryReporting.delivery = 'email';
		assert.equal(await reportBoundaryErr(new Error('mail'), 'Panel'), true);
		assert.equal(submissions[1].body.delivery, 'email');
		globalThis.fetch = async () => ({ ok: false });
		assert.equal(await reportBoundaryErr(new Error('broken'), 'Panel'), false);
		globalThis.fetch = async () => {
			throw new Error('offline');
		};
		assert.equal(await reportBoundaryErr(new Error('broken'), 'Panel'), false);
	} finally {
		Object.assign(globalThis, origGlobals);
	}
});
