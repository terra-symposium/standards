/**
 * packages/hygiene/tests/capabilities/documentation/diagnostics.test.mjs
 * Exercises documentation policy reporting, human-authored description audits,
 * read-only compatibility APIs, and documented shell command checks.
 * Fixtures ensure missing prose remains an agent-authored diagnostic and that
 * mechanical import cleanup preserves comments.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import test from 'node:test';
import { join } from 'node:path';
// prettier-ignore
import { createHygieneAnalysis, createHygieneCfg, docSrcFile, docFindings, docCmdFindings, duplicateImportFindings, fixDocCmds, fixDuplicateImports, maintainSrcFile, removeNonCodeComments } from '../../../dist/index.js';
import { fixtureFile, fixtureRoot, fixtureText } from '../../../support/fixtures.mjs';

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

test('documentation reports missing path headers and inline TSDoc openings without rewriting prose', () => {
	const root = fixtureRoot('hygiene-doc-layout-');
	fixtureFile(root, 'src/missing.mjs', '/** A purpose. */\nexport const value = 1;\n');
	fixtureFile(root, 'src/wrong.mjs', '/**\n * src/old.mjs\n */\nexport const value = 1;\n');
	fixtureFile(root, 'src/valid.mjs', '/**\n * src/valid.mjs\n * A purpose.\n */\nexport const value = 1;\n');
	fixtureFile(root, 'src/type.mjs', '/**\n * src/type.mjs\n * Type fixture metadata.\n */\nexport const value = /** @type {number} */ (1);\n');
	assert.deepEqual(
		docFindings(
			createHygieneCfg({
				root,
				sourceRoots: ['src'],
				extensions: ['.mjs'],
				documentation: {
					required: {
						functions: false,
						fileHeader: true,
						multilineTsdoc: true,
					},
				},
			}),
		)
			.filter(({ kind: k }) => k === 'file' || k === 'summary')
			.map(({ file: f, kind: k }) => [f, k]),
		[
			['src/missing.mjs', 'file'],
			['src/missing.mjs', 'summary'],
			['src/wrong.mjs', 'file'],
		],
	);
	assert.equal(fixtureText(root, 'src/missing.mjs'), '/** A purpose. */\nexport const value = 1;\n');
});

test('documentation requires descriptions, parameter tags, and return tags in separated order', () => {
	const root = fixtureRoot('hygiene-tsdoc-layout-');
	fixtureFile(
		root,
		'src/valid.ts',
		'/**\n * Converts a value.\n *\n * @param value - Input value.\n * @param radix - Numeric base.\n *\n * @return Converted value.\n */\nexport const valid = (value: string, radix: number) => Number.parseInt(value, radix);\n',
	);
	fixtureFile(
		root,
		'src/after-return.ts',
		'/**\n * Converts a value.\n *\n * @return Converted value.\n * @param value - Input value.\n */\nexport const afterReturn = (value: string) => Number(value);\n',
	);
	fixtureFile(root, 'src/no-gaps.ts', '/**\n * Converts a value.\n * @param value - Input value.\n * @return Converted value.\n */\nexport const noGaps = (value: string) => Number(value);\n');
	fixtureFile(
		root,
		'src/param-gap.ts',
		'/**\n * Adds values.\n *\n * @param left - First value.\n *\n * @param right - Second value.\n *\n * @return Sum.\n */\nexport const paramGap = (left: number, right: number) => left + right;\n',
	);
	assert.deepEqual(
		docFindings(
			createHygieneCfg({
				root,
				sourceRoots: ['src'],
				extensions: ['.ts'],
				documentation: { required: { functions: false, multilineTsdoc: true } },
			}),
		)
			.filter(({ name: n }) => n === '<TSDoc layout>')
			.map(({ file: f, reason: r }) => [f, r]),
		[
			['src/after-return.ts', 'put every @param tag before @return'],
			['src/no-gaps.ts', 'separate the description and @param group with a blank * line'],
			['src/no-gaps.ts', 'separate the @param group and @return with a blank * line'],
			['src/param-gap.ts', 'keep @param tags together without blank lines'],
		],
	);
});

test('nested Hygiene roots accept only their own or containing Git repository path', () => {
	const root = fixtureRoot('hygiene-doc-nested-root-');
	fixtureFile(root, '.git/HEAD', 'ref: refs/heads/main\n');
	fixtureFile(root, 'projects/app/src/repository.mjs', '/**\n * projects/app/src/repository.mjs\n * Repository metadata fixture.\n */\nexport const value = 1;\n');
	fixtureFile(root, 'projects/app/src/local.mjs', '/**\n * src/local.mjs\n * Local metadata fixture.\n */\nexport const value = 1;\n');
	fixtureFile(root, 'projects/app/src/wrong.mjs', '/**\n * app/src/wrong.mjs\n */\nexport const value = 1;\n');
	assert.deepEqual(
		docFindings(
			createHygieneCfg({
				root: `${root}/projects/app`,
				sourceRoots: ['src'],
				extensions: ['.mjs'],
				documentation: { required: { functions: false, fileHeader: true } },
			}),
		)
			.filter(({ kind: k }) => k === 'file')
			.map(({ file: f }) => f),
		['src/wrong.mjs'],
	);
});

test('documentation can require an IMPORTS heading before import declarations', () => {
	const root = fixtureRoot('hygiene-import-heading-');
	fixtureFile(root, 'src/missing.tsx', "import React from 'react';\nexport const missing = React.version;\n");
	fixtureFile(root, 'src/present.tsx', "/** File summary. */\n\n/*/////////////\nIMPORTS\n/////////////*/\n\nimport React from 'react';\nexport const present = React.version;\n");
	fixtureFile(root, 'src/no-imports.tsx', 'export const noImports = true;\n');
	assert.deepEqual(
		docFindings(
			createHygieneCfg({
				root,
				sourceRoots: ['src'],
				extensions: ['.tsx'],
				documentation: { required: { functions: false, importSection: true } },
			}),
		)
			.filter(({ name: n }) => n === 'IMPORTS')
			.map(({ file: f, kind: k, line: l }) => [f, k, l]),
		[['src/missing.tsx', 'section', 1]],
	);
});

test('documentation places every import in one populated section and ignores banner text inside strings', () => {
	const root = fixtureRoot('hygiene-import-structure-');
	fixtureFile(root, 'src/late.ts', "import first from 'first';\n/*/////\nIMPORTS\n/////*/\nimport second from 'second';\nvoid [first, second];\n");
	fixtureFile(
		root,
		'src/outside.ts',
		"/*/////\nIMPORTS\n/////*/\nimport first from 'first';\n/*/////\nCONFIG\n/////*/\nconst value = true;\nimport second from 'second';\nvoid [first, second, value];\n",
	);
	fixtureFile(root, 'src/empty.ts', '/*/////\nIMPORTS\n/////*/\n// API\n/*/////\nCONFIG\n/////*/\nconst value = true;\nvoid value;\n');
	fixtureFile(root, 'src/duplicate.ts', "/*/////\nIMPORTS\n/////*/\nimport first from 'first';\n/*/////\nCONFIG\n/////*/\nconst value = first;\n/*/////\nCONFIG\n/////*/\nvoid value;\n");
	fixtureFile(root, 'src/literal.ts', 'const banner = `/*/////\\nIMPORTS\\n/////*/`;\nvoid banner;\n');
	fixtureFile(root, 'src/directive.ts', "'use client';\n/*/////\nIMPORTS\n/////*/\nimport thing from 'thing';\nvoid thing;\n");
	fixtureFile(root, 'src/ambient.ts', "declare module 'virtual' { import type { Thing } from 'thing'; export const thing: Thing; }\n");
	fixtureFile(root, 'src/front.astro', "---\n/*/////\nIMPORTS\n/////*/\nimport thing from 'thing';\n\n/*/////\nCONFIG\n/////*/\n\nconst value = thing;\n---\n<div>{value}</div>\n");
	fixtureFile(root, 'src/front-missing.astro', "---\nimport thing from 'thing';\n\n/*/////\nCONFIG\n/////*/\n\nconst value = thing;\n---\n<div>{value}</div>\n");
	assert.deepEqual(
		docFindings(
			createHygieneCfg({
				root,
				sourceRoots: ['src'],
				extensions: ['.ts', '.astro'],
				documentation: { required: { functions: false, importSection: true } },
			}),
		)
			.filter(({ kind: k }) => k === 'section')
			.map(({ file: f, name: n, line: l, reason: r }) => [f, n, l, r]),
		[
			['src/directive.ts', 'IMPORTS', 2, 'add a blank line before this comment section'],
			['src/directive.ts', 'IMPORTS', 2, 'add a blank line after this comment section'],
			['src/duplicate.ts', 'IMPORTS', 1, 'add a blank line after this comment section'],
			['src/duplicate.ts', 'CONFIG', 5, 'add a blank line before this comment section'],
			['src/duplicate.ts', 'CONFIG', 5, 'add a blank line after this comment section'],
			['src/duplicate.ts', 'CONFIG', 9, 'add a blank line before this comment section'],
			['src/duplicate.ts', 'CONFIG', 9, 'add a blank line after this comment section'],
			['src/duplicate.ts', 'CONFIG', 9, 'merge duplicate section headings'],
			['src/empty.ts', 'IMPORTS', 1, 'add a blank line after this comment section'],
			['src/empty.ts', 'IMPORTS', 1, 'remove the empty section heading or add its source content'],
			['src/empty.ts', 'CONFIG', 5, 'add a blank line after this comment section'],
			['src/empty.ts', 'IMPORTS', 1, 'remove the IMPORTS heading from a file without static imports'],
			['src/front-missing.astro', 'IMPORTS', 2, 'add an IMPORTS section heading before static imports'],
			['src/front.astro', 'IMPORTS', 2, 'add a blank line after this comment section'],
			['src/late.ts', 'IMPORTS', 2, 'add a blank line before this comment section'],
			['src/late.ts', 'IMPORTS', 2, 'add a blank line after this comment section'],
			['src/late.ts', 'IMPORTS', 2, 'move the IMPORTS section before source code'],
			['src/late.ts', 'IMPORTS', 1, 'move this static import inside the IMPORTS section'],
			['src/outside.ts', 'IMPORTS', 1, 'add a blank line after this comment section'],
			['src/outside.ts', 'CONFIG', 5, 'add a blank line before this comment section'],
			['src/outside.ts', 'CONFIG', 5, 'add a blank line after this comment section'],
			['src/outside.ts', 'IMPORTS', 9, 'move this static import inside the IMPORTS section'],
		],
	);
});

