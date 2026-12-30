/**
 * packages/hygiene/tests/capabilities/ui/recommendations.test.mjs
 * Verifies AST-based, on-demand recommendations for native JSX controls.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import test from 'node:test';
import { createHygieneCfg, runHygieneCli, uiComponentRecommendations } from '../../../dist/index.js';
import { fixtureFile, fixtureRoot } from '../../../support/fixtures.mjs';

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

test('UI recommendations report styled native controls and shared text links with source positions and variants', () => {
	const root = fixtureRoot('hygiene-ui-recommendations-');
	fixtureFile(
		root,
		'src/view.tsx',
		[
			'export const View = () => (',
			'  <section>',
			'    <button type="submit" className="px-4 py-2">Save</button>',
			'    <input aria-label="Search" className="rounded border px-3 py-2" />',
			'    <input type="checkbox" />',
			'    <input type="submit" value="Save" className="rounded bg-primary px-3 py-2" />',
			'    <a href="/docs" class="rounded-md border border-border px-4 py-2.5 text-sm font-medium text-foreground no-underline hover:bg-secondary">Docs</a>',
			'    <a href="/help" className="text-primary underline underline-offset-4">Help</a>',
			'    <a href="/docs" className="text-primary underline-offset-4 hover:underline">Docs text link</a>',
			'    <a href="/plain">Plain link</a>',
			'    <Button>Shared action</Button>',
			'  </section>',
			');',
		].join('\n'),
	);
	assert.deepEqual(
		uiComponentRecommendations(createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.tsx'] })).map(({ file: f, line: l, element: e, component: c, import: i, variant: v }) => ({
			file: f,
			line: l,
			element: e,
			component: c,
			importPath: i,
			variant: v,
		})),
		[
			{ file: 'src/view.tsx', line: 3, element: 'button', component: 'Button', importPath: '@terra-symposium/styling/ui', variant: undefined },
			{ file: 'src/view.tsx', line: 4, element: 'input', component: 'Input', importPath: '@terra-symposium/styling/ui', variant: undefined },
			{ file: 'src/view.tsx', line: 5, element: 'input', component: 'Checkbox', importPath: '@terra-symposium/styling/ui', variant: undefined },
			{ file: 'src/view.tsx', line: 6, element: 'input', component: 'Button', importPath: '@terra-symposium/styling/ui', variant: undefined },
			{ file: 'src/view.tsx', line: 7, element: 'a', component: 'ButtonLink', importPath: '@terra-symposium/styling/ui', variant: undefined },
			{ file: 'src/view.tsx', line: 8, element: 'a', component: 'ButtonLink', importPath: '@terra-symposium/styling/ui', variant: 'primary-underline' },
			{ file: 'src/view.tsx', line: 9, element: 'a', component: 'ButtonLink', importPath: '@terra-symposium/styling/ui', variant: 'primary-underline' },
		],
	);
});

test('UI recommendations report native buttons with or without classes', () => {
	const root = fixtureRoot('hygiene-ui-styled-buttons-');
	fixtureFile(root, 'src/view.tsx', '<><button >Plain</button><button className="rounded-md bg-primary-9 px-4 py-2">Styled</button></>\n');
	// hygiene-ignore single-use -- Keep findings named before projecting their public diagnostic shape.
	const findings = uiComponentRecommendations(createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.tsx'] }));
	assert.deepEqual(
		findings.map(({ element: e, reason: r }) => ({ element: e, reason: r })),
		[
			{ element: 'button', reason: 'Use Terra Styling Button so variants, focus, disabled, and loading behavior stay consistent.' },
			{ element: 'button', reason: 'Use Terra Styling Button so variants, focus, disabled, and loading behavior stay consistent.' },
		],
	);
});

test('UI recommendations scan Astro markup and recognize the docs sidebar ButtonLink opportunity', () => {
	const root = fixtureRoot('hygiene-ui-recommendation-astro-');
	fixtureFile(
		root,
		'src/DocsLayout.astro',
		'<footer>\n\t<a href="/" class="text-xs text-primary no-underline hover:underline hover:decoration-2 hover:underline-offset-[0.2em]">\n\t\tBack to Playlist Atlas\n\t</a>\n</footer>\n',
	);
	assert.deepEqual(
		uiComponentRecommendations(createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.astro'] })).map(({ file: f, line: l, element: e, component: c, variant: v }) => ({
			file: f,
			line: l,
			element: e,
			component: c,
			variant: v,
		})),
		[{ file: 'src/DocsLayout.astro', line: 2, element: 'a', component: 'ButtonLink', variant: 'primary-underline' }],
	);
});

test('UI recommendation rules override defaults and honor input types and ignored source paths', () => {
	const root = fixtureRoot('hygiene-ui-recommendation-policy-');
	fixtureFile(root, 'src/view.tsx', '<><button>Use custom action</button><input type="checkbox" /></>\n');
	fixtureFile(root, 'src/ignored.tsx', '<button>Ignore this file</button>\n');
	fixtureFile(root, 'src/components/ui/button.tsx', '<button>Primitive implementation</button>\n');
	assert.deepEqual(
		uiComponentRecommendations(
			createHygieneCfg({
				root,
				sourceRoots: ['src'],
				extensions: ['.tsx'],
				uiRecommendations: {
					rules: [
						{ element: 'button', component: 'ActionButton', import: '@/components/ui/action-button' },
						{ element: 'input', component: 'Checkbox', import: '@/components/ui/checkbox', types: ['checkbox'] },
					],
					ignoredFiles: ['src/ignored.tsx'],
					ignoredDirectories: ['src/components/ui'],
				},
			}),
		).map(({ element: e, component: c }) => ({ element: e, component: c })),
		[
			{ element: 'button', component: 'ActionButton' },
			{ element: 'input', component: 'Checkbox' },
		],
	);
});

test('UI recommendations report native textareas regardless of classes', () => {
	const root = fixtureRoot('hygiene-ui-textarea-');
	fixtureFile(root, 'src/view.tsx', '<textarea />\n');
	assert.deepEqual(
		uiComponentRecommendations(createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.tsx'] })).map(({ element: e, component: c, import: i }) => ({ element: e, component: c, importPath: i })),
		[{ element: 'textarea', component: 'Textarea', importPath: '@terra-symposium/styling/ui' }],
	);
});

test('UI recommendations cover every supported native form control', () => {
	const root = fixtureRoot('hygiene-ui-native-controls-');
	fixtureFile(
		root,
		'src/view.tsx',
		[
			'export const View = () => (',
			'  <form>',
			'    <button>Save</button>',
			'    <input type="text" />',
			'    <input type={inputType} />',
			'    <input type="color" />',
			'    <input type="range" />',
			'    <input type="file" />',
			'    <input type="hidden" />',
			'    <input type="image" />',
			'    <input type="checkbox" />',
			'    <input type="radio" />',
			'    <input type="submit" value="Send" />',
			'    <textarea />',
			'    <fieldset><legend>Group</legend><label>Name</label></fieldset>',
			'    <select><option value="one">One</option></select>',
			'  </form>',
			');',
		].join('\n'),
	);
	assert.deepEqual(
		uiComponentRecommendations(createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.tsx'] })).map(({ element: e, component: c }) => ({ element: e, component: c })),
		[
			{ element: 'button', component: 'Button' },
			{ element: 'input', component: 'Input' },
			{ element: 'input', component: 'Input' },
			{ element: 'input', component: 'Input' },
			{ element: 'input', component: 'Slider' },
			{ element: 'input', component: 'Input' },
			{ element: 'input', component: 'Input' },
			{ element: 'input', component: 'Input' },
			{ element: 'input', component: 'Checkbox' },
			{ element: 'input', component: 'RadioGroupItem' },
			{ element: 'input', component: 'Button' },
			{ element: 'textarea', component: 'Textarea' },
			{ element: 'fieldset', component: 'Fieldset' },
			{ element: 'legend', component: 'Legend' },
			{ element: 'label', component: 'Label' },
			{ element: 'select', component: 'FormSelect' },
		],
	);
});

test('UI recommendations include hidden file pickers in the shared input rule', () => {
	const root = fixtureRoot('hygiene-ui-hidden-file-');
	fixtureFile(root, 'src/view.tsx', '<input type="file" className="hidden" />\n');
	assert.deepEqual(
		uiComponentRecommendations(createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.tsx'] })).map(({ element: e, component: c }) => ({ element: e, component: c })),
		[{ element: 'input', component: 'Input' }],
	);
});

test('UI recommendations cover radio controls, fieldsets, legends, and labels', () => {
	const root = fixtureRoot('hygiene-ui-form-primitives-');
	fixtureFile(root, 'src/view.tsx', '<fieldset className="space-y-2"><legend className="font-bold">Choice</legend><label className="flex gap-2"><input type="radio" /> Yes</label></fieldset>\n');
	assert.deepEqual(
		uiComponentRecommendations(createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.tsx'] })).map(({ element: e, component: c }) => ({ element: e, component: c })),
		[
			{ element: 'fieldset', component: 'Fieldset' },
			{ element: 'legend', component: 'Legend' },
			{ element: 'label', component: 'Label' },
			{ element: 'input', component: 'RadioGroupItem' },
		],
	);
});

test('ui-recommendations reports errors and fails when findings remain', async () => {
	const root = fixtureRoot('hygiene-ui-recommendation-cli-');
	fixtureFile(root, 'src/view.tsx', '<><button className="px-4 py-2">Save</button><a href="/" className="text-primary hover:underline">Home</a></>\n');
	// hygiene-ignore single-use -- Keep this test configuration named so its fixture scope is established before the check under test runs.
	const cfg = createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.tsx'] });
	// hygiene-ignore single-use -- Snapshot console.info before replacing it so cleanup restores the original logger.
	const origInfo = console.info;
	// hygiene-ignore single-use -- Snapshot console.error before replacing it so cleanup restores the original logger.
	const origErr = console.error;
	const output = [];
	console.error = (...vals) => output.push(vals.join(' '));
	process.exitCode = 0;
	try {
		await runHygieneCli(cfg, ['ui-recommendations', '--all']);
	} finally {
		console.info = origInfo;
		console.error = origErr;
	}
	assert.match(output.join('\n'), /\[ERROR\] src\/view\.tsx:1:\d+ <button> should use <Button>/u);
	assert.match(output.join('\n'), /\[ERROR\] src\/view\.tsx:1:\d+ <a> should use <ButtonLink variant="primary-underline">/u);
	assert.equal(process.exitCode, 1);
	process.exitCode = 0;
});
