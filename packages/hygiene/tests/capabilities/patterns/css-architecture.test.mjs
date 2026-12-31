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
import { createHygieneCfg, cssArchitectureFindings, inspectCssArchitecture, nonNativeArchitectureFindings } from '../../../dist/index.js';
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
	fixtureFile(root, 'src/styles/globals.css', '.hero { display: grid; }');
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
	assert.equal(readFileSync(root + '/src/styles/globals.css', 'utf8'), '.hero { display: grid; }');
	const schema = JSON.parse(readFileSync(fileURLToPath(new URL('../../../hygiene.schema.json', import.meta.url)), 'utf8'));
	assert.equal(schema.properties.cssArchitecture.additionalProperties, false);
	const globalsPath = new RegExp(schema.properties.cssArchitecture.properties.globalsPath.pattern, 'u');
	assert.ok(globalsPath.test('src/styles/globals.css'));
	for (const invalid of ['src/global.css', 'src/../globals.css', '/globals.css', 'src//globals.css']) assert.equal(globalsPath.test(invalid), false);
	assert.equal(schema.$defs.checkToggles.properties['css-architecture'].type, 'boolean');
});

test('allows zero or one authored globals.css while forbidding every other stylesheet independently of declaration exceptions', () => {
	const root = fixtureRoot('hygiene-single-global-');
	const cfg = createHygieneCfg({ root, sourceRoots: ['src'], includeRoots: ['src/styles', 'shared'], extensions: ['.tsx'], cssArchitecture: {} });
	assert.deepEqual(cssArchitectureFindings(cfg), []);
	fixtureFile(root, 'src/styles/globals.css', ':root { color: black; } .prose p { margin: 1rem; }');
	assert.deepEqual(cssArchitectureFindings(cfg), [], 'overlapping roots do not count a file twice');
	fixtureFile(root, 'src/styles/global.css', ':root { color: black; }');
	fixtureFile(root, 'src/components/card.module.css', '.card { /* hygiene-ignore css-architecture -- host-integration: vendor nodes have no authored markup */ color: red; }');
	fixtureFile(root, 'src/components/empty.module.css', '');
	fixtureFile(root, 'src/components/card.scss', '$color: red;');
	fixtureFile(root, 'shared/globals.css', '@font-face { font-family: "Shared"; src: url("shared.woff2"); }');
	const findings = cssArchitectureFindings(cfg);
	assert.deepEqual(
		findings.map(f => [f.file, f.property]),
		[
			['shared/globals.css', '(stylesheet)'],
			['src/components/card.module.css', '(stylesheet)'],
			['src/components/card.scss', '(stylesheet)'],
			['src/components/empty.module.css', '(stylesheet)'],
			['src/styles/global.css', '(stylesheet)'],
			['src/styles/globals.css', '(stylesheet)'],
		],
	);
	for (const finding of findings) assert.deepEqual([finding.line, finding.column], [1, 1]);
	assert.match(findings[0].message, /Multiple authored globals.css/u);
	assert.match(findings[1].message, /Remove CSS modules/u);
	const explicit = cssArchitectureFindings({ ...cfg, cssArchitecture: { globalsPath: 'src/styles/globals.css' } });
	assert.deepEqual(
		explicit.map(f => f.file),
		findings.slice(0, -1).map(f => f.file),
	);
	assert.match(explicit[0].message, /Only src\/styles\/globals.css/u);
	for (const globalsPath of ['../globals.css', '/globals.css', 'src/../globals.css', './globals.css', 'src//globals.css', 'src/global.css', 'C:/globals.css', 'src\\globals.css'])
		assert.throws(() => cssArchitectureFindings({ ...cfg, cssArchitecture: { globalsPath } }), /repository-relative canonical path/u);
});