test('documentation treats import groups separately and counts code after TSDoc comments', () => {
	const root = fixtureRoot('hygiene-import-groups-and-tsdoc-sections-');
	fixtureFile(
		root,
		'src/main.ts',
		"/*/////\nIMPORTS\n/////*/\n\n// COMPONENTS\nimport Widget from 'widget';\n\n/*/////\nCOMPONENTS\n/////*/\n\n/** Returns `null` when the widget is unavailable. */\nexport const value = Widget;\nvoid value;\n",
	);
	assert.deepEqual(
		docFindings(
			createHygieneCfg({
				root,
				sourceRoots: ['src'],
				extensions: ['.ts'],
				documentation: { required: { functions: false, importSection: true } },
			}),
		).filter(({ kind: k }) => k === 'section'),
		[],
	);
});

test('documentation inserts a source COMPONENTS banner before the first JSX component', () => {
	const root = fixtureRoot('hygiene-component-source-section-');
	const file = fixtureFile(
		root,
		'src/card.tsx',
		"/*/////\nIMPORTS\n/////*/\n\n// COMPONENTS\nimport { Card } from 'ui';\n\n/*/////\nFAILURE SURFACE\n/////*/\n\n/** Renders a card. */\nexport function CardView() { return <Card />; }\n",
	);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.tsx'],
		documentation: { required: { functions: false, importSection: true } },
	});
	assert.deepEqual(
		docFindings(cfg)
			.filter(({ name: n }) => n === 'COMPONENTS')
			.map(({ reason: r }) => r),
		['add a COMPONENTS section after imports and before the first component'],
	);
	assert.equal(docSrcFile(cfg, file), true);
	assert.doesNotMatch(fixtureText(root, 'src/card.tsx'), /FAILURE SURFACE/u);
	assert.match(fixtureText(root, 'src/card.tsx'), /COMPONENTS[\s\S]*\/\*\* Renders a card\./u);
	assert.deepEqual(
		docFindings(cfg).filter(({ name: n }) => n === 'COMPONENTS'),
		[],
	);
	assert.equal(docSrcFile(cfg, file), false, 'component section normalization is idempotent');
});

test('documentation promotes an existing COMPONENTS group to a source banner', () => {
	const root = fixtureRoot('hygiene-component-group-');
	fixtureFile(root, 'src/card.tsx', "/*/////\nIMPORTS\n/////*/\n\nimport { Card } from 'ui';\n\n// COMPONENTS\n/** Renders a card. */\nexport function CardView() { return <Card />; }\n");
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.tsx'],
		documentation: { required: { functions: false, importSection: true } },
	});
	assert.ok(docFindings(cfg).some(({ name: n, reason: r }) => n === 'COMPONENTS' && r === 'add a COMPONENTS section after imports and before the first component'));
	assert.equal(docSrcFile(cfg, join(root, 'src/card.tsx')), true);
	assert.match(fixtureText(root, 'src/card.tsx'), /\n\/\*\/{3,}\nCOMPONENTS\n/u);
	assert.equal(
		docFindings(cfg).some(({ name: n, reason: r }) => n === 'COMPONENTS' && r === 'add a COMPONENTS section after imports and before the first component'),
		false,
	);
});

test('documentation inserts a CLI banner before runCapabilityCli', () => {
	const root = fixtureRoot('hygiene-cli-source-section-');
	const file = fixtureFile(root, 'src/cli.ts', "/*/////\nIMPORTS\n/////*/\n\nimport { runCapabilityCli } from 'core';\nrunCapabilityCli('check', () => []);\n");
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
		documentation: { required: { functions: false, importSection: true } },
	});
	assert.deepEqual(
		docFindings(cfg)
			.filter(({ name: n }) => n === 'CLI')
			.map(({ reason: r }) => r),
		['add a CLI section after imports and before the CLI entrypoint'],
	);
	assert.equal(docSrcFile(cfg, file), true);
	assert.match(fixtureText(root, 'src/cli.ts'), /IMPORTS[\s\S]*CLI[\s\S]*runCapabilityCli\('check'/u);
	assert.deepEqual(
		docFindings(cfg).filter(({ name: n }) => n === 'CLI'),
		[],
	);
	assert.equal(docSrcFile(cfg, file), false, 'CLI section normalization is idempotent');
});

test('documentation requires and inserts a TESTS section after imports', () => {
	const root = fixtureRoot('hygiene-test-section-');
	const file = fixtureFile(root, 'tests/sample.test.ts', "import test from 'node:test';\ntest('sample', () => {});\n");
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['tests'],
		extensions: ['.ts'],
		documentation: { required: { functions: false, importSection: true } },
	});
	assert.ok(docFindings(cfg).some(({ file: f, reason: r }) => f === 'tests/sample.test.ts' && r === 'add a TESTS section after imports and before the first test'));
	assert.equal(docSrcFile(cfg, file), true);
	assert.match(fixtureText(root, 'tests/sample.test.ts'), /from 'node:test';\n\n\/\*\/{3,}\nTESTS\n/u);
	assert.equal(
		docFindings(cfg).some(({ reason: r }) => r === 'add a TESTS section after imports and before the first test'),
		false,
	);
	assert.equal(docSrcFile(cfg, file), false, 'test section normalization is idempotent');
});

test('documentation inserts IMPORTS before TESTS while preserving the file header', () => {
	const root = fixtureRoot('hygiene-imports-and-tests-sections-');
	const file = fixtureFile(root, 'tests/sample.test.ts', "/**\n * tests/sample.test.ts\n * Checks a small public contract.\n */\nimport test from 'node:test';\ntest('sample', () => {});\n");
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['tests'],
		extensions: ['.ts'],
		documentation: { required: { functions: false, importSection: true } },
	});
	assert.ok(docFindings(cfg).some(({ name: n, reason: r }) => n === 'IMPORTS' && r === 'add an IMPORTS section heading before static imports'));
	assert.equal(docSrcFile(cfg, file), true);
	assert.match(fixtureText(root, 'tests/sample.test.ts'), /\* Checks a small public contract\.[\s\S]*IMPORTS[\s\S]*import test[\s\S]*TESTS[\s\S]*test\('sample'/u);
	assert.deepEqual(
		docFindings(cfg).filter(({ kind: k }) => k === 'section'),
		[],
	);
	assert.equal(docSrcFile(cfg, file), false);
});

