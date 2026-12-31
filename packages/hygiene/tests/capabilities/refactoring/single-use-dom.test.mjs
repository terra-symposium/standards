/**
 * packages/hygiene/tests/capabilities/refactoring/single-use-dom.test.mjs
 * Exercises callback provenance against the installed TypeScript DOM library.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import test from 'node:test';
import { createHygieneCfg, fixSingleUseDecs, singleUseFindings } from '../../../dist/index.js';
import { fixtureFile, fixtureRoot, fixtureText } from '../../../support/fixtures.mjs';

const native = `export {};
/** Observe changes. */
function observeChanges() {}
new MutationObserver(observeChanges);
/** Stop waiting. */
function expireWait() {}
window.setTimeout(expireWait, 20);
/** Handle input. */
function handleInput() {}
document.addEventListener('input', handleInput, true);
`;

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

test('native documented registrations survive detection and fixing only under the inline ban', () => {
	const root = fixtureRoot('hygiene-dom-native-');
	fixtureFile(root, 'main.ts', native);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['.'],
		extensions: ['.ts'],
		documentation: { required: { noInlineFunctions: true } },
	});
	assert.deepEqual(singleUseFindings(cfg), []);
	assert.equal(fixSingleUseDecs(cfg), 0);
	assert.equal(fixtureText(root, 'main.ts'), native);
	assert.deepEqual(
		singleUseFindings({
			...cfg,
			documentation: { required: { noInlineFunctions: false } },
		})
			.map(i => i.name)
			.sort(),
		['expireWait', 'handleInput', 'observeChanges'],
	);
});

test('shadowed, indirect and undocumented callbacks stay visible', () => {
	const root = fixtureRoot('hygiene-dom-negative-');
	const cases = [
		['', 'window.setTimeout(cb,0)', false],
		['MutationObserver: typeof globalThis.MutationObserver', 'new MutationObserver(cb)'],
		['window: Window', 'window.setTimeout(cb,1)'],
		['document: Document', "document.addEventListener('input',cb)"],
		['window: any', 'window.setTimeout(cb,1)'],
		['wrap: Function', 'window.setTimeout(wrap(cb),1)'],
		['', 'missing.addEventListener("input", cb)'],
		['obj: {setTimeout: Window["setTimeout"]}', 'obj.setTimeout(cb)'],
		['', 'const later = window.setTimeout; later(cb)'],
		['', 'window.setTimeout(()=>{},0,cb)'],
		['', 'window["setTimeout"](cb)'],
		['', 'document.addEventListener?.("input",cb)'],
		['', 'const Observer = MutationObserver; new Observer(cb)'],
		['', 'window.addEventListener("input",cb)'],
	];
	for (const [i, [params, statement, documented = true]] of cases.entries()) {
		fixtureFile(
			root,
			`case${i}.ts`,
			`export function run(${params}) {
${documented ? '/** Handle input. */' : ''}
function cb() {}
${statement};
}
`,
		);
	}
	assert.deepEqual(
		singleUseFindings(
			createHygieneCfg({
				root,
				sourceRoots: ['.'],
				extensions: ['.ts'],
				documentation: { required: { noInlineFunctions: true } },
			}),
		)
			.filter(i => i.name === 'cb')
			.map(i => i.file)
			.sort(),
		cases.map((_, i) => `case${i}.ts`).sort(),
	);
});
