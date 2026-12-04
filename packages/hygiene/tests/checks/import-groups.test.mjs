/**
 * packages/hygiene/tests/checks/import-groups.test.mjs
 * Verifies that import groups follow binding names and preserve import comments.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fixImportGroups, importGroupFindings } from '../../dist/capabilities/imports/index.js';
import { fixtureFile, fixtureRoot } from '../../support/fixtures.mjs';

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

test('import groups classify bindings and split mixed declarations', () => {
	const root = fixtureRoot('hygiene-import-groups-');
	const file = fixtureFile(
		root,
		'src/example.tsx',
		`/*/////\nIMPORTS\n/////*/\n\nimport { useEditor, ErrorBoundary, CLASS_DATA, type JSX } from 'mixed';\nimport { Image } from '@carbon/icons-react';\n\nexport const example = true;\n`,
	);
	const cfg = { root, sourceRoots: [join(root, 'src')], extensions: ['.tsx'] };
	assert.equal(importGroupFindings(cfg).length, 1);
	assert.equal(fixImportGroups(cfg), 1);
	assert.match(readFileSync(file, 'utf8'), /\/\/ API\nimport \{ useEditor \}/u);
	assert.match(readFileSync(file, 'utf8'), /\/\/ COMPONENTS\nimport \{ ErrorBoundary \}/u);
	assert.match(readFileSync(file, 'utf8'), /\/\/ DATA\nimport \{ CLASS_DATA \}/u);
	assert.match(readFileSync(file, 'utf8'), /\/\/ TYPES\nimport type \{ JSX \}/u);
	assert.deepEqual(importGroupFindings(cfg), []);
	assert.equal(fixImportGroups(cfg), 0);
});

test('CSS imports use the styles group regardless of imported bindings', () => {
	const root = fixtureRoot('hygiene-import-styles-');
	fixtureFile(
		root,
		'src/example.tsx',
		`/*/////\nIMPORTS\n/////*/\n\nimport { useWidget } from './widget.css';\nimport './reset.css';\nimport { Button } from '@terra-symposium/styling/ui';\n\nexport const example = true;\n`,
	);
	const cfg = { root, sourceRoots: [join(root, 'src')], extensions: ['.tsx'] };
	assert.equal(fixImportGroups(cfg), 1);
	const src = readFileSync(join(root, 'src/example.tsx'), 'utf8');
	assert.match(src, /\/\/ COMPONENTS\nimport \{ Button \}/u);
	assert.match(src, /\/\/ STYLES\nimport \{ useWidget \} from '\.\/widget\.css';\nimport '\.\/reset\.css';/u);
	assert.deepEqual(importGroupFindings(cfg), []);
});

test('import groups keep comments with the declaration they describe', () => {
	const root = fixtureRoot('hygiene-import-comments-');
	// hygiene-ignore single-use -- Keep the fixture path named across fix and content assertions.
	const file = fixtureFile(root, 'src/example.ts', `/*/////\nIMPORTS\n/////*/\n\n/** Component contract. */\nimport Widget from './widget';\nimport { useWidget } from './widget';\n`);
	const cfg = { root, sourceRoots: [join(root, 'src')], extensions: ['.ts'] };
	assert.equal(fixImportGroups(cfg), 1);
	assert.match(readFileSync(file, 'utf8'), /\/\/ COMPONENTS\n\/\*\* Component contract\. \*\/\nimport Widget/u);
	assert.deepEqual(importGroupFindings(cfg), []);
});