test('test section detection follows runner aliases and ignores unrelated imports', () => {
	const root = fixtureRoot('hygiene-aliased-test-section-');
	fixtureFile(root, 'tests/alias.test.ts', "import { test as setup } from 'node:test';\nsetup('sample', () => {});\n");
	fixtureFile(root, 'tests/namespace.spec.ts', "import * as nodeTest from 'node:test';\nnodeTest.describe('sample', () => {});\n");
	fixtureFile(root, 'tests/default.test.ts', "import setup from 'node:test';\nsetup('sample', () => {});\n");
	fixtureFile(root, 'tests/commonjs.test.ts', "const { test: setup } = require('node:test');\nsetup('sample', () => {});\n");
	fixtureFile(root, 'tests/commonjs-namespace.test.ts', "const nodeTest = require('node:test');\nnodeTest.describe('sample', () => {});\n");
	fixtureFile(root, 'tests/unrelated.test.ts', "import { test } from 'unrelated-module';\ntest('sample', () => {});\n");
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['tests'],
		extensions: ['.ts'],
		documentation: { required: { functions: false, importSection: true } },
	});
	assert.equal(docFindings(cfg).filter(({ reason: r }) => r === 'add a TESTS section after imports and before the first test').length, 5);
	assert.equal(docSrcFile(cfg, join(root, 'tests/alias.test.ts')), true);
	assert.equal(docSrcFile(cfg, join(root, 'tests/namespace.spec.ts')), true);
	assert.equal(docSrcFile(cfg, join(root, 'tests/default.test.ts')), true);
	assert.equal(docSrcFile(cfg, join(root, 'tests/unrelated.test.ts')), true);
	assert.match(fixtureText(root, 'tests/unrelated.test.ts'), /IMPORTS/u);
	assert.doesNotMatch(fixtureText(root, 'tests/unrelated.test.ts'), /TESTS/u);
	assert.equal(docSrcFile(cfg, join(root, 'tests/commonjs.test.ts')), true);
	assert.equal(docSrcFile(cfg, join(root, 'tests/commonjs-namespace.test.ts')), true);
	assert.match(fixtureText(root, 'tests/alias.test.ts'), /from 'node:test';\n\n\/\*\/{3,}\nTESTS\n/u);
	assert.match(fixtureText(root, 'tests/namespace.spec.ts'), /from 'node:test';\n\n\/\*\/{3,}\nTESTS\n/u);
	assert.match(fixtureText(root, 'tests/default.test.ts'), /from 'node:test';\n\n\/\*\/{3,}\nTESTS\n/u);
	assert.match(fixtureText(root, 'tests/commonjs.test.ts'), /require\('node:test'\);\n\n\/\*\/{3,}\nTESTS\n/u);
	assert.match(fixtureText(root, 'tests/commonjs-namespace.test.ts'), /require\('node:test'\);\n\n\/\*\/{3,}\nTESTS\n/u);
	assert.equal(
		docFindings(cfg).some(({ file: f, reason: r }) => f === 'tests/unrelated.test.ts' && r === 'add a TESTS section after imports and before the first test'),
		false,
	);
	assert.deepEqual(
		docFindings(cfg).filter(({ reason: r }) => r === 'add a TESTS section after imports and before the first test'),
		[],
	);
});

test('documentation merges repeated section headings while preserving their source blocks', () => {
	const root = fixtureRoot('hygiene-duplicate-section-');
	const file = fixtureFile(
		root,
		'src/main.ts',
		"/*/////\nIMPORTS\n/////*/\n\nimport value from 'value';\n\n/*/////\nCONFIG\n/////*/\n\nconst first = value;\n\n/*/////\nCONFIG\n/////*/\n\nconst second = value;\nvoid first;\nvoid second;\n",
	);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
		documentation: { required: { functions: false, importSection: true } },
	});
	assert.ok(docFindings(cfg).some(({ reason: r }) => r === 'merge duplicate section headings'));
	assert.equal(docSrcFile(cfg, file), true);
	assert.equal((fixtureText(root, 'src/main.ts').match(/CONFIG/g) ?? []).length, 1);
	assert.match(fixtureText(root, 'src/main.ts'), /const first = value;[\s\S]*const second = value;/u);
	assert.equal(
		docFindings(cfg).some(({ reason: r }) => r === 'merge duplicate section headings'),
		false,
	);
	assert.equal(docSrcFile(cfg, file), false, 'duplicate section cleanup is idempotent');

	fixtureFile(root, 'src/adjacent.ts', '/*/////\nCONFIG\n/////*/\n/*/////\nCONFIG\n/////*/\nconst value = 1;\nvoid value;\n');
	assert.ok(docFindings(cfg).some(({ file: f, reason: r }) => f === 'src/adjacent.ts' && r === 'merge duplicate section headings'));
	assert.equal(docSrcFile(cfg, join(root, 'src/adjacent.ts')), true);
	assert.equal((fixtureText(root, 'src/adjacent.ts').match(/CONFIG/g) ?? []).length, 1);
	assert.equal(
		docFindings(cfg).some(({ file: f, reason: r }) => f === 'src/adjacent.ts' && r === 'merge duplicate section headings'),
		false,
	);
});

test('function phase groups may repeat and survive section cleanup', () => {
	const root = fixtureRoot('hygiene-function-phase-sections-');
	// hygiene-ignore single-use -- Keep the fixture path so findings are checked before the same file is normalized.
	const file = fixtureFile(
		root,
		'src/components.tsx',
		"/*//////////////////////////////////////////////////\nCOMPONENTS\n//////////////////////////////////////////////////*/\n\nfunction First() {\n\t// STATES\n\tconst [open, setOpen] = useState(false);\n\n\t// CONFIG\n\tconst title = 'First';\n\n\t// INIT\n\tuseEffect(() => setOpen(true), []);\n\n\t// PROCESSING\n\tconst toggle = () => setOpen(!open);\n\n\t// RENDER\n\treturn <button onClick={toggle}>{title}</button>;\n}\n\nfunction Second() {\n\t// STATES\n\tconst [open, setOpen] = useState(false);\n\n\t// CONFIG\n\tconst title = 'Second';\n\n\t// INIT\n\tuseEffect(() => setOpen(true), []);\n\n\t// PROCESSING\n\tconst toggle = () => setOpen(!open);\n\n\t// RENDER\n\treturn <button onClick={toggle}>{title}</button>;\n}\n",
	);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.tsx'],
		documentation: { required: { functions: false, importSection: true } },
	});
	assert.deepEqual(
		docFindings(cfg).filter(({ kind: k }) => k === 'section'),
		[],
	);
	assert.equal(docSrcFile(cfg, file), false);
	assert.equal((fixtureText(root, 'src/components.tsx').match(/\/\/ RENDER/g) ?? []).length, 2);
});

test('section cleanup recognizes comments after generic TypeScript arrows', () => {
	const root = fixtureRoot('hygiene-generic-arrow-sections-');
	const file = fixtureFile(
		root,
		'src/generic.ts',
		"const identity = <T>(value: T): T => value;\n/*/////\nCONFIG\n/////*/\nconst first = identity(1);\n/*/////\nCONFIG\n/////*/\nconst second = identity('two');\nvoid first;\nvoid second;\n",
	);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
		documentation: { required: { functions: false, importSection: true } },
	});
	assert.ok(docFindings(cfg).some(({ file: f, reason: r }) => f === 'src/generic.ts' && r === 'merge duplicate section headings'));
	assert.equal(docSrcFile(cfg, file), true);
	assert.equal((fixtureText(root, 'src/generic.ts').match(/CONFIG/g) ?? []).length, 1);
	assert.equal(
		docFindings(cfg).some(({ file: f, reason: r }) => f === 'src/generic.ts' && r === 'merge duplicate section headings'),
		false,
	);
	assert.equal(docSrcFile(cfg, file), false, 'generic TypeScript section cleanup is idempotent');
});

test('docSrcFile removes empty section banners without removing the following code', () => {
	const root = fixtureRoot('hygiene-empty-section-');
	const file = fixtureFile(
		root,
		'src/main.tsx',
		"/*/////\nIMPORTS\n/////*/\n\nimport React from 'react';\n\n/*/////\nFAILURE SURFACE\n/////*/\n\n/*/////\nCOMPONENTS\n/////*/\n\nexport function Panel() { return <div>{React.version}</div>; }\n",
	);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.tsx'],
		documentation: { required: { functions: false, importSection: true } },
	});
	assert.equal(docSrcFile(cfg, file), true);
	assert.doesNotMatch(fixtureText(root, 'src/main.tsx'), /FAILURE SURFACE/u);
	assert.match(fixtureText(root, 'src/main.tsx'), /COMPONENTS[\s\S]*export function Panel/u);
	assert.deepEqual(
		docFindings(cfg).filter(({ reason: r }) => r === 'remove the empty section heading or add its source content'),
		[],
	);
	assert.equal(docSrcFile(cfg, file), false, 'empty section cleanup is idempotent');

	fixtureFile(root, 'src/no-imports.ts', '/*/////\nIMPORTS\n/////*/\n\nconst ready = true;\nvoid ready;\n');
	assert.equal(docSrcFile(cfg, join(root, 'src/no-imports.ts')), true);
	assert.doesNotMatch(fixtureText(root, 'src/no-imports.ts'), /IMPORTS/u);

	fixtureFile(root, 'src/surface.astro', '---\n/*/////\nFAILURE SURFACE\n/////*/\n\n/*/////\nCONFIG\n/////*/\n\nconst ready = true;\n---\n<div>{ready}</div>\n');
	assert.equal(docSrcFile(cfg, join(root, 'src/surface.astro')), true);
	assert.doesNotMatch(fixtureText(root, 'src/surface.astro'), /FAILURE SURFACE/u);
	assert.match(fixtureText(root, 'src/surface.astro'), /CONFIG[\s\S]*const ready/u);
});