test('enforces the declaration rule in the single globals.css, honors legitimate generated and vendor exclusions', () => {
	const root = fixtureRoot('hygiene-single-global-ignored-');
	assert.equal(spawnSync('git', ['init', '-q'], { cwd: root }).status, 0);
	fixtureFile(root, '.gitignore', 'src/generated.css\nsrc/vendor/\n');
	fixtureFile(root, 'src/generated.css', '.generated { display: flex; }');
	fixtureFile(root, 'src/vendor/vendor.css', '.vendor { display: grid; }');
	fixtureFile(root, 'src/vendor/globals.css', ':root { color: black; }');
	fixtureFile(root, 'src/dist/bundle.css', '.generated { display: grid; }');
	fixtureFile(root, 'src/node_modules/vendor/another.css', '.vendor { display: grid; }');
	fixtureFile(root, 'src/third-party/copy.css', '.vendor { display: grid; }');
	fixtureFile(root, 'src/exact-vendor.css', '.vendor { display: grid; }');
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.tsx'],
		skippedDirectories: ['third-party'],
		skippedFiles: ['src/exact-vendor.css'],
		cssArchitecture: { globalsPath: 'src/globals.css' },
	});
	assert.deepEqual(cssArchitectureFindings(cfg), []);
	fixtureFile(
		root,
		'src/globals.css',
		':root { --primary-1: 255 255 255; } .hero { display: grid; } .vendor { /* hygiene-ignore css-architecture -- host-integration: generated controls lack authored markup */ z-index: 40; }',
	);
	assert.deepEqual(
		cssArchitectureFindings(cfg).map(f => [f.file, f.property, f.suggestion]),
		[['src/globals.css', 'display', 'grid']],
	);
	assert.deepEqual(
		cssArchitectureFindings({ ...cfg, cssArchitecture: { globalsPath: 'src/vendor/globals.css' } }).map(f => [f.file, f.property]),
		[
			['src/globals.css', '(stylesheet)'],
			['src/globals.css', 'display'],
		],
		'an ignored configured target never legalizes a different authored globals.css',
	);
	assert.deepEqual(
		cssArchitectureFindings({ ...cfg, cssArchitecture: { globalsPath: 'src/missing/globals.css' } }).map(f => [f.file, f.property]),
		[
			['src/globals.css', '(stylesheet)'],
			['src/globals.css', 'display'],
		],
		'a missing configured target never legalizes a different authored globals.css',
	);
	assert.deepEqual(cssArchitectureFindings({ ...cfg, cssArchitecture: undefined }), []);
});

