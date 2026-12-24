/**
 * packages/hygiene/tests/capabilities/patterns/non-native-architecture.test.mjs
 * Verifies native-tag exemptions and the flat stylesheet-directory contract.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createHygieneCfg, nonNativeArchitectureFindings } from '../../../dist/index.js';
import { fixtureFile, fixtureRoot } from '../../../support/fixtures.mjs';

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

test('non-native architecture reports unapproved tags, HTML pages, and scattered stylesheets', () => {
	const root = fixtureRoot('hygiene-non-native-architecture-');
	fixtureFile(root, 'src/styles/global.css', ':root { color: black; }\n');
	fixtureFile(root, 'src/styles/home/hero.css', '.hero { display: grid; }\n');
	fixtureFile(root, 'src/pages/profile.module.css', '.profile { display: grid; }\n');
	fixtureFile(root, 'src/pages/bad.astro', '<style>p { color: red; }</style>\n<script>start()</script>\n<dialog />\n');
	fixtureFile(root, 'public/legacy.html', '<main>Legacy page</main>\n');
	fixtureFile(root, 'public/exception.html', '<!-- hygiene-ignore non-native-architecture -- legacy vendor-required document -->\n<main>Vendor document</main>\n');
	fixtureFile(
		root,
		'src/pages/structured-data.tsx',
		'<>{/* hygiene-ignore non-native-architecture -- Search engines require JSON-LD script elements. */}\n<script type="application/ld+json" />\n</>',
	);

	const findings = nonNativeArchitectureFindings(createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.astro', '.tsx'], nonNativeArchitecture: {} }));
	assert.deepEqual(
		findings.filter(finding => finding.message.startsWith('<')).map(finding => [finding.file, finding.line, finding.message.slice(0, finding.message.indexOf(' '))]),
		[
			['src/pages/bad.astro', 1, '<style>'],
			['src/pages/bad.astro', 2, '<script>'],
			['src/pages/bad.astro', 3, '<dialog>'],
		],
	);
	assert.deepEqual(
		findings.filter(finding => finding.message.includes('Stylesheets')).map(finding => finding.file),
		['src/pages/profile.module.css', 'src/styles/home/hero.css'],
	);
	assert.deepEqual(
		findings.filter(finding => finding.message.includes('HTML page')).map(finding => finding.file),
		['public/legacy.html'],
	);
});

test('non-native architecture does not run unless the repository opts into its settings', () => {
	const root = fixtureRoot('hygiene-non-native-architecture-disabled-');
	fixtureFile(root, 'src/legacy.css', '.legacy { color: red; }\n');
	assert.deepEqual(nonNativeArchitectureFindings(createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.ts'] })), []);
});

test('the package executable dispatches the focused architecture check from consumer config', () => {
	const root = fixtureRoot('hygiene-non-native-architecture-cli-');
	fixtureFile(
		root,
		'hygiene.json',
		JSON.stringify({ sourceRoots: ['src'], extensions: ['.astro'], nonNativeArchitecture: { stylesDirectory: 'src/styles' } }),
	);
	fixtureFile(root, 'src/pages/home.astro', '<style>p { color: red; }</style>\n');
	fixtureFile(root, 'src/pages/home.module.css', '.home { display: grid; }\n');
	const runner = fileURLToPath(new URL('../../../dist/lib/runner.js', import.meta.url));
	const result = spawnSync(process.execPath, [runner, 'non-native-architecture', '--all'], { cwd: root, encoding: 'utf8' });

	assert.equal(result.status, 1);
	const output = `${result.stdout}\n${result.stderr}`;
	assert.match(output, /Checking component-first source and flat styles directory/u);
	assert.match(output, /<style> is prohibited/u);
	assert.match(output, /Stylesheets must live directly in src\/styles\//u);
});
