/**
 * packages/hygiene/tests/capabilities/refactoring/single-use-promise.test.mjs
 * Verifies native Promise cleanup callback provenance.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import test from 'node:test';
import { createHygieneCfg, fixSingleUseDecs, singleUseFindings } from '../../../dist/index.js';
import { fixtureFile, fixtureRoot, fixtureText } from '../../../support/fixtures.mjs';

const native = `export function run(work: () => void | Promise<void>) {
/** Restore focus after completion. */
function restore() {}
void Promise.resolve(work()).finally(restore);
}
`;

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

test('native documented Promise.resolve cleanup survives only under the inline ban', () => {
	const root = fixtureRoot('hygiene-native-promise-');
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
		}).map(f => f.name),
		['restore'],
	);
});

test('Promise cleanup lookalikes and invalid slots stay visible', () => {
	const root = fixtureRoot('hygiene-fake-promise-');
	const cases = [
		['Promise: typeof globalThis.Promise', 'Promise.resolve(work()).finally(restore)'],
		['Promise: any', 'Promise.resolve(work()).finally(restore)'],
		['', 'const local = Promise; local.resolve(work()).finally(restore)'],
		['', '(Promise as typeof Promise).resolve(work()).finally(restore)'],
		['', '(Promise.resolve(work()) as Promise<void>).finally(restore)'],
		['', 'Promise.resolve?.(work()).finally(restore)'],
		['', 'Promise.resolve(work()).finally?.(restore)'],
		['', 'Promise.resolve(work()).finally(undefined, restore)'],
		['', 'Promise.resolve(work()).finally(...[restore])'],
		['', 'Promise.resolve(work()).finally(restore as () => void)'],
		['', 'Promise.resolve(work()).then(restore)'],
		['', 'Promise.resolve(work()).finally(restore)', false],
		['', 'Promise.resolve(work()).finally(restore)', true, 'required: string'],
		['', 'restore()'],
	];
	for (const [i, [binding, call, documented = true, args = '']] of cases.entries()) {
		fixtureFile(
			root,
			`case${i}.ts`,
			`export function run(work: () => void${binding ? ', ' + binding : ''}) {
${documented ? '/** Restore focus. */' : ''}
function restore(${args}) {}
${call};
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
			.filter(f => f.name === 'restore')
			.map(f => f.file)
			.sort(),
		cases.map((_, i) => `case${i}.ts`).sort(),
	);
});