test('Astro frontmatter groups prop types and values under TYPES and CONFIG', () => {
	const root = fixtureRoot('hygiene-astro-frontmatter-sections-');
	const file = fixtureFile(
		root,
		'src/surface.astro',
		"---\n/*/////\nIMPORTS\n/////*/\n\nimport Layout from './Layout.astro';\n\ninterface Props { title: string }\n\n/*/////\nHELPERS\n/////*/\nconst cleanTitle = (value: string) => value.trim();\n\nconst { title = 'Planner' } = Astro.props;\nconst normalizedTitle = cleanTitle(title);\n---\n<Layout title={normalizedTitle} />\n",
	);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.astro'],
		documentation: { required: { functions: false, importSection: true } },
	});
	assert.deepEqual(
		docFindings(cfg)
			.filter(({ name: n }) => n === 'TYPES' || n === 'CONFIG')
			.map(({ name: n, reason: r }) => [n, r]),
		[
			['TYPES', 'add a TYPES section after imports and before Astro prop types'],
			['CONFIG', 'add a CONFIG section after imports and types and before Astro values'],
		],
	);
	assert.equal(docSrcFile(cfg, file), true);
	assert.match(fixtureText(root, 'src/surface.astro'), /TYPES[\s\S]*interface Props[\s\S]*HELPERS[\s\S]*const cleanTitle[\s\S]*CONFIG[\s\S]*const \{ title/u);
	assert.deepEqual(
		docFindings(cfg).filter(({ kind: k }) => k === 'section'),
		[],
	);
	assert.equal(docSrcFile(cfg, file), false, 'Astro frontmatter section normalization is idempotent');
});

test('Astro frontmatter inserts IMPORTS before TYPES and CONFIG', () => {
	const root = fixtureRoot('hygiene-astro-missing-imports-section-');
	const file = fixtureFile(root, 'src/surface.astro', "---\nimport Layout from './Layout.astro';\ninterface Props { title: string }\nconst { title } = Astro.props;\n---\n<Layout title={title} />\n");
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.astro'],
		documentation: { required: { functions: false, importSection: true } },
	});
	assert.equal(docSrcFile(cfg, file), true);
	assert.match(fixtureText(root, 'src/surface.astro'), /---\n\/\*\/{3,}\nIMPORTS[\s\S]*import Layout[\s\S]*TYPES[\s\S]*interface Props[\s\S]*CONFIG[\s\S]*Astro\.props/u);
	assert.deepEqual(
		docFindings(cfg).filter(({ kind: k }) => k === 'section'),
		[],
	);
	assert.equal(docSrcFile(cfg, file), false);
});

test('docSrcFile collects scattered top-level types under one TYPES section', () => {
	const root = fixtureRoot('hygiene-types-section-');
	const file = fixtureFile(
		root,
		'src/main.ts',
		"/**\n * src/main.ts\n * Type fixture header.\n */\n\n/*//////////////////////////////////////////////////\nIMPORTS\n//////////////////////////////////////////////////*/\n\nimport { value } from './value';\n\n/** First shape. */\ninterface First { id: string }\n\nconst enabled = Boolean(value);\n\n/*//////////////////////////////////////////////////\nTYPES\n//////////////////////////////////////////////////*/\n\n/** Second shape. */\ntype Second = { name: string };\n\nexport { enabled };\n",
	);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
		documentation: { required: { functions: false, importSection: true } },
	});
	assert.deepEqual(
		docFindings(cfg)
			.filter(({ name: n }) => n === 'TYPES')
			.map(({ reason: r }) => r),
		['group top-level type declarations under populated TYPES or domain sections after imports'],
	);
	assert.equal(docSrcFile(cfg, file), true);
	const updated = fixtureText(root, 'src/main.ts');
	assert.match(updated, /^\/\*\*[\s\S]*src\/main\.ts[\s\S]*IMPORTS[\s\S]*TYPES[\s\S]*First shape\.[\s\S]*interface First[\s\S]*Second shape\.[\s\S]*type Second[\s\S]*const enabled/u);
	assert.equal((updated.match(/TYPES/g) ?? []).length, 1);
	assert.deepEqual(
		docFindings(cfg).filter(({ name: n }) => n === 'TYPES'),
		[],
	);
	assert.equal(docSrcFile(cfg, file), false, 'type grouping is idempotent');
});

test('docSrcFile preserves top-level types grouped under populated domain sections', () => {
	const root = fixtureRoot('hygiene-types-domain-sections-');
	fixtureFile(
		root,
		'src/main.ts',
		"/**\n * src/main.ts\n * Type fixture header.\n */\n\n/*//////////////////////////////////////////////////\nIMPORTS\n//////////////////////////////////////////////////*/\n\nimport { value } from './value';\n\n/*//////////////////////////////////////////////////\nACTIONS\n//////////////////////////////////////////////////*/\n\n/** Action shape. */\nexport type Action = { id: string };\n\n/*//////////////////////////////////////////////////\nDOCUMENTS\n//////////////////////////////////////////////////*/\n\n/** Document shape. */\nexport type Document = { title: string };\n",
	);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
		documentation: { required: { functions: false, importSection: true } },
	});
	assert.deepEqual(
		docFindings(cfg).filter(({ kind: k }) => k === 'section'),
		[],
	);
	assert.equal(docSrcFile(cfg, join(root, 'src/main.ts')), false, 'domain sections are preserved without autofix');
	assert.match(fixtureText(root, 'src/main.ts'), /ACTIONS[\s\S]*type Action[\s\S]*DOCUMENTS[\s\S]*type Document/u);
});

test('file headers require a description below their repository-relative path', () => {
	const root = fixtureRoot('hygiene-file-header-description-');
	fixtureFile(root, 'src/missing.ts', '/**\n * src/missing.ts\n */\nexport const value = 1;\n');
	fixtureFile(root, 'src/valid.ts', '/**\n * src/valid.ts\n * Holds the shared value.\n */\nexport const value = 1;\n');
	assert.deepEqual(
		docFindings(
			createHygieneCfg({
				root,
				sourceRoots: ['src'],
				extensions: ['.ts'],
				documentation: { required: { functions: false, fileHeader: true } },
			}),
		)
			.filter(({ kind: k }) => k === 'file')
			.map(({ file: f, reason: r }) => [f, r]),
		[['src/missing.ts', 'add a meaningful file description after src/missing.ts']],
	);
});

test('single-line comment groups have whitespace before but not after the group', () => {
	const root = fixtureRoot('hygiene-comment-section-spacing-');
	const file = fixtureFile(root, 'src/main.ts', 'const ready = true;\n// HANDLERS\nconst handle = () => ready;\nvoid handle;\n');
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
		documentation: { required: { functions: false, importSection: true } },
	});
	assert.deepEqual(
		docFindings(cfg)
			.filter(({ reason: r }) => r.startsWith('add a blank line'))
			.map(({ file: n, line: l }) => [n, l]),
		[['src/main.ts', 2]],
	);
	assert.equal(docSrcFile(cfg, file), true);
	assert.equal(fixtureText(root, 'src/main.ts'), 'const ready = true;\n\n// HANDLERS\nconst handle = () => ready;\nvoid handle;\n');
	assert.equal(docSrcFile(cfg, file), false, 'spacing normalization is idempotent');
});

test('banner sections have whitespace before and after the full banner', () => {
	const root = fixtureRoot('hygiene-banner-section-spacing-');
	// hygiene-ignore single-use -- Keep the fixture path named so each formatting assertion targets the same file.
	const file = fixtureFile(root, 'src/main.ts', 'const ready = true;\n/*/////\nCONFIG\n/////*/\nconst value = ready;\nvoid value;\n');
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
		documentation: { required: { functions: false, importSection: true } },
	});
	assert.deepEqual(
		docFindings(cfg)
			.filter(({ reason: r }) => r.startsWith('add a blank line'))
			.map(({ reason: r }) => r),
		['add a blank line before this comment section', 'add a blank line after this comment section'],
	);
	assert.equal(docSrcFile(cfg, file), true);
	assert.equal(fixtureText(root, 'src/main.ts'), 'const ready = true;\n\n/*/////\nCONFIG\n/////*/\n\nconst value = ready;\nvoid value;\n');
});

test('C documentation checks static definitions and header declarations with ownership, pointer parameters, and locations', () => {
	const root = fixtureRoot('hygiene-c-documentation-');
	fixtureFile(
		root,
		'src/c/compression/api.h',
		`/**
 * @brief Copies bytes into the output buffer.
 * @param input source bytes
 * @param output destination buffer
 * @param size number of bytes
 * @return number copied
 * @author kai
 */
size_t copy_bytes(const char *input, char *output, size_t size);
`,
	);
	fixtureFile(
		root,
		'src/c/compression/api.c',
		`#define FAKE_CALL(x) x(1)
/**
 * Copies bytes into the output buffer.
 * @param input source bytes
 * @param output destination buffer
 * @param size number of bytes
 * @return number copied
 * @author kai
 */
size_t copy_bytes(const char *input, char *output, size_t size) { return size; }
/** Clears the output buffer.
 * @author kai
 */
static void clear_buffer(void) { const char *text = "fake_call()"; (void)text; }
`,
	);
	// hygiene-ignore single-use -- Keep this test configuration named so its fixture scope is established before the check under test runs.
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src/c'],
		extensions: [],
		documentation: {
			cAuthors: { 'src/c': 'haadi', 'src/c/compression': 'kai' },
		},
	});
	assert.deepEqual(
		docFindings(cfg).map(({ name: n, file: f, line: l }) => [n, f, l]),
		[],
	);
});