test('changed and explicitly selected CLI scope still detects an unchanged second globals.css', () => {
	const root = fixtureRoot('hygiene-single-global-scope-');
	assert.equal(spawnSync('git', ['init', '-q'], { cwd: root }).status, 0);
	fixtureFile(
		root,
		'hygiene.json',
		JSON.stringify({ sourceRoots: ['src'], extensions: ['.tsx'], cssArchitecture: {}, enabledChecks: Object.fromEntries(HYGIENE_CHECK_NAMES.map(n => [n, n === 'css-architecture'])) }),
	);
	fixtureFile(root, 'src/styles/globals.css', ':root { color: black; }');
	fixtureFile(root, 'src/old/globals.css', ':root { color: red; }');
	assert.equal(spawnSync('git', ['add', '.'], { cwd: root }).status, 0);
	assert.equal(spawnSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', 'Fixture'], { cwd: root }).status, 0);
	fixtureFile(root, 'src/styles/globals.css', ':root { color: blue; }');
	const runner = fileURLToPath(new URL('../../../dist/lib/runner.js', import.meta.url));
	const focused = spawnSync(process.execPath, [runner, 'css-architecture'], { cwd: root, encoding: 'utf8' });
	assert.equal(focused.status, 1, focused.stdout + focused.stderr);
	assert.match(focused.stdout + focused.stderr, /src\/old\/globals.css:1:1/u);
	const capability = spawnSync(process.execPath, [fileURLToPath(new URL('../../../dist/capabilities/patterns/cli.js', import.meta.url)), '--warn', 'src/styles/globals.css'], {
		cwd: root,
		encoding: 'utf8',
	});
	assert.equal(capability.status, 1, capability.stdout + capability.stderr);
	assert.deepEqual(
		capability.stdout
			.trim()
			.split('\n')
			.map(l => JSON.parse(l).file),
		['src/old/globals.css', 'src/styles/globals.css'],
	);
	const aggregate = spawnSync(process.execPath, [runner, 'hygiene', '--strict', '--skip-commands', '--skip-recommendations', '--report-json', 'result.json'], { cwd: root, encoding: 'utf8' });
	assert.equal(aggregate.status, 1, aggregate.stdout + aggregate.stderr);
	assert.deepEqual(
		JSON.parse(readFileSync(root + '/result.json', 'utf8')).checks.find(e => e.name === 'css-architecture'),
		{ name: 'css-architecture', status: 'findings', findings: 2 },
	);
});

test('reports authored embedded style elements, preserving real template and JavaScript syntax boundaries', () => {
	const root = fixtureRoot('hygiene-embedded-style-');
	fixtureFile(root, 'src/globals.css', ':root { color: black; }');
	fixtureFile(
		root,
		'src/component.tsx',
		[
			'const example = "<style>.sample{}</style>";',
			'// <style>comment</style>',
			'const view = <div style={{ color: "red" }} title="<style>attribute sample</style>">',
			'  {/* <style>JSX comment</style> */}',
			'  <Style /><style>{"body {color: blue}"}</style>',
			'  {createPortal(<div style={{ color: "red" }} />, document.body)}',
			'  {createPortal(<style>{css}</style>, document.head)}',
			'</div>;',
		].join('\n'),
	);
	fixtureFile(
		root,
		'src/page.astro',
		[
			'---',
			'const example = "<style>frontmatter sample</style>";',
			'---',
			'<!-- <style>HTML comment</style> -->',
			'<script>const sample = "</div><style>script sample</style>"; if (1 < 2) console.log(sample);</script>',
			'<div title="<style>attribute example</style>" set:html={example}>{ok ? "<style>string sample</style>" : <style>{css}</style>}</div>',
			'  <style is:global define:vars={tokens}>:root { color: var(--color); }</style>',
			'<style>.second { display: grid; }</style>',
		].join('\n'),
	);
	fixtureFile(
		root,
		'src/native.html',
		[
			'<!doctype html><html><head>',
			'<!-- <style>comment</style> -->',
			'<script>const sample = "<style>script sample</style>";</script>',
			'<STYLE>.real{color:red}</STYLE>',
			'</head><body><input title="<style>attribute</style>"><textarea><style>text only</style></textarea>',
			'<svg><![CDATA[<style>text only</style>]]></svg><pre>&lt;style&gt;escaped example&lt;/style&gt;</pre>',
			'<style>.second {color:blue}</style></body></html>',
		].join('\n'),
	);
	fixtureFile(root, 'src/view.vue', '<template><div>{{ "<style>example</style>" }}</div></template><script setup>const x="<style>sample</style>"</script><style scoped>.real{color:red}</style>');
	fixtureFile(root, 'src/view.svelte', '<script>const x="<style>sample</style>"</script>{#if ok}<div>Hi</div>{/if}<style>.real{color:red}</style>');
	fixtureFile(
		root,
		'src/guide.mdx',
		[
			'export const example = "<style>quoted module sample</style>";',
			'export const multiline =',
			'  "<style>multiline module sample</style>";',
			'export const actual = <style>{css}</style>;',
			'Example: `<style>inline example</style>`',
			'```tsx',
			'<style>fenced example</style>',
			'```',
			'<!-- <style>comment</style> -->',
			'<style>.real { color: blue; }</style>',
		].join('\n'),
	);
	fixtureFile(root, 'src/dist/generated.astro', '<style>generated</style>');
	const cfg = createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.css'], cssArchitecture: {} });
	const findings = cssArchitectureFindings(cfg);
	assert.ok(findings.every(f => f.property === '(embedded stylesheet)' && f.selector === '<style>'));
	assert.deepEqual(
		findings.map(f => [f.file, f.line]),
		[
			['src/component.tsx', 5],
			['src/component.tsx', 7],
			['src/guide.mdx', 4],
			['src/guide.mdx', 10],
			['src/native.html', 4],
			['src/native.html', 7],
			['src/page.astro', 6],
			['src/page.astro', 7],
			['src/page.astro', 8],
			['src/view.svelte', 1],
			['src/view.vue', 1],
		],
	);
	assert.deepEqual(
		findings.filter(f => f.file === 'src/component.tsx').map(f => f.column),
		[12, 17],
	);
	assert.deepEqual(cssArchitectureFindings({ ...cfg, cssArchitecture: undefined }), []);
});

test('counts embedded CSS once when both architecture checks apply, without hiding files outside CSS authored scope', () => {
	const root = fixtureRoot('hygiene-embedded-overlap-');
	fixtureFile(root, 'src/owned.astro', '<!-- <style>example</style> --><style>.owned{color:red}</style><dialog>Other native control</dialog>');
	fixtureFile(root, 'outside/other.astro', '<style>.other{color:red}</style>');
	const cfg = createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.tsx'], cssArchitecture: {}, nonNativeArchitecture: {} });
	assert.equal(cssArchitectureFindings(cfg).length, 1);
	assert.equal(nonNativeArchitectureFindings(cfg).filter(f => f.file === 'src/owned.astro' && f.message.includes('<style>')).length, 2);
	fixtureFile(root, 'hygiene.json', JSON.stringify({ sourceRoots: ['src'], extensions: ['.astro'], cssArchitecture: {}, nonNativeArchitecture: {} }));
	const direct = spawnSync(process.execPath, [fileURLToPath(new URL('../../../dist/lib/runner.js', import.meta.url)), 'non-native-architecture', '--all'], { cwd: root, encoding: 'utf8' });
	assert.equal(direct.status, 1, direct.stdout + direct.stderr);
	assert.match(direct.stdout + direct.stderr, /src\/owned.astro.*<style>/u);
	const native = nonNativeArchitectureFindings(cfg, true);
	assert.equal(native.filter(f => f.file === 'src/owned.astro' && f.message.includes('<style>')).length, 0);
	assert.equal(native.filter(f => f.file === 'src/owned.astro' && f.message.includes('<dialog>')).length, 1);
	assert.equal(native.filter(f => f.file === 'outside/other.astro' && f.message.includes('<style>')).length, 1);
	assert.equal(nonNativeArchitectureFindings({ ...cfg, enabledChecks: { 'css-architecture': false } }, true).filter(f => f.file === 'src/owned.astro' && f.message.includes('<style>')).length, 2);
});

test('changed-file and explicit capability runs still report an unchanged authored embedded stylesheet', () => {
	const root = fixtureRoot('hygiene-embedded-changed-');
	assert.equal(spawnSync('git', ['init', '-q'], { cwd: root }).status, 0);
	fixtureFile(
		root,
		'hygiene.json',
		JSON.stringify({ sourceRoots: ['src'], extensions: ['.tsx'], cssArchitecture: {}, enabledChecks: Object.fromEntries(HYGIENE_CHECK_NAMES.map(n => [n, n === 'css-architecture'])) }),
	);
	fixtureFile(root, 'src/old.astro', '<div/><style>.old { color: red; }</style>');
	fixtureFile(root, 'src/current.tsx', 'export const View = () => <div/>;');
	assert.equal(spawnSync('git', ['add', '.'], { cwd: root }).status, 0);
	assert.equal(spawnSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', 'Fixture'], { cwd: root }).status, 0);
	fixtureFile(root, 'src/current.tsx', 'export const View = () => <main/>;');
	const runner = fileURLToPath(new URL('../../../dist/lib/runner.js', import.meta.url));
	const direct = spawnSync(process.execPath, [runner, 'css-architecture'], { cwd: root, encoding: 'utf8' });
	assert.equal(direct.status, 1, direct.stdout + direct.stderr);
	assert.match(direct.stdout + direct.stderr, /src\/old.astro:1:7.*Authored <style>/u);
	const capability = spawnSync(process.execPath, [fileURLToPath(new URL('../../../dist/capabilities/patterns/cli.js', import.meta.url)), '--warn', 'src/current.tsx'], { cwd: root, encoding: 'utf8' });
	assert.equal(capability.status, 1, capability.stdout + capability.stderr);
	assert.equal(JSON.parse(capability.stdout.trim()).property, '(embedded stylesheet)');
	const aggregate = spawnSync(process.execPath, [runner, 'hygiene', '--strict', '--skip-commands', '--skip-recommendations', '--report-json', 'result.json'], { cwd: root, encoding: 'utf8' });
	assert.equal(aggregate.status, 1, aggregate.stdout + aggregate.stderr);
	assert.deepEqual(
		JSON.parse(readFileSync(root + '/result.json', 'utf8')).checks.find(e => e.name === 'css-architecture'),
		{ name: 'css-architecture', status: 'findings', findings: 1 },
	);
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
	fixtureFile(root, 'src/styles/globals.css', '.hero { display: grid; }');
	const runner = fileURLToPath(new URL('../../../dist/lib/runner.js', import.meta.url));
	const focused = spawnSync(process.execPath, [runner, 'css-architecture', '--all', '--fix'], { cwd: root, encoding: 'utf8' });
	assert.equal(focused.status, 1, focused.stdout + focused.stderr);
	assert.match(focused.stdout + focused.stderr, /src\/styles\/globals.css:1:9.*\.hero: display/u);
	const capability = spawnSync(process.execPath, [fileURLToPath(new URL('../../../dist/capabilities/patterns/cli.js', import.meta.url)), '--all', '--warn'], { cwd: root, encoding: 'utf8' });
	assert.equal(capability.status, 1, capability.stdout + capability.stderr);
	assert.equal(JSON.parse(capability.stdout.trim()).property, 'display');
	const aggregate = spawnSync(process.execPath, [runner, 'hygiene', '--all', '--strict', '--skip-commands', '--skip-recommendations', '--report-json', 'result.json'], { cwd: root, encoding: 'utf8' });
	assert.equal(aggregate.status, 1, aggregate.stdout + aggregate.stderr);
	assert.deepEqual(
		JSON.parse(readFileSync(root + '/result.json', 'utf8')).checks.find(e => e.name === 'css-architecture'),
		{ name: 'css-architecture', status: 'findings', findings: 1 },
	);
	assert.equal(readFileSync(root + '/src/styles/globals.css', 'utf8'), '.hero { display: grid; }');
	fixtureFile(root, 'src/styles/globals.css', ':root { color: black; }');
	const passing = spawnSync(process.execPath, [runner, 'css-architecture', '--all'], { cwd: root, encoding: 'utf8' });
	assert.equal(passing.status, 0, passing.stdout + passing.stderr);
});
