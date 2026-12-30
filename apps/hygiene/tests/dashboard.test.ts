/**
 * apps/hygiene/tests/dashboard.test.ts
 * Checks the dashboard data and presentation contract without relying on a deployed application.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import test from 'node:test';
import { date, percent, year } from '../src/components/Dashboard.tsx';

// COMPONENTS
import Dashboard, { LineChart } from '../src/components/Dashboard.tsx';

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

void test('dashboard.hygiene.percent rounds fractional rates and marks unavailable data', () => {
	// @test dashboard.hygiene.percent
	assert.equal(percent(null), '—');
	assert.equal(percent(0.994), '99%');
	assert.equal(percent(0.995), '100%');
});

void test('dashboard.hygiene.date formats a localized short date', () => {
	// @test dashboard.hygiene.date
	const fmt = date('2026-06-17T12:00:00.000Z');
	assert.match(fmt, /2026/u);
	assert.match(fmt, /Jun/u);
});

void test('dashboard.hygiene.year groups timestamps by their UTC year', () => {
	// @test dashboard.hygiene.year
	assert.equal(year('2025-12-31T23:30:00-02:00'), '2026');
});

void test('dashboard.hygiene.line-chart renders an accessible empty state and scaled points', () => {
	// @test dashboard.hygiene.line-chart
	const empty = renderToStaticMarkup(createElement(LineChart, { values: [], color: '#123456', label: 'Source lines' }));
	assert.match(empty, /No data yet/u);

	const chart = renderToStaticMarkup(createElement(LineChart, { values: [10, 20, 15], color: '#123456', label: 'Source lines' }));
	assert.match(chart, /role="img"/u);
	assert.match(chart, /aria-label="Source lines"/u);
	assert.match(chart, /points="0,168 350,12 700,90"/u);
});

void test('dashboard.hygiene.loading-state renders the repository loading message', () => {
	// @test dashboard.hygiene.loading-state
	const markup = renderToStaticMarkup(createElement(Dashboard));
	assert.match(markup, /Loading repository hygiene…/u);
});