test('C documentation treats matching header prototypes and source definitions as one documentation contract', () => {
	const root = fixtureRoot('hygiene-c-documentation-dedup-');
	fixtureFile(root, 'src/c/module/api.h', 'int transform(int value);\n');
	fixtureFile(root, 'src/c/module/impl.c', 'int transform(int value) { return value; }\n');
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src/c'],
		extensions: [],
	});
	// hygiene-ignore single-use -- Keep the reported findings list named while asserting its specific diagnostics.
	const findings = docFindings(cfg).filter(({ kind: k, name: n }) => k === 'function' && n === 'transform');
	assert.equal(findings.length, 1);
	fixtureFile(root, 'src/c/other/api.h', `/** Transforms a value.\n * @param value input value\n * @return transformed value\n * @author haadi\n */\nint transform_value(int value);\n`);
	fixtureFile(root, 'src/c/other/impl.c', 'int transform_value(int value) { return value; }\n');
	assert.deepEqual(
		docFindings(cfg).filter(({ kind: k, name: n }) => k === 'function' && n === 'transform_value'),
		[],
	);
});

test('C documentation reports missing, stale, ordered, undescribed, return, summary, and author fields', () => {
	const root = fixtureRoot('hygiene-c-documentation-errors-');
	fixtureFile(
		root,
		'src/c/encryption/crypto.c',
		`/**
 *
 * @param extra unused
 * @param output
 * @param input source
 * @author kai
 */
int transform(const char *input, char *output) { return 1; }
int undocumented(void);
/** Returns an empty result.
 * @return
 * @author marceline
 */
int empty_result(void);
`,
	);
	fixtureFile(root, 'src/c/login/session.c', `/** Starts a login session.\n * @author kai\n */\nvoid login_session(void);\n`);
	const findings = docFindings(
		createHygieneCfg({
			root,
			sourceRoots: ['src/c'],
			extensions: [],
			documentation: {
				cAuthors: {
					'src/c/encryption': 'marceline',
					'src/c/login': 'marceline',
				},
			},
		}),
	);
	assert.ok(findings.some(({ name: n, reason: r }) => n === '<summary>' && r.includes('summary')));
	assert.ok(findings.some(({ name: n, reason: r }) => n === '@param order' && r.includes('order')));
	assert.ok(findings.some(({ name: n, reason: r }) => n === '@param output' && r.includes('description')));
	assert.ok(findings.some(({ name: n, reason: r }) => n === '@param extra' && r.includes('stale')));
	assert.ok(findings.some(({ name: n }) => n === '@return'));
	assert.ok(findings.some(({ name: n }) => n === '@author marceline'));
	assert.ok(findings.some(({ file: f, name: n }) => f.endsWith('session.c') && n === '@author marceline'));
	assert.ok(findings.some(({ name: n, reason: r }) => n === '@return' && r.includes('description')));
	assert.ok(findings.some(({ file: f, line: l, name: n }) => f.endsWith('crypto.c') && l === 9 && n === 'undocumented'));
});

test('C documentation ignores comments, literals, macro bodies, controls, and pointer declarations', () => {
	const root = fixtureRoot('hygiene-c-documentation-mask-');
	fixtureFile(
		root,
		'src/c/main.c',
		`#define HIDDEN() fake(1)
const char *text = "fake_call()";
/* fake_comment() */
void (*callback)(int value);
/** Runs the callback.
 * @param callback callback function
 * @param value callback argument
 * @author haadi
 */
void invoke(void (*callback)(int), int value) { if (value) callback(value); }
`,
	);
	// hygiene-ignore single-use -- Keep this test configuration named so its fixture scope is established before the check under test runs.
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src/c'],
		extensions: [],
		documentation: { cAuthors: { 'src/c': 'haadi' } },
	});
	assert.deepEqual(
		docFindings(cfg).map(({ name: n }) => n),
		[],
	);
});

test('documentation policy excludes generated and vendor source trees', () => {
	const root = fixtureRoot('hygiene-documentation-pruned-');
	fixtureFile(root, 'src/main.ts', 'function documentedScope() { return true; }\n');
	fixtureFile(root, 'src/generated/generated.ts', 'function generatedHelper() { return true; }\n');
	fixtureFile(root, 'src/vendor/vendor.ts', 'function vendorHelper() { return true; }\n');
	// hygiene-ignore single-use -- Keep this test configuration named so its fixture scope is established before the check under test runs.
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	assert.deepEqual(
		docFindings(cfg).map(({ name: n }) => n),
		['documentedScope'],
	);
});

test('documented commands diagnose and fix only deprecated pnpm directory flags in configured shell fences', () => {
	const root = fixtureRoot('hygiene-documented-cmds-');
	fixtureFile(
		root,
		'docs/commands.md',
		[
			'Historical note: `pnpm -C old-tool test` is preserved as prose.',
			'```sh',
			'pnpm -C packages/app test',
			'  pnpm --prefix "packages/docs" build -- --watch',
			'npm --prefix packages/legacy test',
			'```',
			'```text',
			'pnpm -C examples test',
			'```',
		].join('\n'),
	);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
		documentation: { cmdRoots: ['docs'] },
	});
	assert.deepEqual(
		docCmdFindings(cfg).map(({ line: l, cmd: c }) => [l, c]),
		[
			[3, 'pnpm -C packages/app test'],
			[4, 'pnpm --prefix "packages/docs" build -- --watch'],
		],
	);
	assert.equal(fixDocCmds(cfg), 2);
	assert.equal(
		fixtureText(root, 'docs/commands.md'),
		[
			'Historical note: `pnpm -C old-tool test` is preserved as prose.',
			'```sh',
			'pnpm --dir packages/app test',
			'  pnpm --dir "packages/docs" build -- --watch',
			'npm --prefix packages/legacy test',
			'```',
			'```text',
			'pnpm -C examples test',
			'```',
		].join('\n'),
	);
	assert.equal(fixDocCmds(cfg), 0, 'the transformation is idempotent');
	assert.deepEqual(docCmdFindings(cfg), []);
});

test('documented command check is disabled without explicit roots and preserves CRLF', () => {
	const root = fixtureRoot('hygiene-document-command-disabled-');
	fixtureFile(root, 'docs/commands.md', '```bash\r\npnpm -C packages/app test\r\n```\r\n');
	// hygiene-ignore single-use -- Keep the disabled-check configuration distinct from the enabled configuration asserted later.
	const disabled = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	assert.deepEqual(docCmdFindings(disabled), []);
	// hygiene-ignore single-use -- Keep this test configuration named so its fixture scope is established before the check under test runs.
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
		documentation: { cmdRoots: ['docs'] },
	});
	assert.equal(fixDocCmds(cfg), 1);
	assert.equal(fixtureText(root, 'docs/commands.md'), '```bash\r\npnpm --dir packages/app test\r\n```\r\n');
});

test('documented command autofix preserves mixed line endings', () => {
	const root = fixtureRoot('hygiene-document-command-mixed-lines-');
	fixtureFile(root, 'docs/commands.md', '```sh\r\npnpm -C packages/app test\r\npnpm --prefix packages/docs build\n```\n');
	// hygiene-ignore single-use -- Keep this test configuration named so its fixture scope is established before the check under test runs.
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
		documentation: { cmdRoots: ['docs'] },
	});
	assert.equal(fixDocCmds(cfg), 2);
	assert.equal(fixtureText(root, 'docs/commands.md'), '```sh\r\npnpm --dir packages/app test\r\npnpm --dir packages/docs build\n```\n');
});

test('documentation policy independently reports types, exported functions, and inline functions', () => {
	const root = fixtureRoot('hygiene-documentation-policy-');
	fixtureFile(
		root,
		'src/main.ts',
		`/** src/main.ts */
type MissingAlias = string;
interface MissingContract { read(): string; }
class MissingClass {}
enum MissingStatus { Ready }
function privateHelper() { return true; }
export function publicHelper() { return true; }
const arrowHelper = () => true;
const expressionHelper = function () { return true; };
/**
 * Returns a value for callers.
 * @param value - Input value.
 * @returns The same value.
 */
function documented(value: string) { return value; }
void [privateHelper, publicHelper, arrowHelper, expressionHelper, documented];
`,
	);
	assert.deepEqual(
		docFindings(
			createHygieneCfg({
				root,
				sourceRoots: ['src'],
				extensions: ['.ts'],
				documentation: {
					required: {
						types: true,
						functions: false,
						exportedFunctions: true,
						noInlineFunctions: true,
					},
				},
			}),
		).map(f => [f.kind, f.name, f.severity]),
		[
			['type', 'MissingAlias', 'error'],
			['type', 'MissingContract', 'error'],
			['type', 'MissingClass', 'error'],
			['type', 'MissingStatus', 'error'],
			['function', 'publicHelper', 'error'],
			['inline', 'arrowHelper', 'error'],
			['inline', 'expressionHelper', 'error'],
		],
	);
});

