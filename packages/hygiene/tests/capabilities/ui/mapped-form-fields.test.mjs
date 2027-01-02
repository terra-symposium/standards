/**
 * packages/hygiene/tests/capabilities/ui/mapped-form-fields.test.mjs
 * Verifies contiguous sibling groups for mapped form fields.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import test from 'node:test';
import { createHygieneCfg } from '../../../dist/index.js';
import { mappedFormFieldsFindings } from '../../../dist/capabilities/ui/index.js';
import { fixtureFile, fixtureRoot } from '../../../support/fixtures.mjs';

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

test('counts only contiguous sibling field runs and preserves positive consolidation findings', () => {
	const root = fixtureRoot('hygiene-mapped-form-fields-');
	const imports = "import { Checkbox, Input, MappedFormFields } from '@terra-symposium/styling/ui';\n";
	fixtureFile(root, 'src/separate-mapped.tsx', `${imports}export const View = () => <section><MappedFormFields fields={[]} /><Status>Compared</Status><MappedFormFields fields={[]} /></section>;\n`);
	fixtureFile(root, 'src/separate-raw.tsx', `${imports}export const View = () => <section><Input /><Status>Compared</Status><Checkbox /></section>;\n`);
	fixtureFile(root, 'src/adjacent-raw.tsx', `${imports}export const View = () => <section><Input /><Checkbox /></section>;\n`);
	fixtureFile(root, 'src/group-and-raw.tsx', `${imports}export const View = () => <section><MappedFormFields fields={[]} /><Input /></section>;\n`);
	fixtureFile(root, 'src/adjacent-groups.tsx', `${imports}export const View = () => <section><MappedFormFields fields={[]} /><MappedFormFields fields={[]} /></section>;\n`);
	const findings = mappedFormFieldsFindings(createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.tsx'] }));
	assert.deepEqual(
		findings.map(({ file, controls }) => ({ file, controls })),
		[
			{ file: 'src/adjacent-groups.tsx', controls: 2 },
			{ file: 'src/adjacent-raw.tsx', controls: 2 },
			{ file: 'src/group-and-raw.tsx', controls: 2 },
		],
	);
});
