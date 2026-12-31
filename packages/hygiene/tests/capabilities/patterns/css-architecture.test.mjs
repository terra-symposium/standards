/**
 * packages/hygiene/tests/capabilities/patterns/css-architecture.test.mjs
 * Exercises CSS ownership against actual repository selector patterns and CLI policy.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createHygieneCfg, cssArchitectureFindings, inspectCssArchitecture } from '../../../dist/index.js';
import { fixtureFile, fixtureRoot } from '../../../support/fixtures.mjs';

// DATA
import { HYGIENE_CHECK_NAMES } from '../../../dist/capabilities/core/index.js';

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

test('retains actual global CRM typography and dark palette, Terra content prose and framework setup', () => {
	assert.deepEqual(
		inspectCssArchitecture(
			'src/styles/globals.css',
			[
				'@import "tailwindcss";',
				'@source "../components";',
				'@custom-variant dark (&:is(.dark *));',
				'@theme inline { --color-primary-1: rgb(var(--primary-1)); --font-sans: "Geist"; --breakpoint-wide: 90rem; }',
				'@font-face { font-family: "Geist"; src: url("/fonts/geist.woff2"); font-weight: 100 900; }',
				':root { --font-geist-sans: "Geist"; --salesphere-rail-start: 255 255 255; --primary-1: 255 255 255; --radius: 0.5rem; }',
				'@media (prefers-color-scheme: dark) { :root:not(.light, .dark) { --primary-1: 43 22 13; } }',
				'@layer components { .h1 { @apply text-primary-12 text-3xl font-extrabold tracking-tight sm:text-4xl; font-family: var(--font-geist-sans); } }',
				':is(.prose aside) { @apply mb-10 mt-0 flow-root; }',
				'.prose { @apply text-primary-11 max-w-3xl text-base leading-7; }',
				'.prose :where(p) { @apply my-5; }',
				'@media print { .prose { aside { break-inside: avoid; } :is(ul, ol) { @apply my-2; } } }',
				'.prose div.p { margin-top: 1.25em; margin-bottom: 1.25em; }',
				'@keyframes slide { from { transform: translateX(0); } to { transform: translateX(100%); } }',
				'@property --fraction { syntax: "<number>"; initial-value: 0; inherits: false; }',
			].join('\n'),
		),
		[],
	);
});

test('retains actual semantic Terra prose and palette scope, not generated editor chrome or module overrides', () => {
	assert.deepEqual(
		inspectCssArchitecture(
			'astro/src/styles/prose.css',
			[
				':is(.prose aside, aside.copy) { margin-block: 1.5em; }',
				':is(.prose aside, aside.copy) { :is(th, td)[colspan] { padding: 1em; } }',
				'.copy > p:last-child:has(> br:only-child) { margin: 0; }',
				':is(aside, .gray, .purple) { &[data-docs-aside="note"] { --primary-1: 255 255 255; --primary-12: var(--gray-12); } }',
				'@media (prefers-color-scheme: dark) { html:not(.light, [data-theme="light"]) aside { --primary-6: 104 73 42; } }',
				':is(.prose, .copy, [class*="_contentEditable_"]) { display: flex; }',
				'.copy .toolbar { display: grid; }',
				'aside { --primary-width: 2rem; background: red; }',
			].join('\n'),
			['prose', 'copy'],
		).map(f => f.property),
		['display', 'display', '--primary-width', 'background'],
	);
	assert.deepEqual(
		inspectCssArchitecture('astro/src/components/aside.module.css', 'aside { --primary-1: 255 255 255; }').map(f => f.property),
		['--primary-1'],
	);
});

test('flags website hero layout, media query, nested selector, CSS module, and @apply with exact location', () => {
	const result = inspectCssArchitecture(
		'src/styles/home-parity.module.css',
		[
			'.heroBand {',
			'  position: relative;',
			'  isolation: isolate;',
			'  background: var(--grey-100);',
			'  overflow: hidden;',
			'}',
			'@media (min-width: 901px) { .heroBand > section { padding-bottom: 72px; } }',
			'.salesLinks { display: flex; @apply gap-2; }',
			'.home :global(#how-it-works) { padding-block: 36px 28px; }',
		].join('\n'),
	);
	assert.deepEqual(
		result.map(f => f.property),
		['position', 'isolation', 'background', 'overflow', 'padding-bottom', 'display', '@apply', 'padding-block'],
	);
	assert.deepEqual([result[0].file, result[0].line, result[0].column, result[0].selector, result[0].suggestion], ['src/styles/home-parity.module.css', 2, 3, '.heroBand', 'relative']);
	assert.match(result[4].selector, /@media \(min-width: 901px\) → \.heroBand > section/u);
	assert.equal(result[5].suggestion, 'flex');
	assert.equal(result[4].suggestion, undefined);
	assert.deepEqual(
		inspectCssArchitecture('src/styles/fonts.module.css', '.h1 { font-weight: 600; }').map(f => f.property),
		['font-weight'],
	);
});

test('does not treat a prose filename, nested component, pseudo, mixed selector or custom token as an exemption', () => {
	const result = inspectCssArchitecture(
		'astro/src/styles/prose.css',
		[
			'.flow { @apply isolate; }',
			'.flow .react-flow__controls { z-index: 40 !important; }',
			'.toolbar-scroll { container-name: docs-toolbar; container-type: scroll-state; }',
			'@container docs-toolbar scroll-state(stuck: top) { .toolbar-backdrop { display: block; } }',
			'.prose .toolbar { display: grid; }',
			'.prose p { position: absolute; @apply md:flex; }',
			'.prose p, .panel { margin: 2rem; }',
			'.panel:not(.prose) { display: grid; }',
			':root { --page-width: 1280px; --primary-width: 12px; }',
			'.panel { p { font-size: 2rem; } }',
			'.animate-crt { &::after { position: absolute; content: ""; } }',
			'@utility grid-shell { display: grid; }',
			'.h1 { @apply mb-6 text-balance font-serif text-5xl italic; }',
		].join('\n'),
	);
	assert.deepEqual(
		result.map(f => f.property),
		[
			'@apply',
			'z-index',
			'container-name',
			'container-type',
			'display',
			'display',
			'position',
			'@apply',
			'margin',
			'display',
			'--page-width',
			'--primary-width',
			'font-size',
			'position',
			'content',
			'display',
			'@apply',
		],
	);
	assert.equal(result[1].suggestion, undefined, 'important declarations must not get a possibly inequivalent suggestion');
});

test('limits CSS-only exceptions to a single declaration with a concrete allowed reason', () => {
	assert.deepEqual(
		inspectCssArchitecture(
			'src/styles/route.css',
			[
				'.vendor {',
				'  /* hygiene-ignore css-architecture -- host-integration: vendor-generated controls have no authored markup */',
				'  z-index: 40;',
				'  display: grid;',
				'  /* hygiene-ignore css-architecture -- layout */',
				'  padding: 2rem;',
				'}',
				'/* hygiene-ignore css-architecture -- browser-only: browser pseudo element has required native behavior */',
				'.another { position: relative; }',
				'.nojs {',
				'  /* hygiene-ignore css-architecture -- no-script: actual input state is provided without JavaScript and no supported utility equivalent exists */',
				'  display: none;',
				'  /* hygiene-ignore css-architecture -- browser-only: short */',
				'  position: sticky;',
				'}',
			].join('\n'),
		).map(f => f.property),
		['display', 'padding', 'position', 'position'],
	);
	assert.equal(inspectCssArchitecture('src/styles/broken.css', '.panel { display grid; }')[0].property, '(syntax)');
	assert.deepEqual(inspectCssArchitecture('src/styles/prose.css', '.rich-text p { margin-block: 1em; }', 'rich-text'), []);
});