test('noInlineFunctions preserves only fully documented named callbacks from real React memo hooks', () => {
	const root = fixtureRoot('hygiene-document-react-memo-');
	fixtureFile(
		root,
		'node_modules/react/index.d.ts',
		`export declare function useMemo<T>(factory: (...args: any[]) => T, deps: readonly unknown[]): T;
export declare function useCallback<T extends (...args: any[]) => unknown>(callback: T, deps: readonly unknown[]): T;
declare const React: { useMemo: typeof useMemo; useCallback: typeof useCallback };
export default React;
`,
	);
	fixtureFile(root, 'src/fake.ts', `export declare function useMemo<T>(factory: (...args: any[]) => T, deps: readonly unknown[]): T;\n`);
	fixtureFile(
		root,
		'src/main.ts',
		`/** src/main.ts */
import React, { useMemo as memo, useCallback } from 'react';
import * as ReactNamespace from 'react';
import { useMemo as fakeMemo } from './fake.js';
const viaAlias = memo(
  /** Computes the requested value.\n   * @param value - Input value.\n   * @returns The computed value.\n   */
  function memoCallback(value: number): number { return value; },
  [1],
);
const viaDefault = React.useMemo(
  /** Computes a stable value.\n   * @returns The computed value.\n   */
  function defaultMemoCallback(): number { return 2; },
  [],
);
const viaNamespace = ReactNamespace.useCallback(
  /** Produces a stable callback.\n   * @returns The callback.\n   */
  function namespaceCallback(): number { return 3; },
  [],
);
const viaNamedHook = useCallback(
  /** Produces a memoized callback.\n   * @returns The callback.\n   */
  function namedHookCallback(): number { return 4; },
  [],
);
const undocumented = memo(function undocumentedCallback() { return 5; }, []);
const arrow = memo(() => 6, []);
const fake = fakeMemo(
  /** This lookalike is not React.\n   * @returns A value.\n   */
  function fakeMemoCallback(): number { return 7; },
  [],
);
const missingParameter = memo(
  /** Has incomplete parameter documentation.\n   * @returns The value.\n   */
  function missingParameterDoc(value: number): number { return value; },
  [],
);
const missingReturn = memo(
  /** Has incomplete return documentation.\n   * @param value - Input value.\n   */
  function missingReturnDoc(value: number): number { return value; },
  [],
);
const notFirstArgument = memo(
  [
    /** Is not the first argument.\n     * @returns A value.\n     */
    function laterCallback(): number { return 8; },
  ],
  [],
);
void [viaAlias, viaDefault, viaNamespace, viaNamedHook, undocumented, arrow, fake, missingParameter, missingReturn, notFirstArgument];
`,
	);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
		documentation: { required: { functions: false, noInlineFunctions: true } },
	});
	const expected = ['<anonymous>', 'fakeMemoCallback', 'laterCallback', 'missingParameterDoc', 'missingReturnDoc', 'undocumentedCallback'];
	assert.deepEqual(
		docFindings(cfg)
			.filter(f => f.kind === 'inline')
			.map(f => f.name)
			.sort(),
		expected,
	);
	assert.deepEqual(
		docFindings(cfg, createHygieneAnalysis(cfg))
			.filter(f => f.kind === 'inline')
			.map(f => f.name)
			.sort(),
		expected,
	);
});

test('default function policy requires docs for private methods, constructors, and named function values but ignores callbacks', () => {
	const root = fixtureRoot('hygiene-document-all-named-functions-');
	fixtureFile(
		root,
		'src/main.ts',
		`/** src/main.ts */
class Box {
  /** Describes a value lookup. */
  private lookup(key: string): string { return key; }
  constructor(seed: string) { void seed; }
  close(): void {}
}
function helper(value: number): number { return value; }
const namedArrow = (flag: boolean) => flag;
[1].forEach((item) => void item);
`,
	);
	// hygiene-ignore single-use -- Keep this test configuration named so its fixture scope is established before the check under test runs.
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	assert.deepEqual(
		docFindings(cfg).map(({ kind: k, name: n }) => [k, n]),
		[
			['param', '@param key'],
			['return', '@return'],
			['function', 'constructor'],
			['function', 'close'],
			['function', 'helper'],
			['function', 'namedArrow'],
		],
	);
});

test('documentation policy relies on the owning algorithm for local helpers and callbacks', () => {
	const root = fixtureRoot('hygiene-local-helper-docs-');
	fixtureFile(
		root,
		'src/main.ts',
		`/** Processes a value with one local calculation step.\n * @param value - Input value.\n * @returns Processed value.\n */
export function processValue(value: number): number {
	function calculate(): number { return value + 1; }
	const doubled = (item: number) => item * 2;
	return doubled(calculate());
}
`,
	);
	// hygiene-ignore single-use -- Keep this test configuration named so its fixture scope is established before the check under test runs.
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	assert.deepEqual(docFindings(cfg), []);
});

test('documentation policy skips the explicit generated regex-dedup registry marker', () => {
	const root = fixtureRoot('hygiene-generated-regex-docs-');
	fixtureFile(root, 'src/shared/regex.mjs', '// Generated by @terra-symposium/hygiene regex-dedup. Do not edit.\nexport const REGEX_WORD_REGEX = () => /word/;\n');
	fixtureFile(root, 'src/shared/legacy.mjs', '// Generated by @terra-symposium/hygiene regex-dedup. Do not edit.\nexport const REGEX_WORD_REGEX = () => /word/;\n');
	fixtureFile(
		root,
		'src/shared/documented.mjs',
		'/**\n * shared/regex.mjs\n */\n\n// Generated by @terra-symposium/hygiene regex-dedup. Do not edit.\nexport const REGEX_WORD_REGEX = () => /word/;\n',
	);
	fixtureFile(root, 'src/spoof.mjs', 'export function before() { return 1; }\n// Generated by @terra-symposium/hygiene regex-dedup. Do not edit.\n');
	fixtureFile(root, 'src/handwritten.mjs', 'export function handwritten() { return 1; }\n');
	// hygiene-ignore single-use -- Keep this test configuration named so its fixture scope is established before the check under test runs.
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.mjs'],
	});
	assert.deepEqual(
		docFindings(cfg).map(({ file: f, name: n }) => [f, n]),
		[
			['src/handwritten.mjs', 'handwritten'],
			['src/spoof.mjs', 'before'],
		],
	);
});

test('local object methods need their own documentation despite a documented interface', () => {
	const root = fixtureRoot('hygiene-object-contract-docs-');
	fixtureFile(
		root,
		'src/repository.ts',
		`/** Describes the repository contract used by callers. */
interface CourseRepository {
  /** Loads one course by its stable key.
   * @param key - Stable identifier for the requested course.
   * @returns The matching course record.
   */
  loadCourse(key: string): string;
}
const fakeRepository: CourseRepository = {
  loadCourse(key) { return key; },
};
void fakeRepository;
`,
	);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	assert.deepEqual(
		docFindings(cfg, createHygieneAnalysis(cfg)).map(({ kind: f, name: n }) => [f, n]),
		[['function', 'loadCourse']],
	);
});

test('description audits respect the configured function and exported-function documentation scope', () => {
	const root = fixtureRoot('hygiene-documentation-description-scope-');
	fixtureFile(
		root,
		'src/main.ts',
		`/**
 * @param value
 */
function privateHelper(value: string) { return value; }
/**
 * @param value
 */
export function publicHelper(value: string) { return value; }
void [privateHelper, publicHelper];
`,
	);
	// hygiene-ignore single-use -- Keep this test configuration named so its fixture scope is established before the check under test runs.
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
		documentation: {
			required: { types: true, functions: false, exportedFunctions: true },
		},
	});
	assert.deepEqual(
		docFindings(cfg).map(({ kind: k, name: n }) => [k, n]),
		[
			['summary', '<TSDoc summary>'],
			['param', '@param value'],
			['return', '@return'],
		],
	);
});

test('documentation findings detect missing tags on one-line TSDoc attached to an exported function', () => {
	const root = fixtureRoot('hygiene-one-line-function-doc-');
	fixtureFile(
		root,
		'src/main.ts',
		`/** Keeps Dialog state local while accepting legacy dashboard URLs as one-time open requests. */
export function useDashboardConfigurationDialog(initialConfigure: string | undefined, allowed: readonly string[]) {
	return { configure: initialConfigure, allowed };
}
`,
	);
	// hygiene-ignore single-use -- Keep this test configuration named so its fixture scope is established before the check under test runs.
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
		documentation: { required: { exportedFunctions: true } },
	});
	assert.deepEqual(
		docFindings(cfg).map(f => [f.kind, f.name, f.severity]),
		[
			['param', '@param initialConfigure', 'error'],
			['param', '@param allowed', 'error'],
			['return', '@return', 'error'],
		],
	);
});

