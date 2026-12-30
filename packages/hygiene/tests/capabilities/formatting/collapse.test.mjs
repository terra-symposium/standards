/**
 * packages/hygiene/tests/capabilities/formatting/collapse.test.mjs
 * Verifies syntax-aware object and type-body whitespace collapsing.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import test from 'node:test';
import { collapseTypesAndObjects } from '../../../dist/index.js';
import { fixtureFile, fixtureRoot, fixtureText } from '../../../support/fixtures.mjs';

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

// @terra-test-id hygiene.formatting.collapse.edge
test('collapseTypesAndObjects preserves JSX-bearing objects and unsupported files while handling JavaScript-family extensions', () => {
	const root = fixtureRoot('hygiene-collapse-edges-');
	const file = fixtureFile(root, 'src/main.mts', `const object = {\n\tvalue: true,\n};\n`);
	// hygiene-ignore single-use -- Keep the JSX fixture path for checking that structural formatting leaves it untouched.
	const jsx = fixtureFile(root, 'src/view.tsx', `const view = {\n\tcontent: <span>keep layout</span>,\n};\n`);
	// hygiene-ignore single-use -- Keep the JSON fixture path for asserting unsupported files remain unchanged.
	const unsupported = fixtureFile(root, 'src/data.json', '{\n  "value": true\n}\n');
	assert.equal(collapseTypesAndObjects(file), true);
	assert.match(fixtureText(root, 'src/main.mts'), /const object = \{ value: true, \};/);
	assert.equal(collapseTypesAndObjects(file), false);
	// hygiene-ignore single-use -- Snapshot JSX text before formatting so the test can detect unwanted changes.
	const jsxBefore = fixtureText(root, 'src/view.tsx');
	assert.equal(collapseTypesAndObjects(jsx), false);
	assert.equal(fixtureText(root, 'src/view.tsx'), jsxBefore);
	assert.equal(collapseTypesAndObjects(unsupported), false);
	assert.equal(fixtureText(root, 'src/data.json'), '{\n  "value": true\n}\n');
});

// @terra-test-id hygiene.formatting.collapse.read-error
test('collapseTypesAndObjects preserves file-system errors for missing input', () => {
	// hygiene-ignore single-use -- Create the temporary fixture root before the expected-error assertion so fixture creation failure cannot satisfy the tested missing-file error.
	const root = fixtureRoot('hygiene-collapse-missing-');
	assert.throws(() => collapseTypesAndObjects(`${root}/missing.ts`), { code: 'ENOENT' });
});