test('scopes authored CSS even if legacy extension configuration omitted CSS, respects opt-out and never writes', () => {
	const root = fixtureRoot('hygiene-css-architecture-');
	fixtureFile(root, 'src/styles/global.css', '.hero { display: grid; }');
	fixtureFile(root, 'src/dist/generated.css', '.hero { display: flex; }');
	fixtureFile(root, 'outside/ignored.css', '.hero { gap: 8px; }');
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.tsx'],
		cssArchitecture: {},
	});
	assert.equal(cssArchitectureFindings(cfg).length, 1);
	assert.equal(cssArchitectureFindings({ ...cfg, cssArchitecture: undefined }).length, 0);
	assert.equal(
		cssArchitectureFindings({
			...cfg,
			enabledChecks: { 'css-architecture': false },
		}).length,
		0,
	);
	assert.ok(HYGIENE_CHECK_NAMES.includes('css-architecture'));
	assert.equal(readFileSync(root + '/src/styles/global.css', 'utf8'), '.hero { display: grid; }');
	const schema = JSON.parse(readFileSync(fileURLToPath(new URL('../../../hygiene.schema.json', import.meta.url)), 'utf8'));
	assert.equal(schema.properties.cssArchitecture.additionalProperties, false);
	assert.equal(schema.$defs.checkToggles.properties['css-architecture'].type, 'boolean');
});

test('focused CLI, capability CLI, and strict aggregate report actual CSS ownership failure', () => {
	const root = fixtureRoot('hygiene-css-architecture-cli-');
	fixtureFile(
		root,
		'hygiene.json',
		JSON.stringify({
			sourceRoots: ['src'],
			extensions: ['.css'],
			cssArchitecture: {},
			enabledChecks: Object.fromEntries(HYGIENE_CHECK_NAMES.map(n => [n, n === 'css-architecture'])),
		}),
	);
	fixtureFile(root, 'src/styles/global.css', '.hero { display: grid; }');
	const runner = fileURLToPath(new URL('../../../dist/lib/runner.js', import.meta.url));
	const focused = spawnSync(process.execPath, [runner, 'css-architecture', '--all', '--fix'], { cwd: root, encoding: 'utf8' });
	assert.equal(focused.status, 1, focused.stdout + focused.stderr);
	assert.match(focused.stdout + focused.stderr, /src\/styles\/global.css:1:9.*\.hero: display/u);
	const capability = spawnSync(process.execPath, [fileURLToPath(new URL('../../../dist/capabilities/patterns/cli.js', import.meta.url)), '--all', '--warn'], { cwd: root, encoding: 'utf8' });
	assert.equal(capability.status, 1, capability.stdout + capability.stderr);
	assert.equal(JSON.parse(capability.stdout.trim()).property, 'display');
	const aggregate = spawnSync(process.execPath, [runner, 'hygiene', '--all', '--strict', '--skip-commands', '--skip-recommendations', '--report-json', 'result.json'], { cwd: root, encoding: 'utf8' });
	assert.equal(aggregate.status, 1, aggregate.stdout + aggregate.stderr);
	assert.deepEqual(
		JSON.parse(readFileSync(root + '/result.json', 'utf8')).checks.find(e => e.name === 'css-architecture'),
		{ name: 'css-architecture', status: 'findings', findings: 1 },
	);
	assert.equal(readFileSync(root + '/src/styles/global.css', 'utf8'), '.hero { display: grid; }');
	fixtureFile(root, 'src/styles/global.css', ':root { color: black; }');
	const passing = spawnSync(process.execPath, [runner, 'css-architecture', '--all'], { cwd: root, encoding: 'utf8' });
	assert.equal(passing.status, 0, passing.stdout + passing.stderr);
});