test('documentation errors identify detached TSDoc without rewriting it', () => {
	const root = fixtureRoot('hygiene-detached-tsdoc-');
	const orig = `/** src/main.ts */
/** Describes a declaration that was removed. */
`;
	// hygiene-ignore single-use -- Keep this source fixture path named so the test can identify the exact file under inspection.
	const file = fixtureFile(root, 'src/main.ts', orig);
	// hygiene-ignore single-use -- Keep this test configuration named so its fixture scope is established before the check under test runs.
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	assert.deepEqual(
		docFindings(cfg).map(({ kind: k, name: n, severity: s }) => [k, n, s]),
		[['orphan', '<detached TSDoc>', 'error']],
	);
	assert.equal(removeNonCodeComments(file), false);
	assert.equal(fixtureText(root, 'src/main.ts'), orig);
});

test('documentation recognizes an inline JSDoc expression cast', () => {
	const root = fixtureRoot('hygiene-inline-jsdoc-cast-');
	fixtureFile(root, 'src/main.mjs', '/** src/main.mjs */\nconst ids = values.map(value => /** @type {{ id: string }} */ (value).id);\n');
	assert.deepEqual(
		docFindings(createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.mjs'] })).filter(f => f.kind === 'orphan'),
		[],
	);
});

test('documentation recognizes standalone JSDoc typedef declarations and audits their summaries', () => {
	const root = fixtureRoot('hygiene-jsdoc-typedef-');
	fixtureFile(
		root,
		'src/transcripts.mjs',
		`/** src/transcripts.mjs */
/** Metadata allowlist supported by one explicit transcript source mapping.
 * @typedef {Record<string, unknown> & {week?: number|string, recordingUrl?: string}} MappingRecord
 */
/** One expected transcript source used by the coverage report.
 * @typedef {{id: string, week: number|string, title?: string}} ExpectedMeeting
 */
/**
 * @typedef {{source: string, sha256: string, bytes: number}} MissingSummary
 */
`,
	);
	// hygiene-ignore single-use -- Keep this test configuration named so its fixture scope is established before the check under test runs.
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.mjs'],
		documentation: { required: { types: true } },
	});
	assert.deepEqual(
		docFindings(cfg).map(({ kind: f, name: n }) => [f, n]),
		[['summary', '<TSDoc summary>']],
	);
});

test('documentation errors identify an earlier TSDoc block left before a declaration', () => {
	const root = fixtureRoot('hygiene-duplicate-tsdoc-');
	fixtureFile(
		root,
		'src/main.ts',
		`/** This description belongs to a removed declaration. */
/** Converts a title to its normalized form.
 * @param title Authored title text to normalize.
 * @return The normalized title.
 */
export function normalizeTitle(title: string): string { return title.trim(); }
`,
	);
	// hygiene-ignore single-use -- Keep this test configuration named so its fixture scope is established before the check under test runs.
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
		documentation: { required: { exportedFunctions: true } },
	});
	assert.deepEqual(
		docFindings(cfg).map(({ kind: f, name: n, severity: s }) => [f, n, s]),
		[['orphan', '<detached TSDoc>', 'error']],
	);
});

test('documentation description audit accepts TSDoc attached to a type member', () => {
	const root = fixtureRoot('hygiene-property-tsdoc-');
	fixtureFile(
		root,
		'src/main.ts',
		`type CompatibilityInput = {
	/** Keeps legacy action policy out of the canonical builder during migration. */
	proposedActions?: never[];
};
`,
	);
	// hygiene-ignore single-use -- Keep this test configuration named so its fixture scope is established before the check under test runs.
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	assert.deepEqual(docFindings(cfg), []);
});

test('documentation findings reject stale props tags and require individual destructured parameter tags', () => {
	const root = fixtureRoot('hygiene-destructured-function-doc-');
	fixtureFile(
		root,
		'src/main.ts',
		`/**
 * Renders the selected label.
 * @param props - The aggregate display options.
 */
export function renderLabel({ label }: { label: string }) { return label; }
`,
	);
	// hygiene-ignore single-use -- Keep this test configuration named so its fixture scope is established before the check under test runs.
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
		documentation: { required: { exportedFunctions: true } },
	});
	assert.deepEqual(
		docFindings(cfg).map(f => [f.kind, f.name, f.reason]),
		[
			['param', '@param label', 'document the label parameter'],
			['param', '@param props', 'remove stale @param props'],
			['return', '@return', 'document the value returned by this function'],
		],
	);
});

test('documentation accepts a props tag for a destructured rest binding', () => {
	const root = fixtureRoot('hygiene-destructured-rest-doc-');
	fixtureFile(
		root,
		'src/main.ts',
		`/**
 * Renders a label with forwarded attributes.
 *
 * @param label - Label to render.
 * @param props - Additional attributes.
 *
 * @return The rendered label.
 */
export function renderLabel({ label, ...props }: { label: string; id?: string }) { return label + (props.id ?? ''); }
`,
	);
	// hygiene-ignore single-use -- Keep the fixture configuration named for the assertion below.
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
		documentation: {
			required: { exportedFunctions: true, multilineTsdoc: true },
		},
	});
	assert.deepEqual(docFindings(cfg), []);
});

test('documentation ignores comment markers in glob strings', () => {
	const root = fixtureRoot('hygiene-comment-glob-');
	fixtureFile(root, 'src/main.ts', "export const config = { ignored: ['/tmp/render/**'] };\nconst template = `/** Generated text ${value} */`;\n");
	assert.deepEqual(
		docFindings(
			createHygieneCfg({
				root,
				sourceRoots: ['src'],
				extensions: ['.ts'],
				documentation: { required: { multilineTsdoc: true } },
			}),
		),
		[],
	);
});

test('documentation accepts multiline TSDoc attached to nested type nodes', () => {
	const root = fixtureRoot('hygiene-nested-type-doc-');
	fixtureFile(
		root,
		'src/main.ts',
		`type Choices = ReadonlyArray<
  /**
   * Heading choice.
   */
  { heading: string }
  | /**
     * Insertion choice.
     */
    { insertion: string }
>;
type Dialogue = { block: /**
 * Inline block type.
 */ Choices };
`,
	);
	assert.deepEqual(
		docFindings(
			createHygieneCfg({
				root,
				sourceRoots: ['src'],
				extensions: ['.ts'],
				documentation: { required: { functions: false, multilineTsdoc: true } },
			}),
		),
		[],
	);
});

test('documentation accepts inline JSDoc type annotations on parameters', () => {
	const root = fixtureRoot('hygiene-jsdoc-param-cast-');
	fixtureFile(root, 'src/main.js', `export function read(/** @type {string} */ value) { return value; }\n`);
	assert.deepEqual(
		docFindings(
			createHygieneCfg({
				root,
				sourceRoots: ['src'],
				extensions: ['.js'],
				documentation: { required: { functions: false, multilineTsdoc: true } },
			}),
		),
		[],
	);
});

test('documentation description audits report missing prose while accepting documented tags and optional tags', () => {
	const root = fixtureRoot('hygiene-documentation-descriptions-');
	fixtureFile(
		root,
		'src/main.ts',
		`/**
 * src/main.ts
 * This file has a meaningful purpose.
 */
/**
 * Reads one value from the source.
 * @param {string} [value=default] - The value to read.
 * @typeParam T The value type.
 * @returns The selected value.
 * @internal
 */
function read<T>(value: string): string { return value; }
/**
 * @param missing
 * @deprecated
 */
function incomplete(missing: string): string { return missing; }
const commentText = '/** @param fake */';
void [read, incomplete, commentText];
`,
	);
	const findings = docFindings(createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.ts'] }));
	assert.deepEqual(
		findings.map(f => [f.kind, f.name, f.reason]),
		[
			['summary', '<TSDoc summary>', 'add a meaningful description for this TSDoc block'],
			['param', '@param missing', 'add a meaningful description for @param missing'],
			['tag', '@deprecated', 'add a meaningful description for @deprecated'],
			['return', '@return', 'document the value returned by this function'],
		],
	);
	assert.ok(findings.every(f => f.severity === 'error'));
});

test('documentation diagnostics report empty parameter and return descriptions', () => {
	const root = fixtureRoot('hygiene-empty-doc-tags-');
	fixtureFile(
		root,
		'src/main.ts',
		`/** Performs one check.\n * @param value\n * @return\n */
export function check(value: string): string { return value; }
`,
	);
	// hygiene-ignore single-use -- Keep this test configuration named so its fixture scope is established before the check under test runs.
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
		documentation: { required: { exportedFunctions: true } },
	});
	assert.deepEqual(
		docFindings(cfg).map(({ kind: c, name: n }) => [c, n]),
		[
			['param', '@param value'],
			['return', '@return'],
		],
	);
});

test('documentation audits validate arrow-function tags and reject stale parameter names', () => {
	const root = fixtureRoot('hygiene-arrow-function-tsdoc-');
	fixtureFile(
		root,
		'src/main.ts',
		`/** Keeps the active route when the proposed path is its ancestor.
 * @param curr
 * @param n Proposed path selected by the user.
 * @param current Previous path before navigation.
 * @param next Path proposed by the navigation event.
 * @return
 */
export const keepDeepPath = (curr: string, n: string): string => n;
`,
	);
	assert.deepEqual(
		docFindings(
			createHygieneCfg({
				root,
				sourceRoots: ['src'],
				extensions: ['.ts'],
				documentation: { required: { exportedFunctions: true } },
			}),
		).map(({ kind: f, name: n, reason: r }) => [f, n, r]),
		[
			['param', '@param curr', 'add a meaningful description for @param curr'],
			['return', '@return', 'add a meaningful description for @return'],
			['param', '@param current', 'remove stale @param current'],
			['param', '@param next', 'remove stale @param next'],
		],
	);
});

test('documentation accepts tags for properties of an object parameter', () => {
	const root = fixtureRoot('hygiene-nested-parameter-tsdoc-');
	fixtureFile(
		root,
		'src/main.ts',
		`/** Resolves a workspace using its configured project.
 * @param options Host configuration for the workspace.
 * @param options.project Project identifier used to resolve the workspace.
 * @return The resolved workspace path.
 */
export function resolveWorkspace(options: { project: string }): string { return options.project; }
`,
	);
	// hygiene-ignore single-use -- Keep this test configuration named so its fixture scope is established before the check under test runs.
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
		documentation: { required: { exportedFunctions: true } },
	});
	assert.deepEqual(docFindings(cfg), []);
});

test('documentation description audit continues after nested template expressions and ignores comment-shaped string content', () => {
	const root = fixtureRoot('hygiene-documentation-after-template-');
	fixtureFile(
		root,
		'src/main.mjs',
		[
			"const selectedGroup = 'suite';",
			"const value = `before ${selectedGroup.replace(/[.*]/g, '\\\\$&')} after`;",
			"const nested = `outer ${selectedGroup ? `inner ${selectedGroup}` : 'none'}`;",
			"const example = '/** @param hidden */';",
			'void [value, nested, example];',
			'/**',
			' *',
			' * @param value',
			' *',
			' * @return',
			' */',
			'function read(input) { return `${value}${input}`; }',
		].join('\n'),
	);
	// hygiene-ignore single-use -- Keep this test configuration named so its fixture scope is established before the check under test runs.
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.mjs'],
	});
	assert.deepEqual(
		docFindings(cfg).map(f => [f.kind, f.name]),
		[
			['summary', '<TSDoc summary>'],
			['param', '@param value'],
			['return', '@return'],
			['param', '@param input'],
			['param', '@param value'],
		],
	);
});

test('documentation audits recognize a BOM and shebang before a generated file header', () => {
	const root = fixtureRoot('hygiene-documentation-header-');
	fixtureFile(root, 'src/script.ts', '\uFEFF#!/usr/bin/env node\n/**\n * src/script.ts\n * Runs the fixture as a script.\n */\nconst value = true;\nvoid value;\n');
	// hygiene-ignore single-use -- Keep this test configuration named so its fixture scope is established before the check under test runs.
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	assert.deepEqual(docFindings(cfg), []);
});

test('docSrcFile leaves missing documentation for an author to write', () => {
	const root = fixtureRoot('hygiene-document-scaffold-');
	const file = fixtureFile(
		root,
		'src/main.ts',
		`/** Existing description. */
type Existing = string;
type Missing = number;
/** Existing helper. */
function existing() { return true; }
function missing() { return false; }
export function publicMissing() { return true; }
const inline = () => true;
void [existing, missing, publicMissing, inline];
`,
	);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
		documentation: {
			required: {
				types: true,
				functions: true,
				exportedFunctions: true,
				noInlineFunctions: true,
			},
		},
	});
	assert.equal(docSrcFile(cfg, file), true, 'type declarations are grouped mechanically');
	const first = fixtureText(root, 'src/main.ts');
	assert.match(first, /TYPES[\s\S]*type Existing[\s\S]*type Missing/u);
	assert.match(first, /function missing\(\)/u, 'missing prose remains for an author to write');
	assert.ok(docFindings(cfg).some(({ kind: k, name: n }) => k === 'function' && n === 'missing'));
	assert.equal(docSrcFile(cfg, file), false);
	assert.equal(fixtureText(root, 'src/main.ts'), first);
	assert.equal(docSrcFile({ ...cfg, documentation: { required: { types: true } }, root }, fixtureFile(root, 'src/notes.json', '{"value": true}\n')), false);
	assert.equal(fixtureText(root, 'src/notes.json'), '{"value": true}\n');
	assert.equal(docSrcFile(createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.ts'] }), file), false);
});

test('docSrcFile formats existing TSDoc openings without changing prose or inline type casts', () => {
	const root = fixtureRoot('hygiene-document-format-tsdoc-');
	const file = fixtureFile(
		root,
		'src/main.ts',
		'/** Keeps this description. */\r\nexport const documented = true;\r\n/** @type {number} */\r\nconst inline = 1;\r\nconst cast = /** @type {number} */ (1);\r\n/** Existing details.\r\n * The second line remains.\r\n */\r\nexport const value = inline + cast;\r\n',
	);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
		documentation: { required: { functions: false, multilineTsdoc: true } },
	});
	assert.equal(docSrcFile(cfg, file), true);
	assert.equal(
		fixtureText(root, 'src/main.ts'),
		'/**\r\n * Keeps this description.\r\n */\r\nexport const documented = true;\r\n/** @type {number} */\r\nconst inline = 1;\r\nconst cast = /** @type {number} */ (1);\r\n/**\r\n * Existing details.\r\n * The second line remains.\r\n */\r\nexport const value = inline + cast;\r\n',
	);
	assert.equal(docSrcFile(cfg, file), false, 'formatting is idempotent');
	assert.deepEqual(docFindings(cfg), []);
});

test('legacy source maintenance preserves authored comments and section labels', () => {
	const root = fixtureRoot('hygiene-documentation-maintenance-no-op-');
	const orig = `/** Purpose belongs to the source author. */
/*//////////////////////////////////////////////////
CUSTOM SECTION
//////////////////////////////////////////////////*/
export const value = true;
`;
	// hygiene-ignore single-use -- Keep this source fixture path named so the test can identify the exact file under inspection.
	const file = fixtureFile(root, 'src/main.ts', orig);
	assert.equal(maintainSrcFile(root, file), false);
	assert.equal(fixtureText(root, 'src/main.ts'), orig);
});

test('duplicate import audit reports repeated type bindings with their later source location', () => {
	const root = fixtureRoot('hygiene-import-audit-');
	const file = fixtureFile(
		root,
		'src/main.ts',
		`import type { RecordData } from './types';
import type { RecordData } from './types';
export type Result = RecordData;
`,
	);
	assert.deepEqual(duplicateImportFindings([file]), [{ file, line: 2, module: './types' }]);
	assert.equal(fixDuplicateImports([file]), 1);
	assert.equal(fixtureText(root, 'src/main.ts'), "import type { RecordData } from './types';\nexport type Result = RecordData;\n");
	assert.deepEqual(duplicateImportFindings([file]), []);
});

test('duplicate import autofix leaves declarations with attached comments unchanged', () => {
	const root = fixtureRoot('hygiene-import-audit-comment-');
	const orig = "import type { RecordData } from './types';\n// Keep this explanation beside the repeated declaration.\nimport type { RecordData } from './types';\nexport type Result = RecordData;\n";
	const file = fixtureFile(root, 'src/main.ts', orig);
	assert.equal(fixDuplicateImports([file]), 0);
	assert.equal(fixtureText(root, 'src/main.ts'), orig);
	assert.deepEqual(duplicateImportFindings([file]), [{ file, line: 3, module: './types' }]);
});

test('duplicate import audit and autofix inspect only Astro frontmatter', () => {
	const root = fixtureRoot('hygiene-astro-import-audit-');
	// hygiene-ignore single-use -- Capture the original fixture text before the tested transformation changes or compares it.
	const orig = `---\nimport { pageForSlug } from '../lib/catalog.js';\nimport { pageForSlug } from '../lib/catalog.js';\nconst page = pageForSlug('');\n---\n<p>{page.title}</p>\n`;
	const file = fixtureFile(root, 'src/page.astro', orig);
	assert.deepEqual(duplicateImportFindings([file]), [{ file, line: 3, module: '../lib/catalog.js' }]);
	assert.equal(fixDuplicateImports([file]), 1);
	assert.equal(fixtureText(root, 'src/page.astro'), `---\nimport { pageForSlug } from '../lib/catalog.js';\nconst page = pageForSlug('');\n---\n<p>{page.title}</p>\n`);
	assert.deepEqual(duplicateImportFindings([file]), []);
	assert.deepEqual(duplicateImportFindings([fixtureFile(root, 'src/malformed.astro', `---\nimport { pageForSlug } from '../lib/catalog.js';\n<p>frontmatter has no closing delimiter</p>\n`)]), []);
});
