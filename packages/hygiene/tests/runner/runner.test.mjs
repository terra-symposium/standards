/**
 * packages/hygiene/tests/runner/runner.test.mjs
 * Verifies configuration normalization, check/autofix toggles, shared analysis construction,
 * CLI dispatch, subprocess status handling, formatter batching, and the explicit command boundaries.
 * Tool invocations use tiny executable fixtures that record their arguments.
 * This makes command wiring testable without installing or running a real formatter, linter, compiler, or repository build.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
// prettier-ignore
import { createHygieneAnalysis, createHygieneCfg, loadHygieneCfg, hygieneAutofixEnabled, hygieneCheckEnabled, hygieneCmdEnabled, hygieneRecommendationEnabled, runHygieneFmt, runHygiene, runHygieneCli, runHygieneFromCfg, runTypecheck } from '../../dist/index.js';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, symlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fixtureFile, fixtureRoot, fixtureText, resetExitCode } from '../../support/fixtures.mjs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

// DATA
import { QUALITY_CHECK_NAMES } from '@terra-symposium/hygiene/core';

/*//////////////////////////////////////////////////
REGEX
//////////////////////////////////////////////////*/

const COULD_NOT_FIND_CFG_FILE_REGEX = /Could not find config file/;

const FINDINGS_SUMMARY_REGEX = /FINDINGS SUMMARY/;
const ERR_KNIP_EXPORTS_SRC_MAIN_TS_1_CLIENT_REGEX = /\[ERROR\] knip\/exports: src\/main\.ts:1 Client/;
const ESLINT_AVAILABLE = existsSync(fileURLToPath(new URL('../../../../config/node_modules/.bin/eslint', import.meta.url)));

const UNKNOWN_HYGIENE_CLI_ARG_REGEX = /Unknown hygiene CLI argument/;
/**
 * Matches the import declaration used by the naming repair fixture.
 *
 * @return A fresh global regular expression for finding that declaration.
 */
const IMPORT_TYPE_RECORDDATA_FROM_TYPES_G_REGEX = () => /import type \{ RecordData \} from '\.\/types';/g;
const REPORTER_PLAYWRIGHT_REPORTER_JS_U_REGEX = /^--reporter=.*playwright-reporter\.js$/u;
const NODE_TESTS_PLAYWRIGHT_TESTS_REGEX = /Node tests|Playwright tests/;
const CFG_10_REGEX = /CONFIG|\/{10,}/;
const FN_UNUSED_REGEX = /function unused/;
const AUTOFIX_NOT_SAFE_OR_NOT_SUPPORTED_REGEX = /Autofix: not safe or not supported/;
const EXPORT_CONST_EXTRA_REGEX = /export const extra/;
const EXPORT_FN_CREATECLIENT_REGEX = /export function createClient/;
const EXPORT_CONST_GET_REGEX = /export const GET/;

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

/**
 * Creates an executable fixture command that appends each invocation's
 * argument vector as one JSON line to a marker file.
 *
 * @param root Fixture root that owns the marker.
 * @param markerRelativePath Marker path relative to the fixture root.
 * @param cmdRelativePath Command path relative to the fixture root.
 *
 * @return Absolute path to the executable command.
 */
function recordingCmd(root, markerRelativePath = 'command-args.jsonl', cmdRelativePath = 'bin/record-command.mjs') {
	return fixtureFile(
		root,
		cmdRelativePath,
		`#!/usr/bin/env node
import { appendFileSync } from 'node:fs';
appendFileSync(${JSON.stringify(join(root, markerRelativePath))}, JSON.stringify(process.argv.slice(2)) + '\\n');
`,
		0o755,
	);
}

/**
 * Reads recorded command invocations from a fixture marker.
 *
 * @param root Fixture root containing the marker.
 * @param markerRelativePath Marker path relative to the fixture root.
 *
 * @return Invocation argument arrays in execution order.
 */
function recordedCmds(root, markerRelativePath = 'command-args.jsonl') {
	return fixtureText(root, markerRelativePath)
		.trim()
		.split('\n')
		.filter(Boolean)
		.map(l => JSON.parse(l));
}

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

test('createQualityCfg applies defaults and resolves configured paths exactly once', () => {
	const root = fixtureRoot('hygiene-runner-config-');
	const cfg = createQualityCfg({
		root,
		sourceRoots: ['src'],
		includeRoots: ['generated'],
		extensions: ['.ts'],
		protectedIdentifiers: ['domainName'],
		lintRoots: ['src'],
		typecheckRoots: ['types'],
	});
	assert.equal(cfg.root, root);
	assert.deepEqual(cfg.sourceRoots, [join(root, 'src')]);
	assert.deepEqual(cfg.includeRoots, [join(root, 'generated')]);
	assert.deepEqual(cfg.lintRoots, [join(root, 'src')]);
	assert.deepEqual(cfg.typecheckRoots, [join(root, 'types')]);
	assert.equal(cfg.renameExports, false);
	assert.deepEqual(cfg.aliases, {});
	assert.deepEqual(cfg.protectedIdentifiers, ['domainName']);
	assert.deepEqual(cfg.skippedFiles, []);
	assert.deepEqual(cfg.skippedDirectories, []);
});

test('CLI help exits before default quality dispatch or any configured autofix can run', () => {
	const root = fixtureRoot('hygiene-cli-help-');
	const src = 'const value = true;\nvoid value;\n';
	fixtureFile(root, 'src/main.ts', src);
	const cfg = createQualityCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	resetExitCode();
	runQualityCli(cfg, ['--help']);
	assert.equal(fixtureText(root, 'src/main.ts'), src);
	runQualityCli(cfg, ['quality', '--help']);
	assert.equal(fixtureText(root, 'src/main.ts'), src);
	assert.equal(process.exitCode, 0);
	resetExitCode();
});

test('CLI version and invalid arguments never dispatch quality work', () => {
	const root = fixtureRoot('hygiene-cli-boundary-');
	const src = 'const value = true;\nvoid value;\n';
	fixtureFile(root, 'src/main.ts', src);
	const cfg = createQualityCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	runQualityCli(cfg, ['--version']);
	assert.equal(fixtureText(root, 'src/main.ts'), src);
	assert.throws(() => runQualityCli(cfg, ['unknown-command']), UNKNOWN_QUALITY_CLI_ARG_REGEX);
	assert.throws(() => runQualityCli(cfg, ['quality', '--unknown']), UNKNOWN_QUALITY_CLI_ARG_REGEX);
	assert.equal(fixtureText(root, 'src/main.ts'), src);
	const result = spawnSync(process.execPath, [fileURLToPath(new URL('../../dist/lib/runner.js', import.meta.url)), '--version'], { cwd: root, encoding: 'utf8' });
	assert.equal(result.status, 0);
	const { version: ver } = JSON.parse(readFileSync(fileURLToPath(new URL('../../package.json', import.meta.url)), 'utf8'));
	assert.equal(result.stdout.trim(), ver);
	assert.equal(result.stderr, '');
});

test('CLI writes a versioned report with check statuses and finding counts', () => {
	const root = fixtureRoot('hygiene-json-report-');
	fixtureFile(root, 'src/main.ts', 'export const value = 1;\n');
	resetExitCode();
	runQualityCli(createQualityCfg({ root, sourceRoots: ['src'], extensions: ['.ts'] }), ['imports', '--all', '--warn', '--report-json', 'hygiene.json']);
	const report = JSON.parse(fixtureText(root, 'hygiene.json'));
	assert.equal(report.schemaVersion, 1);
	assert.equal(report.command, 'imports');
	assert.equal(report.scope, 'all');
	assert.ok(Array.isArray(report.checks));
	assert.ok(report.checks.some(c => c.name === 'imports' && c.status === 'passed' && c.findings === 0));
	resetExitCode();
});

test('warn and safe-fix quality passes leave missing documentation for an author to write', () => {
	const root = fixtureRoot('hygiene-documentation-is-author-owned-');
	const src = fixtureFile(root, 'src/main.ts', 'export function getCourseTitle(title: string) { return title.trim(); }\n');
	const orig = readFileSync(src, 'utf8');
	const cfg = createQualityCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
		documentation: {
			required: { types: false, functions: true, exportedFunctions: true },
		},
		enabledChecks: {
			accessibility: false,
			alias: false,
			command: false,
			'dead-code': false,
			diff: false,
			'display-name': false,
			document: true,
			'documented-cmds': false,
			'error-boundaries': false,
			forward: false,
			format: false,
			github: false,
			import: false,
			knip: false,
			lint: false,
			name: false,
			'performance-patterns': false,
			recommend: false,
			'repeated-classes': false,
			'regex-dedup': false,
			security: false,
			'tailwind-canonical': false,
			type: false,
			'ui-patterns': false,
			'ui-recommendations': false,
		},
	});
	for (const args of [
		['quality', '--all', '--warn', '--skip-commands', '--skip-recommendations'],
		['quality', '--all', '--safe-fix', '--skip-commands', '--skip-recommendations'],
	]) {
		resetExitCode();
		runQualityCli(cfg, args);
		assert.equal(readFileSync(src, 'utf8'), orig);
	}
	resetExitCode();
});

test('safe-fix formats existing TSDoc while leaving missing documentation for an author', () => {
	const root = fixtureRoot('hygiene-documentation-format-safe-fix-');
	const src = fixtureFile(root, 'src/main.ts', '/** Existing description. */\nexport function documented() { return true; }\nexport function missing() { return false; }\n');
	const cfg = createQualityCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
		documentation: {
			required: {
				types: false,
				functions: true,
				exportedFunctions: true,
				multilineTsdoc: true,
			},
		},
		enabledChecks: {
			accessibility: false,
			alias: false,
			command: false,
			'dead-code': false,
			diff: false,
			'display-name': false,
			document: true,
			'documented-cmds': false,
			'error-boundaries': false,
			forward: false,
			format: false,
			github: false,
			import: false,
			knip: false,
			lint: false,
			name: false,
			'performance-patterns': false,
			recommend: false,
			'repeated-classes': false,
			'regex-dedup': false,
			security: false,
			'tailwind-canonical': false,
			type: false,
			'ui-patterns': false,
			'ui-recommendations': false,
		},
	});
	resetExitCode();
	runQualityCli(cfg, ['quality', '--all', '--warn', '--skip-commands', '--skip-recommendations']);
	assert.equal(readFileSync(src, 'utf8').startsWith('/** Existing description. */'), true, 'warn mode is read-only');
	resetExitCode();
	runQualityCli(cfg, ['quality', '--all', '--safe-fix', '--skip-commands', '--skip-recommendations']);
	assert.equal(readFileSync(src, 'utf8'), '/**\n * Existing description.\n */\nexport function documented() { return true; }\nexport function missing() { return false; }\n');
	resetExitCode();
});

test('safe-fix formats only the reported TSDoc opening and preserves inline casts', () => {
	const root = fixtureRoot('hygiene-documentation-format-runner-');
	fixtureFile(root, 'src/main.ts', '/** Existing description. */\nexport function documented() { return true; }\nconst cast = /** @type {number} */ (1);\n');
	spawnSync('git', ['init', '-q'], { cwd: root });
	spawnSync('git', ['add', '.'], { cwd: root });
	spawnSync('git', ['-c', 'user.name=hygiene-test', '-c', 'user.email=hygiene@example.test', 'commit', '-qm', 'fixture'], { cwd: root });
	resetExitCode();
	runQualityCli(
		createQualityCfg({
			root,
			sourceRoots: ['src'],
			extensions: ['.ts'],
			documentation: { required: { functions: false, multilineTsdoc: true } },
			autofix: { document: true },
			enabledChecks: {
				document: true,
				format: false,
				import: false,
				name: false,
				forward: false,
				accessibility: false,
				'display-name': false,
				'performance-patterns': false,
				'documented-cmds': false,
				lint: false,
				knip: false,
				'dead-code': false,
				type: false,
				recommend: false,
				command: false,
				diff: false,
				alias: false,
				security: false,
				'repeated-classes': false,
				'tailwind-canonical': false,
				'regex-dedup': false,
				'ui-patterns': false,
				'ui-recommendations': false,
				github: false,
			},
		}),
		['quality', '--all', '--safe-fix', '--skip-commands', '--skip-recommendations'],
	);
	assert.equal(readFileSync(join(root, 'src/main.ts'), 'utf8'), '/**\n * Existing description.\n */\nexport function documented() { return true; }\nconst cast = /** @type {number} */ (1);\n');
	assert.equal(process.exitCode, 0);
	resetExitCode();
});

test('default documentation command reports missing comments in staged-only files', () => {
	const root = fixtureRoot('hygiene-staged-documentation-');
	fixtureFile(root, 'src/main.ts', 'export const ready = true;\n');
	spawnSync('git', ['init', '-q'], { cwd: root });
	spawnSync('git', ['add', '.'], { cwd: root });
	spawnSync('git', ['-c', 'user.name=hygiene-test', '-c', 'user.email=hygiene@example.test', 'commit', '-qm', 'fixture'], { cwd: root });
	fixtureFile(root, 'src/main.ts', "import { value } from './value';\nexport function readValue() { return value; }\n");
	fixtureFile(root, 'src/value.ts', 'export const value = true;\n');
	spawnSync('git', ['add', 'src/main.ts', 'src/value.ts'], { cwd: root });
	resetExitCode();
	runQualityCli(
		createQualityCfg({
			root,
			sourceRoots: ['src'],
			extensions: ['.ts'],
			documentation: { required: { functions: true, importSection: true } },
			enabledChecks: { format: false },
		}),
		['document', '--warn'],
	);
	assert.equal(process.exitCode, 1, 'staged-only missing documentation fails the normal command');
	resetExitCode();
});

test('repeated naming repair never appends a second import for an already-bound local name', () => {
	const root = fixtureRoot('hygiene-naming-import-idempotence-');
	const src = fixtureFile(
		root,
		'src/main.ts',
		`import type { RecordData } from './types';
const organization = true;
export const record: RecordData = { id: organization ? 'one' : 'two' };
`,
	);
	fixtureFile(root, 'src/types.ts', 'export type RecordData = { id: string };\n');
	const cfg = createQualityCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
		enabledChecks: {
			import: false,
			document: false,
			format: false,
			lint: false,
			knip: false,
			type: false,
			command: false,
			recommend: false,
			diff: false,
		},
	});
	runQualityCli(cfg, ['naming', '--all', '--fix']);
	const first = readFileSync(src, 'utf8');
	runQualityCli(cfg, ['naming', '--all', '--fix']);
	assert.equal(readFileSync(src, 'utf8'), first);
	assert.equal((first.match(IMPORT_TYPE_RECORDDATA_FROM_TYPES_G_REGEX()) ?? []).length, 1);
	assert.match(first, /const org = true/);
});

test('naming repair never imports symbols from dependency declaration trees into Canvas sources', () => {
	const root = fixtureRoot('hygiene-dependency-import-repair-');
	const orig = `import type { DependencyMarker } from '../config/node_modules/.pnpm/vite@6.4.1/node_modules/vite/types/index';
const marker: DependencyMarker = {};
export const canvas: CanvasDocument = {};
void marker;
`;
	fixtureFile(root, 'src/Canvas.tsx', orig);
	fixtureFile(root, 'config/node_modules/.pnpm/vite@6.4.1/node_modules/vite/types/index.d.ts', 'export interface DependencyMarker {}\nexport interface CanvasDocument {}\n');
	resetExitCode();
	runQualityCli(
		createQualityCfg({
			root,
			sourceRoots: ['src'],
			extensions: ['.tsx'],
			enabledChecks: {
				import: false,
				document: false,
				format: false,
				lint: false,
				knip: false,
				type: false,
				command: false,
				recommend: false,
				diff: false,
			},
		}),
		['naming', '--all', '--fix'],
	);
	assert.equal(fixtureText(root, 'src/Canvas.tsx'), orig);
	resetExitCode();
});

test('safe fixes leave captured Canvas exports byte-identical when their leading imports resolve through prose', () => {
	const root = fixtureRoot('hygiene-captured-canvas-source-');
	// hygiene-ignore single-use -- Keep the captured Canvas fixture path for the assertion that it remains untouched.
	const canvas = fixtureFile(
		root,
		'content/Canvas.tsx',
		`\nimport { List } from '../config/node_modules/.pnpm/postcss@8/node_modules/postcss/lib/list.d';
import { It, at, it, st } from '../config/node_modules/.pnpm/rolldown@1/node_modules/rolldown/dist/shared/config.d';
import { send } from '../config/node_modules/.pnpm/vite@8/node_modules/vite/dist/node/index.d';
Skip to content
Dashboard
Course materials
`,
	);
	const origCanvas = fixtureText(root, 'content/Canvas.tsx');
	const bundleText = `!function(e){${'var module={};module.exports=function(value){return value+1};'.repeat(220)}};\n//# sourceMappingURL=bundle.js.map\n`;
	fixtureFile(root, 'content/viewer/bundle.js', bundleText);
	// hygiene-ignore single-use -- Keep the authored source fixture path for the later import-repair assertion.
	const src = fixtureFile(
		root,
		'src/main.ts',
		`import type { DependencyMarker } from '../config/node_modules/.pnpm/vite@8/node_modules/vite/types/index';
const marker: DependencyMarker = {};
const canvas: CanvasDocument = {};
const organization = true;
void organization;
export { marker, canvas };
`,
	);
	fixtureFile(root, 'config/node_modules/.pnpm/vite@8/node_modules/vite/types/index.d.ts', 'export interface DependencyMarker {}\nexport interface CanvasDocument {}\n');
	const cfg = createQualityCfg({
		root,
		sourceRoots: ['.'],
		extensions: ['.ts', '.tsx'],
		enabledChecks: {
			name: true,
			document: false,
			format: false,
			import: false,
			lint: false,
			knip: false,
			type: false,
			command: false,
			recommend: false,
			forward: false,
			alias: false,
			'display-name': false,
			accessibility: false,
			'dead-code': false,
			security: false,
			'repeated-classes': false,
			'tailwind-canonical': false,
			'regex-dedup': false,
			'ui-patterns': false,
			'ui-recommendations': false,
			diff: false,
		},
	});
	const origSrc = fixtureText(root, 'src/main.ts');
	resetExitCode();
	runQualityCli(cfg, ['quality', '--all', '--skip-commands']);
	assert.equal(fixtureText(root, 'content/Canvas.tsx'), origCanvas);
	assert.equal(fixtureText(root, 'content/viewer/bundle.js'), bundleText);
	assert.equal(fixtureText(root, 'src/main.ts'), origSrc);
	resetExitCode();
	runQualityCli(cfg, ['quality', '--all', '--warn', '--fix', '--skip-commands']);
	assert.equal(fixtureText(root, 'content/Canvas.tsx'), origCanvas);
	assert.equal(fixtureText(root, 'content/viewer/bundle.js'), bundleText);
	assert.equal(fixtureText(root, 'src/main.ts'), origSrc);
	resetExitCode();
	runQualityCli(cfg, ['quality', '--all', '--safe-fix', '--skip-commands']);
	assert.equal(fixtureText(root, 'content/Canvas.tsx'), origCanvas);
	assert.equal(fixtureText(root, 'content/viewer/bundle.js'), bundleText);
	assert.match(fixtureText(root, 'src/main.ts'), /const org = true/u);
	assert.doesNotMatch(fixtureText(root, 'src/main.ts'), /import\s+\{\s*CanvasDocument\s*\}/u);
	assert.equal(readFileSync(src, 'utf8'), fixtureText(root, 'src/main.ts'));
	assert.ok(canvas.endsWith('/content/Canvas.tsx'));
	// hygiene-ignore single-use -- Capture the repaired source bytes before running a second pass for idempotence.
	const fixedSrc = fixtureText(root, 'src/main.ts');
	resetExitCode();
	runQualityCli(cfg, ['quality', '--all', '--fix', '--skip-commands']);
	assert.equal(fixtureText(root, 'content/Canvas.tsx'), origCanvas);
	assert.equal(fixtureText(root, 'content/viewer/bundle.js'), bundleText);
	assert.equal(fixtureText(root, 'src/main.ts'), fixedSrc);
	resetExitCode();
});

test('naming autofix never text-rewrites Astro properties or string literals', () => {
	const root = fixtureRoot('hygiene-naming-astro-safe-');
	const src = fixtureFile(root, 'src/index.astro', `---\nconst error = Astro.locals.user;\nconst message = 'Salesphere user';\n---\n<p>{message}</p>\n`);
	// hygiene-ignore single-use -- Keep original fixture text separate from the transformed source this test checks.
	const orig = readFileSync(src, 'utf8');
	runQualityCli(
		createQualityCfg({
			root,
			sourceRoots: ['src'],
			extensions: ['.astro'],
			enabledChecks: {
				import: false,
				document: false,
				format: false,
				lint: false,
				knip: false,
				'dead-code': false,
				type: false,
				command: false,
				recommend: false,
				diff: false,
				alias: false,
				forward: false,
				security: false,
				'repeated-classes': false,
				'regex-dedup': false,
				'ui-patterns': false,
			},
		}),
		['naming', '--all', '--fix'],
	);
	assert.equal(readFileSync(src, 'utf8'), orig);
});

test('the executable handles help without a config and rejects unknown commands before config loading', () => {
	const root = fixtureRoot('hygiene-cli-early-dispatch-');
	fixtureFile(root, 'quality.json', '{ invalid config');
	const runner = fileURLToPath(new URL('../../dist/lib/runner.js', import.meta.url));
	const help = spawnSync(process.execPath, [runner, '--help'], {
		cwd: root,
		encoding: 'utf8',
	});
	assert.equal(help.status, 0);
	assert.match(help.stdout, /Usage: hygiene/);
	assert.equal(help.stderr, '');
	const ver = spawnSync(process.execPath, [runner, '--version'], {
		cwd: root,
		encoding: 'utf8',
	});
	assert.equal(ver.status, 0);
	assert.match(ver.stdout.trim(), /^\d+\.\d+\.\d+$/);
	assert.equal(ver.stderr, '');
	const unknown = spawnSync(process.execPath, [runner, 'unknown-command'], {
		cwd: root,
		encoding: 'utf8',
	});
	assert.notEqual(unknown.status, 0);
	assert.match(unknown.stderr, /Unknown quality CLI arguments: unknown-command/);
	assert.doesNotMatch(unknown.stderr, /invalid config|Unexpected token/);
});

test('the executable shows only configured check names and completion indicators', () => {
	const root = fixtureRoot('hygiene-cli-visible-checks-');
	fixtureFile(
		root,
		'quality.json',
		JSON.stringify({
			sourceRoots: ['src'],
			extensions: ['.ts'],
			regexDedup: { minimumCount: 2 },
			enabledChecks: {
				format: false,
				import: false,
				name: false,
				alias: false,
				forward: false,
				document: false,
				lint: false,
				knip: false,
				'dead-code': false,
				type: false,
				command: false,
				recommend: false,
				diff: false,
				security: false,
				accessibility: false,
				'display-name': false,
				'performance-patterns': false,
				'documented-cmds': false,
				'repeated-classes': false,
				'regex-dedup': true,
				'ui-patterns': false,
			},
		}),
	);
	fixtureFile(root, 'src/main.ts', 'export const pattern = /alpha/;\n');
	const result = spawnSync(process.execPath, [fileURLToPath(new URL('../../dist/lib/runner.js', import.meta.url)), 'quality:all', '--all', '--warn', '--skip-commands', '--skip-recommendations'], {
		cwd: root,
		encoding: 'utf8',
	});
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stderr, /STATIC QUALITY/);
	assert.match(result.stderr, /⠋ Regex Dedup[\s\S]*✓ Regex Dedup/);
	assert.doesNotMatch(result.stderr, /Accessibility|Display Name/);
	assert.match(result.stderr, /✓ Quality complete/);
	assert.doesNotMatch(result.stderr, /Checking regex dedup|Preparing shared source analysis|No configured test suites/);
});

test('full quality continues after failed scripts and prints their details under each check', () => {
	const root = fixtureRoot('hygiene-cli-continue-failures-');
	// hygiene-ignore single-use -- Keep the output marker path named so the test can verify where the subprocess wrote.
	const marker = join(root, 'ran.txt');
	/**
	 * Builds a configured command that writes a marker and exits with the requested status.
	 *
	 * @param message Text written to the shared marker and standard error.
	 * @param exitCode Exit status returned by the command.
	 *
	 * @return Command configuration accepted by the quality runner.
	 */
	const cmd = (msg, exitCode = 1) => ({
		command: process.execPath,
		args: ['-e', `require('node:fs').appendFileSync(${JSON.stringify(marker)}, ${JSON.stringify(`${msg}\n`)}); process.stderr.write(${JSON.stringify(`${msg}\n`)}); process.exitCode = ${exitCode};`],
	});
	fixtureFile(root, 'src/main.ts', 'export const value = 1;\n');
	fixtureFile(
		root,
		'quality.json',
		JSON.stringify({
			sourceRoots: ['src'],
			extensions: ['.ts'],
			qualityCommands: [
				{ name: 'static-first', ...cmd('ERROR_FIRST') },
				{ name: 'static-second', ...cmd('ERROR_SECOND', 2) },
				{ name: 'production-build', ...cmd('BUILD_RAN', 0) },
			],
			enabledChecks: {
				format: false,
				import: false,
				name: false,
				alias: false,
				forward: false,
				document: false,
				lint: false,
				knip: false,
				'dead-code': false,
				type: false,
				command: true,
				recommend: false,
				diff: false,
				security: false,
				accessibility: false,
				'display-name': false,
				'performance-patterns': false,
				'documented-cmds': false,
				'repeated-classes': false,
				'regex-dedup': false,
				'ui-patterns': false,
			},
		}),
	);
	const result = spawnSync(process.execPath, [fileURLToPath(new URL('../../dist/lib/runner.js', import.meta.url)), 'quality:all', '--all', '--skip-recommendations'], { cwd: root, encoding: 'utf8' });
	assert.equal(result.status, 1, result.stderr);
	assert.deepEqual(fixtureText(root, 'ran.txt').trim().split('\n'), ['ERROR_FIRST', 'ERROR_SECOND', 'BUILD_RAN']);
	assert.match(result.stderr, /⠋ Static First[\s\S]*✗ Static First/);
	assert.match(result.stderr, /⠋ Static Second[\s\S]*✗ Static Second/);
	assert.match(result.stderr, /⠋ Production Build[\s\S]*✓ Production Build/);
	assert.match(result.stderr, /✗ Static First\n {4}- .*failed \(exit 1\)\n {4}- ERROR_FIRST/);
	assert.match(result.stderr, /✗ Static Second\n {4}- .*failed \(exit 2\)\n {4}- ERROR_SECOND/);
	assert.doesNotMatch(result.stderr, FINDINGS_SUMMARY_REGEX);
	assert.ok(result.stderr.indexOf('✓ Production Build') > result.stderr.indexOf('ERROR_SECOND'));
});

test('the executable rejects linting without an ESLint flat config before running quality', () => {
	const root = fixtureRoot('hygiene-eslint-config-required-');
	fixtureFile(root, 'quality.json', JSON.stringify({ sourceRoots: ['src'], extensions: ['.ts'] }));
	fixtureFile(root, 'src/main.ts', 'const value = true;\n');
	const result = spawnSync(process.execPath, [fileURLToPath(new URL('../../dist/lib/runner.js', import.meta.url)), 'quality', '--all'], { cwd: root, encoding: 'utf8' });
	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /ESLint flat config is required for quality/);
	assert.doesNotMatch(result.stderr, /couldn't find an eslint\.config/);
});

test('the executable loads ESLint flat config from config/', { skip: !ESLINT_AVAILABLE }, () => {
	const root = fixtureRoot('hygiene-eslint-config-directory-');
	fixtureFile(root, 'package.json', '{}\n');
	symlinkSync(resolve(fileURLToPath(new URL('../../../../', import.meta.url)), 'config/node_modules'), join(root, 'node_modules'), 'dir');
	fixtureFile(root, 'quality.json', JSON.stringify({ sourceRoots: ['src'], extensions: ['.ts'] }));
	fixtureFile(root, 'config/eslint.config.mjs', 'export default [];\n');
	fixtureFile(root, 'src/main.ts', 'const value = true;\n');
	const result = spawnSync(process.execPath, [fileURLToPath(new URL('../../dist/lib/runner.js', import.meta.url)), 'lint', '--all'], { cwd: root, encoding: 'utf8' });
	assert.equal(result.status, 0, result.stderr);
	assert.doesNotMatch(result.stderr, COULD_NOT_FIND_CFG_FILE_REGEX);
});

test('lint resolves CommonJS from the nearest package boundary while retaining import checks', { skip: !ESLINT_AVAILABLE }, () => {
	const root = fixtureRoot('hygiene-eslint-commonjs-boundary-');
	fixtureFile(root, 'package.json', '{"type":"module"}\n');
	symlinkSync(resolve(fileURLToPath(new URL('../../../../', import.meta.url)), 'config/node_modules'), join(root, 'node_modules'), 'dir');
	fixtureFile(
		root,
		'quality.json',
		JSON.stringify({
			sourceRoots: ['src', 'packages'],
			extensions: ['.js'],
			tools: { eslint: 'config/node_modules/.bin/eslint' },
		}),
	);
	fixtureFile(
		root,
		'config/eslint.config.mjs',
		`import globals from 'globals';
import ts from 'typescript-eslint';
export default ts.config(
  { languageOptions: { globals: globals.node, parserOptions: { sourceType: 'module' } } },
  ...ts.configs.recommended,
  { files: ['**/*.js'], languageOptions: { sourceType: 'module' } },
);
`,
	);
	fixtureFile(root, 'src/main.js', "const fs = require('node:fs');\nvoid fs;\n");
	fixtureFile(root, 'packages/cjs/package.json', JSON.stringify({ name: 'commonjs-fixture' }));
	fixtureFile(root, 'packages/cjs/index.js', "const fs = require('node:fs');\nvoid fs;\nreturn;\n");
	const runner = fileURLToPath(new URL('../../dist/lib/runner.js', import.meta.url));
	const result = spawnSync(process.execPath, [runner, 'lint', '--all'], {
		cwd: root,
		encoding: 'utf8',
	});
	const output = `${result.stdout}\n${result.stderr}`;
	assert.equal(result.status, 1, output);
	assert.match(output, /src\/main\.js/u);
	assert.doesNotMatch(output, /packages\/cjs\/index\.js/u);
	assert.equal((output.match(/@typescript-eslint\/no-require-imports/gu) ?? []).length, 1, output);

	fixtureFile(root, 'packages/cjs/dynamic.js', "const request = 'node:fs';\nconst fs = require(request);\nvoid fs;\n");
	const dynamicResult = spawnSync(process.execPath, [runner, 'lint', '--all'], { cwd: root, encoding: 'utf8' });
	const dynamicOutput = `${dynamicResult.stdout}\n${dynamicResult.stderr}`;
	assert.equal(dynamicResult.status, 1, dynamicOutput);
	assert.match(dynamicOutput, /src\/main\.js/u);
	assert.match(dynamicOutput, /packages\/cjs\/dynamic\.js/u);
	assert.doesNotMatch(dynamicOutput, /packages\/cjs\/index\.js/u);
	assert.equal((dynamicOutput.match(/@typescript-eslint\/no-require-imports/gu) ?? []).length, 2, dynamicOutput);
});

test('nested consumer ESLint runs do not require CommonJS access to Quality Core', { skip: !ESLINT_AVAILABLE }, () => {
	const root = fixtureRoot('hygiene-pnpm-eslint-api-');
	fixtureFile(root, 'package.json', '{"type":"module"}\n');
	mkdirSync(join(root, 'node_modules'), { recursive: true });
	symlinkSync(resolve(fileURLToPath(new URL('../../../../', import.meta.url)), 'config/node_modules/eslint'), join(root, 'node_modules/eslint'), 'dir');
	fixtureFile(
		root,
		'node_modules/@terra-symposium/hygiene/package.json',
		JSON.stringify({
			name: '@terra-symposium/hygiene',
			exports: { './core': { import: './dist/core.js' } },
		}),
	);
	fixtureFile(root, 'node_modules/@terra-symposium/hygiene/dist/core.js', 'export const qualityProgress = () => {};\n');
	fixtureFile(root, 'quality.json', JSON.stringify({ sourceRoots: ['src'], extensions: ['.ts'] }));
	fixtureFile(root, 'config/eslint.config.mjs', 'export default [];\n');
	fixtureFile(root, 'src/main.ts', 'export const value = true;\n');
	// hygiene-ignore single-use -- Keep the nested consumer require function tied to its package manifest.
	const consumerRequire = createRequire(join(root, 'package.json'));
	assert.throws(() => consumerRequire.resolve('@terra-symposium/hygiene/core'), { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' });
	const result = spawnSync(process.execPath, [fileURLToPath(new URL('../../dist/lib/runner.js', import.meta.url)), 'lint', '--all'], { cwd: root, encoding: 'utf8' });
	assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
	assert.equal(existsSync(join(root, 'node_modules/@terra-symposium/hygiene/dist/core.js')), true);
});

test('the executable loads ESLint flat config from configured configRoot', { skip: !ESLINT_AVAILABLE }, () => {
	const root = fixtureRoot('hygiene-eslint-config-root-');
	fixtureFile(root, 'package.json', '{}\n');
	symlinkSync(resolve(fileURLToPath(new URL('../../../../', import.meta.url)), 'config/node_modules'), join(root, 'node_modules'), 'dir');
	fixtureFile(
		root,
		'quality.json',
		JSON.stringify({
			configRoot: 'tooling',
			sourceRoots: ['src'],
			extensions: ['.ts'],
		}),
	);
	fixtureFile(root, 'tooling/eslint.config.mjs', 'export default [];\n');
	fixtureFile(root, 'src/main.ts', 'const value = true;\n');
	const result = spawnSync(process.execPath, [fileURLToPath(new URL('../../dist/lib/runner.js', import.meta.url)), 'lint', '--all'], { cwd: root, encoding: 'utf8' });
	assert.equal(result.status, 0, result.stderr);
	assert.doesNotMatch(result.stderr, COULD_NOT_FIND_CFG_FILE_REGEX);
});

test('the executable prefers centralized ESLint config over the root compatibility fallback', { skip: !ESLINT_AVAILABLE }, () => {
	const root = fixtureRoot('hygiene-eslint-config-precedence-');
	fixtureFile(root, 'package.json', '{"type":"module"}\n');
	symlinkSync(resolve(fileURLToPath(new URL('../../../../', import.meta.url)), 'config/node_modules'), join(root, 'node_modules'), 'dir');
	fixtureFile(root, 'quality.json', JSON.stringify({ sourceRoots: ['src'], extensions: ['.js'] }));
	fixtureFile(root, 'eslint.config.cjs', "module.exports = [{ files: ['**/*.js'], rules: { 'no-console': 'error' } }];\n");
	fixtureFile(root, 'config/eslint.config.js', "export default [{ files: ['**/*.js'], rules: { 'no-console': 'off' } }];\n");
	fixtureFile(root, 'src/main.js', 'console.log(true);\n');
	const result = spawnSync(process.execPath, [fileURLToPath(new URL('../../dist/lib/runner.js', import.meta.url)), 'lint', '--all'], { cwd: root, encoding: 'utf8' });
	assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
	assert.doesNotMatch(`${result.stdout}\n${result.stderr}`, /no-console/u);
});

test('loadQualityCfg infers the project root from an explicit config/quality.json path', () => {
	const root = fixtureRoot('hygiene-load-config-');
	// hygiene-ignore single-use -- Keep the configuration directory path distinct from the temporary repository root.
	const cfgDir = join(root, 'config');
	const cfg = loadQualityCfg(
		fixtureFile(
			root,
			'config/quality.json',
			JSON.stringify({
				root: '.',
				sourceRoots: ['src'],
				extensions: ['.ts'],
				loadTesting: {
					enabled: false,
					defaultBudget: { warnMs: 3000, failMs: 7000 },
				},
			}),
		),
	);
	assert.equal(cfg.root, root);
	assert.equal(cfg.configRoot, join(root, 'config'));
	assert.deepEqual(cfg.sourceRoots, [join(root, 'src')]);
	assert.deepEqual(cfg.extensions, ['.ts']);
	assert.deepEqual(cfg.loadTesting, {
		enabled: false,
		defaultBudget: { warnMs: 3000, failMs: 7000 },
	});
	assert.equal(cfgDir, join(root, 'config'));
	const schema = JSON.parse(readFileSync(new URL('../../quality.schema.json', import.meta.url), 'utf8'));
	assert.ok(schema.properties.loadTesting);
	assert.ok(schema.$defs.loadBudget);
});

test('quality check names are validated at runtime and match the strict schema', () => {
	// hygiene-ignore single-use -- Keep this temporary fixture root named before constructing the command or configuration under test.
	const root = fixtureRoot('hygiene-unknown-check-');
	assert.throws(
		() =>
			createQualityCfg({
				root,
				sourceRoots: [],
				extensions: ['.ts'],
				enabledChecks: { 'db-shapes': false },
			}),
		/Unknown quality check: db-shapes/u,
	);
	const schema = JSON.parse(readFileSync(new URL('../../quality.schema.json', import.meta.url), 'utf8'));
	assert.deepEqual(Object.keys(schema.$defs.checkToggles.properties).sort(), [...QUALITY_CHECK_NAMES].sort());
	assert.equal(schema.$defs.checkToggles.additionalProperties, false);
});

test('loadQualityCfg keeps explicit root overrides relative to the inferred project root for nested apps', () => {
	const appRoot = join(fixtureRoot('hygiene-load-nested-config-'), 'projects/app');
	const cfg = loadQualityCfg(
		fixtureFile(
			appRoot,
			'config/quality.json',
			JSON.stringify({
				root: 'workspace',
				sourceRoots: ['src'],
				extensions: ['.ts'],
			}),
		),
	);
	assert.equal(cfg.root, join(appRoot, 'workspace'));
	assert.deepEqual(cfg.sourceRoots, [join(appRoot, 'workspace/src')]);
});

test('loadQualityCfg resolves repository root and custom configRoot independently', () => {
	const root = fixtureRoot('hygiene-explicit-config-root-');
	const cfg = loadQualityCfg(
		fixtureFile(
			root,
			'shared/quality.json',
			JSON.stringify({
				root: '../repo',
				configRoot: 'tooling',
				sourceRoots: ['src'],
				extensions: ['.ts'],
			}),
		),
	);
	assert.equal(cfg.root, join(root, 'repo'));
	assert.equal(cfg.configRoot, join(root, 'repo/tooling'));
	assert.deepEqual(cfg.sourceRoots, [join(root, 'repo/src')]);
});

test('loadQualityCfg discovers config/quality.json when the root adapter is absent', () => {
	const root = fixtureRoot('hygiene-default-config-directory-');
	fixtureFile(root, 'config/quality.json', JSON.stringify({ root: '.', sourceRoots: ['src'], extensions: ['.ts'] }));
	// hygiene-ignore single-use -- Keep the generated wrapper script path distinct from the Quality runner module before spawning it.
	const script = `import { loadQualityCfg } from ${JSON.stringify(new URL('../../dist/index.js', import.meta.url).href)}; console.log(loadQualityCfg().root);`;
	const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: root, encoding: 'utf8' });
	assert.equal(result.status, 0, result.stderr);
	assert.equal(result.stdout.trim(), realpathSync(root));
});

test('configuration toggles default to enabled and honor explicit category, item, CLI, and recommendation disables', () => {
	const cfg = createQualityCfg({
		root: fixtureRoot('hygiene-toggle-'),
		sourceRoots: [],
		extensions: ['.ts'],
		enabledChecks: { import: false, command: false, recommend: false },
		autofix: { name: false },
		enabledCommands: { build: false },
		enabledRecommendations: { migration: false },
	});
	assert.equal(qualityCheckEnabled(cfg, 'import'), false);
	assert.equal(qualityCheckEnabled(cfg, 'name'), true);
	assert.equal(qualityAutofixEnabled(cfg, 'name'), false);
	assert.equal(qualityAutofixEnabled(cfg, 'format', false), false);
	assert.equal(qualityAutofixEnabled(cfg, 'format'), true);
	assert.equal(qualityCmdEnabled(cfg, 'build'), false);
	assert.equal(qualityCmdEnabled(cfg, 'test'), false);
	assert.equal(qualityRecommendationEnabled(cfg, 'migration'), false);
	assert.equal(qualityRecommendationEnabled(cfg, 'architecture'), false);
	const enabled = createQualityCfg({
		root: cfg.root,
		sourceRoots: [],
		extensions: ['.ts'],
		qualityCommands: [],
		recommendationCommands: [],
	});
	assert.equal(qualityCmdEnabled(enabled, 'build'), true);
	assert.equal(qualityRecommendationEnabled(enabled, 'architecture'), true);
});

test('full quality orders phases, preserves configured suite order, de-duplicates invocations, and continues after a failing test', () => {
	const root = fixtureRoot('hygiene-phase-order-');
	const marker = join(root, 'runs.txt');
	// hygiene-ignore single-use -- Keep the Git command marker path for verifying the subprocess invocation.
	const gitMarker = join(root, 'diff-runs.txt');
	// hygiene-ignore single-use -- Keep the Playwright marker path for verifying the browser-test invocation.
	const playwrightMarker = join(root, 'playwright-args.json');
	// hygiene-ignore single-use -- Keep the Node argument marker path for verifying the test command invocation.
	const nodeArgsMarker = join(root, 'node-args.txt');
	fixtureFile(root, 'bin/git', `#!/bin/sh\nprintf 'diff\\n' >> ${JSON.stringify(gitMarker)}\n`, 0o755);
	fixtureFile(
		root,
		'bin/pnpm',
		`#!/bin/sh\nprintf 'browser\\n' >> ${JSON.stringify(marker)}\nif [ "$1" = "--filter" ]; then printf '%s\\n' "$@" > ${JSON.stringify(playwrightMarker)}; else printf '%s\\n' "$@" > ${JSON.stringify(join(root, 'playwright-cli-args.txt'))}; fi\n`,
		0o755,
	);
	fixtureFile(root, 'bin/node', `#!/bin/sh\nprintf '%s\\n' "$@" > ${JSON.stringify(nodeArgsMarker)}\nprintf 'unit-node\\n' >> ${JSON.stringify(marker)}\n`, 0o755);
	/**
	 * Builds a command fixture that records its label and can report failure.
	 *
	 * @param label Text appended to the shared invocation marker.
	 * @param failure Whether the command should exit with a failure status.
	 *
	 * @return Command configuration accepted by the quality runner.
	 */
	const recorded = (label, fail = false) => ({
		command: process.execPath,
		args: ['-e', `require('node:fs').appendFileSync(${JSON.stringify(marker)}, ${JSON.stringify(`${label}\n`)});${fail ? 'process.exitCode = 1;' : ''}`],
	});
	fixtureFile(root, 'package.json', JSON.stringify({ name: 'fixture-root', scripts: {} }));
	fixtureFile(
		root,
		'apps/ui/package.json',
		JSON.stringify({
			name: '@fixture/ui',
			scripts: { e2e: 'playwright test' },
		}),
	);
	const output = [];
	const progress = [];
	// hygiene-ignore single-use -- Snapshot console.error before replacing it so the test restores the original function.
	const origErr = console.error;
	// hygiene-ignore single-use -- Snapshot stderr.write before replacing it so cleanup restores the original writer.
	const origStderrWrite = process.stderr.write;
	const origPath = process.env.PATH;
	console.error = (...parts) => output.push(parts.join(' '));
	process.stderr.write = chunk => {
		progress.push(String(chunk));
		return true;
	};
	process.env.PATH = `${join(root, 'bin')}${process.platform === 'win32' ? ';' : ':'}${origPath ?? ''}`;
	try {
		resetExitCode();
		runQualityCli(
			createQualityCfg({
				root,
				sourceRoots: ['src'],
				extensions: ['.ts'],
				tools: {},
				qualityCommands: [
					{ name: 'format-check', ...recorded('format') },
					{ name: 'custom-static', ...recorded('static') },
					{ name: 'security-check', ...recorded('security-check') },
					{
						name: 'lint-check',
						command: process.execPath,
						args: ['-e', `require('node:fs').appendFileSync(${JSON.stringify(marker)}, 'static-format-option\\n');`, '--', '--format', 'json'],
					},
					{
						name: 'browser-e2e',
						command: 'pnpm',
						args: ['--filter', '@fixture/ui', 'run', 'e2e', '--reporter=dot'],
					},
					{
						name: 'cli-smoke',
						command: 'pnpm',
						args: ['exec', 'playwright', 'test'],
					},
					{ name: 'other-test', ...recorded('other') },
					{ name: 'integration-test', ...recorded('integration') },
					{ name: 'unit-test', ...recorded('unit', true) },
					{ name: 'unit-test-copy', ...recorded('unit', true) },
					{
						name: 'unit-node',
						command: 'node',
						args: ['--test', 'sample.test.mjs', '--test-reporter', 'spec', '--test-reporter-destination=stderr'],
					},
					{ name: 'typecheck', ...recorded('types') },
					{ name: 'production-build', ...recorded('build') },
					{ name: 'github-audit', ...recorded('health') },
					{
						name: 'configured-diff-check',
						command: 'git',
						args: ['diff', '--check'],
					},
				],
				enabledChecks: {
					document: false,
					format: false,
					import: false,
					name: false,
					alias: false,
					forward: false,
					lint: false,
					knip: false,
					'dead-code': false,
					type: false,
					recommend: false,
					command: true,
					diff: true,
					security: false,
					'repeated-classes': false,
					'tailwind-canonical': false,
					'regex-dedup': false,
					'ui-patterns': false,
					github: false,
				},
			}),
			['quality', '--all', '--warn', '--skip-recommendations'],
		);
	} finally {
		console.error = origErr;
		process.stderr.write = origStderrWrite;
		if (origPath === undefined) delete process.env.PATH;
		else process.env.PATH = origPath;
	}
	assert.deepEqual(fixtureText(root, 'runs.txt').trim().split('\n'), [
		'format',
		'static',
		'security-check',
		'static-format-option',
		'unit',
		'unit-node',
		'integration',
		'browser',
		'browser',
		'other',
		'types',
		'build',
		'health',
	]);
	assert.deepEqual(fixtureText(root, 'node-args.txt').trim().split('\n'), ['--test', 'sample.test.mjs']);
	const playwrightArgs = fixtureText(root, 'playwright-args.json').trim().split('\n');
	assert.deepEqual(playwrightArgs.slice(0, 4), ['--filter', '@fixture/ui', 'run', 'e2e']);
	assert.equal(playwrightArgs.at(-2), '--');
	assert.match(playwrightArgs.at(-1), REPORTER_PLAYWRIGHT_REPORTER_JS_U_REGEX);
	assert.doesNotMatch(playwrightArgs.join(' '), /dot/u);
	const playwrightCliArgs = fixtureText(root, 'playwright-cli-args.txt').trim().split('\n');
	assert.deepEqual(playwrightCliArgs.slice(0, 3), ['exec', 'playwright', 'test']);
	assert.match(playwrightCliArgs.at(-1), REPORTER_PLAYWRIGHT_REPORTER_JS_U_REGEX);
	assert.equal(fixtureText(root, 'diff-runs.txt').trim().split('\n').length, 1);
	assert.equal(process.exitCode, 1, 'the failing suite keeps the overall command failed');
	const text = output.join('\n');
	const phaseOrder = ['FORMAT', 'STATIC QUALITY', 'TESTS', 'FRAMEWORK / TYPE CHECKS', 'BUILD', 'REPOSITORY HEALTH'].map(p => text.indexOf(`\n${p}\n`));
	assert.ok(phaseOrder.every(p => p >= 0));
	assert.deepEqual(
		phaseOrder,
		[...phaseOrder].sort((l, r) => l - r),
	);
	assert.ok(['Unit Test', 'Unit Node', 'Integration Test', 'Browser E2e', 'Cli Smoke', 'Other Test'].map(g => text.indexOf(g)).every(p => p >= 0));
	const suiteStatuses = ['✗ Unit Test', '✓ Unit Node', '✓ Integration Test', '✓ Browser E2e', '✓ Cli Smoke', '✓ Other Test'].map(s => text.indexOf(s));
	assert.ok(suiteStatuses.every(p => p >= 0));
	assert.deepEqual(
		suiteStatuses,
		[...suiteStatuses].sort((l, r) => l - r),
	);
	assert.match(text, /✗ Unit Test/);
	assert.doesNotMatch(text, NODE_TESTS_PLAYWRIGHT_TESTS_REGEX, 'the fixture runners do not fabricate child case output');
	assert.doesNotMatch(progress.join(''), NODE_TESTS_PLAYWRIGHT_TESTS_REGEX);
	resetExitCode();
});

test('full quality reports dead-code once under static quality', () => {
	// hygiene-ignore single-use -- Keep this temporary fixture root named before constructing the command or configuration under test.
	const root = fixtureRoot('hygiene-dead-code-output-groups-');
	const output = [];
	// hygiene-ignore single-use -- Snapshot console.error before replacing it so the test restores the original function.
	const origErr = console.error;
	console.error = (...parts) => output.push(parts.join(' '));
	try {
		resetExitCode();
		runQualityCli(
			createQualityCfg({
				root,
				sourceRoots: ['src'],
				extensions: ['.ts'],
				enabledChecks: {
					document: false,
					format: false,
					import: false,
					name: false,
					alias: false,
					forward: false,
					lint: false,
					knip: false,
					'dead-code': true,
					type: false,
					recommend: false,
					command: false,
					diff: false,
					security: false,
					'repeated-classes': false,
					'tailwind-canonical': false,
					'regex-dedup': false,
					'ui-patterns': false,
					github: false,
				},
			}),
			['quality:all', '--all', '--skip-commands', '--skip-recommendations', '--fix'],
		);
	} finally {
		console.error = origErr;
	}
	const text = output.join('\n');
	const pos = ['STATIC QUALITY', '⠋ Dead Code', '✓ Dead Code', 'TESTS'].map(l => text.indexOf(l));
	assert.ok(pos.every(p => p >= 0));
	assert.deepEqual(
		pos,
		[...pos].sort((l, r) => l - r),
	);
	resetExitCode();
});

test('full quality keeps the supplemental TypeScript project check when extensions have no roots', () => {
	const root = fixtureRoot('hygiene-supplemental-typecheck-');
	// hygiene-ignore single-use -- Keep the output marker path named so the test can verify where the subprocess wrote.
	const marker = join(root, 'tsc-args.jsonl');
	fixtureFile(root, 'src/main.ts', 'export const value = true;\n');
	// hygiene-ignore single-use -- Keep the TypeScript compiler stub path for the configured typecheck command.
	const tsc = fixtureFile(
		root,
		'bin/tsc.mjs',
		`#!/usr/bin/env node\nimport { appendFileSync } from 'node:fs';\nappendFileSync(${JSON.stringify(marker)}, JSON.stringify(process.argv.slice(2)) + '\\n');\n`,
		0o755,
	);
	resetExitCode();
	runQualityCli(
		createQualityCfg({
			root,
			sourceRoots: ['src'],
			extensions: ['.ts'],
			typecheckExtensions: ['.ts'],
			tools: { tsc },
			enabledChecks: {
				document: false,
				format: false,
				import: false,
				name: false,
				alias: false,
				forward: false,
				lint: false,
				knip: false,
				'dead-code': false,
				type: true,
				recommend: false,
				command: false,
				diff: false,
				security: false,
				'repeated-classes': false,
				'tailwind-canonical': false,
				'regex-dedup': false,
				'ui-patterns': false,
				github: false,
			},
		}),
		['quality:all', '--all', '--skip-commands', '--skip-recommendations', '--fix'],
	);
	const invocations = fixtureText(root, 'tsc-args.jsonl')
		.trim()
		.split('\n')
		.map(l => JSON.parse(l));
	assert.equal(invocations.length, 2);
	assert.ok(invocations.some(a => a.includes(join(root, 'src/main.ts'))));
	assert.ok(invocations.some(a => a.includes('-p')));
	resetExitCode();
});

test('createQualityAnalysis caches all selected source text and only creates AST entries for JavaScript/TypeScript files', () => {
	const root = fixtureRoot('hygiene-analysis-');
	fixtureFile(root, 'src/main.ts', 'export const value = true;\n');
	fixtureFile(root, 'src/view.astro', '<div>view</div>\n');
	const analysis = createQualityAnalysis(
		createQualityCfg({
			root,
			sourceRoots: ['src'],
			extensions: ['.ts', '.astro'],
		}),
	);
	assert.deepEqual(analysis.files, [join(root, 'src/main.ts'), join(root, 'src/view.astro')].sort());
	assert.equal(analysis.texts.get(join(root, 'src/view.astro')), '<div>view</div>\n');
	assert.equal(analysis.sources.has(join(root, 'src/main.ts')), true);
	assert.equal(analysis.sources.has(join(root, 'src/view.astro')), false);
	assert.equal(typeof analysis.checker.getTypeAtLocation(analysis.sources.get(join(root, 'src/main.ts')).statements[0]), 'object');
});

test('runQualityFmt supports legacy and typed invocation forms, includes Astro targets, and batches large scopes', () => {
	const root = fixtureRoot('hygiene-formatter-api-');
	// hygiene-ignore single-use -- Keep this test command path named for the subprocess invocation that follows.
	const cmd = recordingCmd(root);
	fixtureFile(root, 'src/main.ts', 'const value = true;\n');
	fixtureFile(root, 'src/view.astro', '<div />\n');
	const cfg = createQualityCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts', '.astro'],
		tools: { prettier: cmd },
	});
	runQualityFmt(cfg, ['--check', 'src/main.ts']);
	let invocations = recordedCmds(root);
	assert.deepEqual(invocations, [['--ignore-unknown', '--check', 'src/main.ts']]);
	runQualityFmt(cfg, ['--write', 'src/main.ts']);
	invocations = recordedCmds(root);
	assert.deepEqual(invocations[1], ['--version']);
	assert.deepEqual(invocations[2], ['--ignore-unknown', '--log-level=warn', '--write', 'src/main.ts']);
	assert.deepEqual(invocations[3], ['--ignore-unknown', '--log-level=warn', '--check', 'src/main.ts']);
	runQualityFmt(cfg, { fix: false, all: true, strict: false });
	invocations = recordedCmds(root);
	assert.deepEqual(invocations[4], ['--check', '--ignore-unknown', join(root, 'src/main.ts'), join(root, 'src/view.astro')]);
	assert.equal(invocations.length, 5);
});

test('format CLI restricts structural formatting to its explicit target', () => {
	const root = fixtureRoot('hygiene-format-explicit-target-');
	// hygiene-ignore single-use -- Keep the formatter target path distinct from the untouched fixture file.
	const tgt = fixtureFile(root, 'src/target.ts', 'export function target(value: boolean) {\n\tif (value) {\n\t\treturn true;\n\t}\n\treturn false;\n}\n');
	const untouched = fixtureFile(root, 'src/untouched.ts', 'export function untouched(value: boolean) {\n\tif (value) {\n\t\treturn true;\n\t}\n\treturn false;\n}\n');
	// hygiene-ignore single-use -- Snapshot the untouched fixture before formatting the target so the test can compare bytes.
	const origUntouched = readFileSync(untouched, 'utf8');
	// hygiene-ignore single-use -- Keep the formatter stub path named so Quality invokes this test fixture.
	const prettier = recordingCmd(root);
	runQualityCli(
		createQualityCfg({
			root,
			sourceRoots: ['src'],
			extensions: ['.ts'],
			tools: { prettier },
		}),
		['format', '--safe-fix', 'src/target.ts'],
	);
	assert.match(readFileSync(tgt, 'utf8'), /if \(value\)\s+return true;/u);
	assert.equal(readFileSync(untouched, 'utf8'), origUntouched);
});

test('format fix retries a write when Prettier reports unstable output', () => {
	const root = fixtureRoot('hygiene-format-retry-');
	const tgt = fixtureFile(root, 'src/main.ts', "export const value='ready'\n");
	const writes = fixtureFile(root, 'prettier-write-count.txt', '0');
	const canonical = "export const value = 'ready';\n";
	// hygiene-ignore single-use -- Keep the formatter stub path named so Quality invokes this test fixture.
	const prettier = fixtureFile(
		root,
		'bin/prettier.mjs',
		`#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
const target = ${JSON.stringify(tgt)};
const writes = ${JSON.stringify(writes)};
if (process.argv.includes('--version')) process.stdout.write('prettier 3\\n');
else if (process.argv.includes('--write')) {
	const count = Number(readFileSync(writes, 'utf8')) + 1;
	writeFileSync(writes, String(count));
	if (count > 1) writeFileSync(target, ${JSON.stringify(canonical)});
} else if (process.argv.includes('--check') && readFileSync(target, 'utf8') !== ${JSON.stringify(canonical)}) process.exitCode = 1;
`,
		0o755,
	);
	runQualityFmt(
		createQualityCfg({
			root,
			sourceRoots: ['src'],
			extensions: ['.ts'],
			tools: { prettier },
		}),
		{ fix: true, all: true, strict: false },
	);
	assert.equal(readFileSync(tgt, 'utf8'), canonical);
	assert.equal(readFileSync(writes, 'utf8'), '2');
});

test('format fix excludes generated files while keeping authored sources in scope', () => {
	const root = fixtureRoot('hygiene-format-generated-');
	const orig = '// This file was generated by a fixture.\nexport function target(value: boolean) {\n\tif (value) {\n\t\treturn true;\n\t}\n\treturn false;\n}\n';
	const tgt = fixtureFile(root, 'src/generated.ts', orig);
	const authored = fixtureFile(root, 'src/main.ts', 'export const ready = true;\n');
	// hygiene-ignore single-use -- Keep the formatter stub path named so Quality invokes this test fixture.
	const prettier = recordingCmd(root);
	const cfg = createQualityCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
		tools: { prettier },
	});
	runQualityFmt(cfg, { fix: true, all: true, strict: false });
	assert.equal(readFileSync(tgt, 'utf8'), orig);
	assert.ok(recordedCmds(root).some(a => a.includes(authored)));
	assert.equal(
		recordedCmds(root).some(a => a.includes(tgt)),
		false,
	);
	runQualityFmt(cfg, { fix: false, all: true, strict: false }, ['src']);
	assert.ok(recordedCmds(root).some(a => a.includes(authored)));
	assert.equal(
		recordedCmds(root).some(a => a.includes(tgt)),
		false,
	);
});

test('runQualityFmt passes the complete source set in one argument-safe invocation', () => {
	const root = fixtureRoot('hygiene-formatter-batches-');
	// hygiene-ignore single-use -- Keep this test command path named for the subprocess invocation that follows.
	const cmd = recordingCmd(root);
	for (let idx = 0; idx < 201; idx += 1) fixtureFile(root, `src/file-${String(idx).padStart(3, '0')}.ts`, `const value${idx} = true;\n`);
	runQualityFmt(
		createQualityCfg({
			root,
			sourceRoots: ['src'],
			extensions: ['.ts'],
			tools: { prettier: cmd },
		}),
		{ fix: false, all: true, strict: false },
	);
	const invocations = recordedCmds(root);
	assert.equal(invocations.length, 1);
	assert.equal(invocations[0].filter(a => !a.startsWith('-')).length, 201);
});

test('runQualityFmt discovers Prettier config and ignore files under config/', () => {
	const root = fixtureRoot('hygiene-formatter-config-directory-');
	// hygiene-ignore single-use -- Keep this test command path named for the subprocess invocation that follows.
	const cmd = recordingCmd(root);
	fixtureFile(root, 'src/main.ts', 'const value = true;\n');
	fixtureFile(root, '.prettierrc.mjs', 'export default { singleQuote: false };\n');
	fixtureFile(root, '.prettierignore', 'src/\n');
	fixtureFile(root, 'config/.prettierrc.mjs', 'export default {};\n');
	fixtureFile(root, 'config/.prettierignore', 'dist/\n');
	runQualityFmt(
		createQualityCfg({
			root,
			sourceRoots: ['src'],
			extensions: ['.ts'],
			tools: { prettier: cmd },
		}),
		{ fix: false, all: true, strict: false },
	);
	const args = recordedCmds(root)[0];
	assert.ok(args.includes('--config'));
	assert.ok(args.includes(join(root, 'config/.prettierrc.mjs')));
	assert.ok(args.includes('--ignore-path'));
	assert.ok(args.includes(join(root, 'config/.prettierignore')));
	assert.equal(args.includes(join(root, '.prettierrc.mjs')), false);
	assert.equal(args.includes(join(root, '.prettierignore')), false);
});

test('runQualityFmt discovers Prettier config and ignore files from configured configRoot', () => {
	const root = fixtureRoot('hygiene-formatter-config-root-');
	// hygiene-ignore single-use -- Keep this test command path named for the subprocess invocation that follows.
	const cmd = recordingCmd(root);
	fixtureFile(root, 'src/main.ts', 'const value = true;\n');
	fixtureFile(root, 'tooling/.prettierrc.mjs', 'export default {};\n');
	fixtureFile(root, 'tooling/.prettierignore', 'dist/\n');
	runQualityFmt(
		createQualityCfg({
			root,
			configRoot: 'tooling',
			sourceRoots: ['src'],
			extensions: ['.ts'],
			tools: { prettier: cmd },
		}),
		{ fix: false, all: true, strict: false },
	);
	const args = recordedCmds(root)[0];
	assert.ok(args.includes(join(root, 'tooling/.prettierrc.mjs')));
	assert.ok(args.includes(join(root, 'tooling/.prettierignore')));
});

test('runTypecheck honors custom command ownership and does not invoke it for a scoped file-only request', () => {
	const root = fixtureRoot('hygiene-typecheck-');
	const marker = join(root, 'typecheck-ran.txt');
	// hygiene-ignore single-use -- Keep this test command path named for the subprocess invocation that follows.
	const cmd = {
		command: process.execPath,
		args: ['-e', `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'ran')`],
	};
	const cfg = createQualityCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
		typecheckCommand: cmd,
	});
	runTypecheck(cfg, ['src/main.ts']);
	assert.equal(existsSync(marker), false);
	runTypecheck(cfg);
	assert.equal(readFileSync(marker, 'utf8'), 'ran');
});

test('runTypecheck discovers the default tsconfig under configured configRoot', () => {
	const root = fixtureRoot('hygiene-typecheck-config-root-');
	// hygiene-ignore single-use -- Keep this test command path named for the subprocess invocation that follows.
	const cmd = recordingCmd(root, 'tsc-args.jsonl', 'bin/record-tsc.mjs');
	fixtureFile(root, 'tsconfig.json', '{"extends":"./legacy.json"}\n');
	fixtureFile(root, 'tooling/tsconfig.json', '{}\n');
	runTypecheck(
		createQualityCfg({
			root,
			configRoot: 'tooling',
			sourceRoots: ['src'],
			extensions: ['.ts'],
			tools: { tsc: cmd },
		}),
	);
	assert.deepEqual(recordedCmds(root, 'tsc-args.jsonl'), [['--noEmit', '-p', join(root, 'tooling/tsconfig.json')]]);
});

test('scoped TypeScript checks use the project config without passing explicit files', () => {
	const root = fixtureRoot('hygiene-typecheck-project-scope-');
	// hygiene-ignore single-use -- Keep this test command path named for the subprocess invocation that follows.
	const cmd = recordingCmd(root, 'tsc-args.jsonl', 'bin/record-tsc.mjs');
	fixtureFile(root, 'tooling/tsconfig.json', '{}\n');
	fixtureFile(root, 'src/main.ts', 'export const value = true;\n');
	runTypecheck(
		createQualityCfg({
			root,
			configRoot: 'tooling',
			sourceRoots: ['src'],
			extensions: ['.ts'],
			tools: { tsc: cmd },
		}),
		['src/main.ts'],
	);
	assert.deepEqual(recordedCmds(root, 'tsc-args.jsonl'), [['--noEmit', '-p', join(root, 'tooling/tsconfig.json')]]);
});

test('CLI domain dispatch runs enabled commands, skips disabled commands, and rejects unknown domains', () => {
	const root = fixtureRoot('hygiene-domain-api-');
	const marker = join(root, 'domain-ran.txt');
	const cmd = {
		name: 'fixture',
		command: process.execPath,
		args: ['-e', `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'ran')`],
	};
	const cfg = createQualityCfg({
		root,
		sourceRoots: [],
		extensions: ['.ts'],
		qualityCommands: [cmd],
	});
	runQualityCli(cfg, ['domain', 'fixture']);
	assert.equal(readFileSync(marker, 'utf8'), 'ran');
	fixtureFile(root, 'domain-ran.txt', 'reset');
	runQualityCli(
		createQualityCfg({
			root,
			sourceRoots: [],
			extensions: ['.ts'],
			qualityCommands: [cmd],
			enabledCommands: { fixture: false },
		}),
		['domain', 'fixture'],
	);
	assert.equal(readFileSync(marker, 'utf8'), 'reset');
	assert.throws(() => runQualityCli(cfg, ['domain', 'missing']), /Unknown quality domain/);
});

test('runQualityFromCfg loads JSON and reaches the same explicit domain boundary as an in-memory configuration', () => {
	const root = fixtureRoot('hygiene-from-config-');
	const marker = join(root, 'from-config.txt');
	runQualityFromCfg(
		fixtureFile(
			root,
			'quality.json',
			JSON.stringify({
				sourceRoots: [],
				extensions: ['.ts'],
				qualityCommands: [
					{
						name: 'fixture',
						command: process.execPath,
						args: ['-e', `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'ran')`],
					},
				],
			}),
		),
		['domain', 'fixture'],
	);
	assert.equal(readFileSync(marker, 'utf8'), 'ran');
});

test('runQuality honors disabled findings categories without leaking a failure status', () => {
	const root = fixtureRoot('hygiene-run-quality-');
	fixtureFile(root, 'src/main.ts', "import './missing';\nconst organization = true;\nvoid organization;\n");
	resetExitCode();
	const result = runQuality(
		createQualityCfg({
			root,
			sourceRoots: ['src'],
			extensions: ['.ts'],
			enabledChecks: {
				document: false,
				import: false,
				name: false,
				alias: false,
				forward: false,
			},
		}),
	);
	assert.deepEqual(result.imports, []);
	assert.deepEqual(result.naming, []);
	assert.deepEqual(result.aliases, []);
	assert.deepEqual(result.forwarding, []);
	assert.deepEqual(result.documentation, []);
	assert.equal(process.exitCode, 0);
});

test('quality autofix preserves comment bytes and reports missing TSDoc for agent repair', () => {
	const root = fixtureRoot('hygiene-tsdoc-quality-run-');
	fixtureFile(
		root,
		'src/main.ts',
		`import type { DashboardConfigure } from './types.js';
/** Keeps Dialog state local while accepting legacy dashboard URLs as one-time open requests. */
export function useDashboardConfigurationDialog(initialConfigure: DashboardConfigure | undefined, allowed: readonly DashboardConfigure[]) {
	return { configure: initialConfigure, allowed };
}
`,
	);
	fixtureFile(root, 'src/unrelated.ts', 'function privateHelper() { return true; }\n');
	const cfg = createQualityCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
		documentation: { required: { exportedFunctions: true } },
		enabledChecks: {
			import: false,
			name: false,
			alias: false,
			forward: false,
			lint: false,
			knip: false,
			format: false,
			type: false,
			command: false,
			recommend: false,
			diff: false,
			security: false,
			'repeated-classes': false,
			'regex-dedup': false,
			'ui-patterns': false,
		},
	});
	resetExitCode();
	// hygiene-ignore single-use -- Capture original source bytes before the autofix for its preservation assertion.
	const origSrc = fixtureText(root, 'src/main.ts');
	runQualityCli(cfg, ['quality', '--all', '--skip-commands', '--skip-recommendations', '--fix']);
	// hygiene-ignore single-use -- Keep the source fixture path visible as the input to this Quality check.
	const src = fixtureText(root, 'src/main.ts');
	assert.equal(src, origSrc);
	assert.equal(fixtureText(root, 'src/unrelated.ts'), 'function privateHelper() { return true; }\n');
	assert.deepEqual(
		runQuality(cfg).documentation.map(f => [f.kind, f.name, f.severity]),
		[
			['param', '@param initialConfigure', 'error'],
			['param', '@param allowed', 'error'],
			['return', '@return', 'error'],
			['function', 'privateHelper', 'error'],
		],
	);
	assert.equal(process.exitCode, 1, 'documentation errors fail quality');
	resetExitCode();
});

test('CLI lint applies its autofix policy while the Knip audit remains read-only', () => {
	const root = fixtureRoot('hygiene-tool-branches-');
	// hygiene-ignore single-use -- Keep this ESLint stub executable path named so the Quality run targets the intended test linter.
	const eslint = recordingCmd(root, 'eslint-args.jsonl', 'bin/record-eslint.mjs');
	// hygiene-ignore single-use -- Keep the Knip marker path for checking whether the analyzer was invoked.
	const knipMarker = join(root, 'knip-args.jsonl');
	// hygiene-ignore single-use -- Keep this Knip stub executable path named so the Quality run targets the intended test analyzer.
	const knip = fixtureFile(
		root,
		'bin/record-knip.mjs',
		`#!/usr/bin/env node\nimport { appendFileSync } from 'node:fs';\nappendFileSync(${JSON.stringify(knipMarker)}, JSON.stringify(process.argv.slice(2)) + '\\n');\nprocess.stdout.write(JSON.stringify({ issues: [] }));\n`,
		0o755,
	);
	fixtureFile(root, 'src/main.ts', 'const value = true;\nvoid value;\n');
	fixtureFile(root, 'src/generated.ts', '// Generated by a code generator.\nexport const value = true;\n');
	fixtureFile(root, 'knip.json', '{"entry": ["legacy.ts"]}\n');
	fixtureFile(root, 'tooling/knip.json', '{}\n');
	const cfg = createQualityCfg({
		root,
		configRoot: 'tooling',
		sourceRoots: ['src'],
		extensions: ['.ts'],
		tools: { eslint, knip },
	});
	runQualityCli(cfg, ['lint', '--all', '--warn']);
	assert.deepEqual(recordedCmds(root, 'eslint-args.jsonl'), [
		['--cache', '--cache-strategy', 'content', '--cache-location', 'node_modules/.cache/eslint', '--no-warn-ignored', join(root, 'src/main.ts')],
	]);
	cfg.enabledChecks = { lint: false };
	runQualityCli(cfg, ['knip', '--all', '--fix']);
	const initialCalls = recordedCmds(root, 'knip-args.jsonl');
	assert.equal(initialCalls.length, 2);
	assert.ok(initialCalls.every(a => a[0] === '--config' && a.slice(2).join(' ') === '--reporter json --no-config-hints'));
	const overlays = initialCalls.map(a => a[1]);
	assert.ok(overlays.every(p => p !== join(root, 'tooling/knip.json')));
	assert.notEqual(overlays[0], overlays[1], 'each Knip run gets its own temporary tool overlay');
	runQualityCli(cfg, ['knip', '--all', '--warn']);
	const finalArgs = recordedCmds(root, 'knip-args.jsonl').at(-1);
	assert.deepEqual(finalArgs.slice(0, 1), ['--config']);
	assert.notEqual(finalArgs[1], join(root, 'tooling/knip.json'));
	assert.deepEqual(finalArgs.slice(2), ['--reporter', 'json', '--no-config-hints']);
});

test('Knip shares source classification and normalizes nested package paths to repository scope', () => {
	const root = fixtureRoot('hygiene-knip-source-scope-');
	// hygiene-ignore single-use -- Keep the package fixture root named while testing nested package discovery.
	const packageRoot = join(root, 'config');
	fixtureFile(root, 'config/package.json', JSON.stringify({ name: 'nested-workspace', private: true }));
	const knipCfg = fixtureFile(
		root,
		'config/knip.json',
		JSON.stringify({
			entry: ['src/main.js'],
			project: ['**/*.js'],
			ignoreFiles: ['existing.generated.js'],
		}),
	);
	fixtureFile(root, 'config/src/main.js', 'export const ready = true;\n');
	fixtureFile(root, 'config/content/bundle.js', `!function(e){function t(r){return e[r]}}({${'var module={};'.repeat(1_000)}});\n`);
	fixtureFile(root, 'config/content/orphan.js', 'export const orphan = true;\n');
	// hygiene-ignore single-use -- Keep the output marker path named so the test can verify where the subprocess wrote.
	const marker = join(root, 'knip-result.jsonl');
	// hygiene-ignore single-use -- Keep this Knip stub executable path named so the Quality run targets the intended test analyzer.
	const knip = fixtureFile(
		root,
		'bin/record-knip.mjs',
		`#!/usr/bin/env node
import { appendFileSync, readFileSync } from 'node:fs';
const args = process.argv.slice(2);
const configPath = args[args.indexOf('--config') + 1];
appendFileSync(${JSON.stringify(marker)}, JSON.stringify({ cwd: process.cwd(), configPath, config: JSON.parse(readFileSync(configPath, 'utf8')) }) + '\\n');
process.stdout.write(JSON.stringify({ issues: [{ file: 'content/orphan.js', files: [{ name: 'content/orphan.js' }] }] }));
process.exitCode = 1;
`,
		0o755,
	);
	// hygiene-ignore single-use -- Snapshot console.error before replacing it so the test restores the original function.
	const origErr = console.error;
	const output = [];
	console.error = (...parts) => output.push(parts.join(' '));
	try {
		resetExitCode();
		runQualityCli(
			createQualityCfg({
				root,
				configRoot: 'config',
				sourceRoots: ['config'],
				extensions: ['.js'],
				tools: { knip },
				enabledChecks: { lint: false },
			}),
			['knip', '--all', '--warn'],
		);
	} finally {
		console.error = origErr;
		resetExitCode();
	}
	const invocation = JSON.parse(fixtureText(root, 'knip-result.jsonl'));
	assert.equal(invocation.cwd, realpathSync(packageRoot));
	assert.notEqual(invocation.configPath, knipCfg, 'source filtering uses a temporary merged Knip config');
	assert.deepEqual(invocation.config.ignoreFiles, ['existing.generated.js', 'content/bundle.js']);
	assert.equal(
		readFileSync(knipCfg, 'utf8'),
		JSON.stringify({
			entry: ['src/main.js'],
			project: ['**/*.js'],
			ignoreFiles: ['existing.generated.js'],
		}),
	);
	assert.match(output.join('\n'), /config\/content\/orphan\.js/);
});

test('Knip resolves configured executables before entering a nested package and normalizes findings', () => {
	const root = fixtureRoot('hygiene-knip-nested-executable-');
	// hygiene-ignore single-use -- Keep the package fixture root named while testing nested package discovery.
	const packageRoot = join(root, 'config');
	fixtureFile(root, 'config/package.json', JSON.stringify({ name: 'nested-workspace', private: true }));
	fixtureFile(root, 'config/knip.json', JSON.stringify({ entry: ['src/main.js'], project: ['src/**/*.js'] }));
	fixtureFile(root, 'config/src/main.js', 'export const ready = true;\n');
	fixtureFile(root, 'config/src/orphan.js', 'export const orphan = true;\n');
	// hygiene-ignore single-use -- Keep this executable fixture path named for the command invocation under test.
	const executable = fixtureFile(
		root,
		'config/node_modules/.bin/knip',
		`#!/usr/bin/env node
import { appendFileSync } from 'node:fs';
appendFileSync(${JSON.stringify(join(root, 'knip-result.jsonl'))}, JSON.stringify({ cwd: process.cwd(), executable: process.argv[1] }) + '\\n');
process.stdout.write(JSON.stringify({ issues: [{ file: 'src/orphan.js', files: [{ name: 'src/orphan.js' }] }] }));
process.exitCode = 1;
`,
		0o755,
	);
	// hygiene-ignore single-use -- Snapshot console.error before replacing it so the test restores the original function.
	const origErr = console.error;
	const output = [];
	console.error = (...parts) => output.push(parts.join(' '));
	try {
		resetExitCode();
		runQualityCli(
			createQualityCfg({
				root,
				configRoot: 'config',
				sourceRoots: ['config'],
				extensions: ['.js'],
				tools: { knip: 'config/node_modules/.bin/knip' },
				enabledChecks: { lint: false },
			}),
			['knip', '--all', '--warn'],
		);
	} finally {
		console.error = origErr;
		resetExitCode();
	}
	const invocation = JSON.parse(fixtureText(root, 'knip-result.jsonl'));
	assert.equal(invocation.cwd, realpathSync(packageRoot));
	assert.equal(invocation.executable, executable);
	assert.match(output.join('\n'), /config\/src\/orphan\.js/);
});

test('Knip selects the config root when explicit workspaces target both config and repository packages', () => {
	const root = fixtureRoot('hygiene-knip-explicit-config-root-');
	fixtureFile(root, 'package.json', JSON.stringify({ name: 'workspace-shell', private: true }));
	fixtureFile(
		root,
		'config/package.json',
		JSON.stringify({
			name: 'nested-app',
			private: true,
			devDependencies: { knip: '6.0.0' },
		}),
	);
	fixtureFile(root, 'config/hygiene-runner.mjs', 'export {};');
	fixtureFile(root, 'src/pages/index.astro', '<h1>Home</h1>');
	fixtureFile(
		root,
		'config/knip.json',
		JSON.stringify({
			workspaces: {
				'.': {
					entry: ['hygiene-runner.mjs'],
					project: ['**/*.{js,mjs,ts,tsx}'],
				},
				'..': {
					entry: ['src/pages/**/*.astro'],
					project: ['src/**/*.{astro,js,ts,tsx}'],
				},
			},
		}),
	);
	// hygiene-ignore single-use -- Keep this executable fixture path named for the command invocation under test.
	const executable = fixtureFile(
		root,
		'config/node_modules/.bin/knip',
		`#!/usr/bin/env node\nimport { appendFileSync } from 'node:fs';\nappendFileSync(${JSON.stringify(join(root, 'knip-cwd.jsonl'))}, JSON.stringify({ cwd: process.cwd() }) + '\\n');\nprocess.stdout.write(JSON.stringify({ issues: [] }));\n`,
		0o755,
	);
	runQualityCli(
		createQualityCfg({
			root,
			configRoot: 'config',
			sourceRoots: ['src'],
			extensions: ['.astro', '.js'],
			tools: { knip: executable },
			enabledChecks: { lint: false },
		}),
		['knip', '--all', '--warn'],
	);
	assert.equal(JSON.parse(fixtureText(root, 'knip-cwd.jsonl')).cwd, realpathSync(join(root, 'config')));
});

test('Knip selects the repository root when a nested flat config names repository files', () => {
	const root = fixtureRoot('hygiene-knip-flat-repo-root-');
	fixtureFile(root, 'package.json', JSON.stringify({ name: 'repository-app', private: true }));
	fixtureFile(root, 'config/package.json', JSON.stringify({ name: 'nested-config', private: true }));
	fixtureFile(root, 'src/pages/index.astro', '<h1>Home</h1>');
	fixtureFile(
		root,
		'config/knip.json',
		JSON.stringify({
			entry: ['src/pages/**/*.astro'],
			project: ['src/**/*.{astro,ts,tsx}'],
		}),
	);
	// hygiene-ignore single-use -- Keep the fixture executable path so the Knip invocation targets this stub.
	const executable = fixtureFile(
		root,
		'config/node_modules/.bin/knip',
		`#!/usr/bin/env node\nimport { appendFileSync } from 'node:fs';\nappendFileSync(${JSON.stringify(join(root, 'knip-cwd.jsonl'))}, JSON.stringify({ cwd: process.cwd() }) + '\\n');\nprocess.stdout.write(JSON.stringify({ issues: [] }));\n`,
		0o755,
	);
	runQualityCli(
		createQualityCfg({
			root,
			configRoot: 'config',
			sourceRoots: ['src'],
			extensions: ['.astro'],
			tools: { knip: executable },
			enabledChecks: { lint: false },
		}),
		['knip', '--all', '--warn'],
	);
	assert.equal(JSON.parse(fixtureText(root, 'knip-cwd.jsonl')).cwd, realpathSync(root));
});

test('Knip selects the repository root for explicit package workspaces defined from the repository', () => {
	const root = fixtureRoot('hygiene-knip-explicit-repo-root-');
	fixtureFile(root, 'package.json', JSON.stringify({ name: 'workspace-shell', private: true }));
	fixtureFile(root, 'packages/app/package.json', JSON.stringify({ name: 'app', private: true }));
	fixtureFile(root, 'packages/app/src/main.js', 'export const ready = true;');
	fixtureFile(
		root,
		'config/knip.json',
		JSON.stringify({
			workspaces: {
				'packages/*': { entry: ['src/main.js'], project: ['src/**/*.js'] },
			},
		}),
	);
	// hygiene-ignore single-use -- Keep this executable fixture path named for the command invocation under test.
	const executable = fixtureFile(
		root,
		'config/node_modules/.bin/knip',
		`#!/usr/bin/env node\nimport { appendFileSync } from 'node:fs';\nappendFileSync(${JSON.stringify(join(root, 'knip-cwd.jsonl'))}, JSON.stringify({ cwd: process.cwd() }) + '\\n');\nprocess.stdout.write(JSON.stringify({ issues: [] }));\n`,
		0o755,
	);
	runQualityCli(
		createQualityCfg({
			root,
			configRoot: 'config',
			sourceRoots: ['packages'],
			extensions: ['.js'],
			tools: { knip: executable },
			enabledChecks: { lint: false },
		}),
		['knip', '--all', '--warn'],
	);
	assert.equal(JSON.parse(fixtureText(root, 'knip-cwd.jsonl')).cwd, realpathSync(root));
});

test('Knip accounts for configured tools only and reports unrelated dependencies and binaries', () => {
	const root = fixtureRoot('hygiene-knip-configured-tools-');
	fixtureFile(
		root,
		'config/package.json',
		JSON.stringify({
			name: 'nested-workspace',
			private: true,
			devDependencies: {
				knip: '^6.0.0',
				prettier: '^3.0.0',
				'unused-package': '1.0.0',
			},
		}),
	);
	fixtureFile(root, 'config/knip.json', '{}\n');
	fixtureFile(root, 'config/src/main.js', 'export const ready = true;\n');
	// hygiene-ignore single-use -- Keep this Knip stub executable path named so the Quality run targets the intended test analyzer.
	const knip = fixtureFile(
		root,
		'config/node_modules/.bin/knip',
		`#!/usr/bin/env node
import { appendFileSync, readFileSync } from 'node:fs';
const args = process.argv.slice(2);
const configPath = args[args.indexOf('--config') + 1];
const config = JSON.parse(readFileSync(configPath, 'utf8'));
appendFileSync(${JSON.stringify(join(root, 'knip-config.jsonl'))}, JSON.stringify({ ignoreDependencies: config.ignoreDependencies, ignoreBinaries: config.ignoreBinaries }) + '\\n');
process.stdout.write(JSON.stringify({ issues: [{ file: 'package.json', devDependencies: [{ name: 'unused-package', line: 1 }], binaries: [{ name: 'unused-binary' }] }] }));
process.exitCode = 1;
`,
		0o755,
	);
	// hygiene-ignore single-use -- Keep the formatter stub path named so Quality invokes this test fixture.
	const prettier = fixtureFile(root, 'config/node_modules/.bin/prettier', '#!/usr/bin/env node\nprocess.exitCode = 0;\n', 0o755);
	assert.equal(existsSync(knip), true);
	assert.equal(existsSync(prettier), true);
	// hygiene-ignore single-use -- Snapshot console.error before replacing it so the test restores the original function.
	const origErr = console.error;
	const output = [];
	console.error = (...parts) => output.push(parts.join(' '));
	try {
		resetExitCode();
		runQualityCli(
			createQualityCfg({
				root,
				configRoot: 'config',
				sourceRoots: ['config'],
				extensions: ['.js'],
				tools: {
					knip: 'config/node_modules/.bin/knip',
					prettier: 'config/node_modules/.bin/prettier',
					clang: 'clang',
				},
				enabledChecks: { lint: false },
			}),
			['knip', '--all', '--warn'],
		);
		assert.equal(process.exitCode, 1);
	} finally {
		console.error = origErr;
		resetExitCode();
	}
	const cfg = JSON.parse(fixtureText(root, 'knip-config.jsonl'));
	assert.deepEqual(cfg.ignoreDependencies, ['knip', 'prettier']);
	assert.deepEqual(cfg.ignoreBinaries, ['clang']);
	assert.match(output.join('\n'), /unused-package/);
	assert.match(output.join('\n'), /unused-binary/);
});

test('CLI lint passes the complete file set in one ESLint invocation', () => {
	const root = fixtureRoot('hygiene-lint-batches-');
	// hygiene-ignore single-use -- Keep this ESLint stub executable path named so the Quality run targets the intended test linter.
	const eslint = recordingCmd(root, 'eslint-args.jsonl', 'bin/record-eslint.mjs');
	for (let idx = 0; idx < 11; idx += 1) fixtureFile(root, `src/file-${String(idx).padStart(2, '0')}.ts`, 'export {}\n');
	runQualityCli(
		createQualityCfg({
			root,
			sourceRoots: ['src'],
			extensions: ['.ts'],
			tools: { eslint },
		}),
		['lint', '--all', '--warn'],
	);
	const invocations = recordedCmds(root, 'eslint-args.jsonl');
	assert.equal(invocations.length, 1);
	assert.equal(invocations[0].filter(a => a.endsWith('.ts')).length, 11);
	resetExitCode();
});

test('quality:all reports duplicate imports read-only and consolidates them idempotently in autofix mode', () => {
	const root = fixtureRoot('hygiene-import-dedup-cli-');
	const src = fixtureFile(
		root,
		'src/main.ts',
		`import type { RecordData } from './types';
import type { RecordData } from './types';
export type Result = RecordData;
`,
	);
	fixtureFile(root, 'src/types.ts', 'export type RecordData = { id: string };\n');
	fixtureFile(
		root,
		'quality.json',
		JSON.stringify({
			...createQualityCfg({
				root,
				sourceRoots: ['src'],
				extensions: ['.ts'],
				enabledChecks: {
					import: true,
					document: false,
					name: false,
					alias: false,
					forward: false,
					lint: false,
					knip: false,
					'dead-code': false,
					format: false,
					type: false,
					command: false,
					recommend: false,
					diff: false,
					security: false,
					'repeated-classes': false,
					'tailwind-canonical': false,
					'regex-dedup': false,
					'ui-patterns': false,
				},
			}),
			root: '.',
		}),
	);
	// hygiene-ignore single-use -- Keep the generated wrapper script path distinct from the Quality runner module before spawning it.
	const script = fixtureFile(
		root,
		'run-hygiene.mjs',
		`import { runQualityFromCfg } from ${JSON.stringify(new URL('../../dist/lib/runner.js', import.meta.url).href)};\nawait runQualityFromCfg(new URL('./quality.json', import.meta.url).pathname, process.argv.slice(2));\n`,
	);
	/**
	 * Runs the generated quality wrapper with the supplied CLI arguments.
	 *
	 * @param args Arguments passed through to the quality CLI.
	 *
	 * @return Spawn result containing the wrapper's status and captured output.
	 */
	const runQuality = (...args) =>
		spawnSync(process.execPath, [script, ...args], {
			cwd: root,
			encoding: 'utf8',
		});
	// hygiene-ignore single-use -- Keep original fixture text separate from the transformed source this test checks.
	const orig = readFileSync(src, 'utf8');
	const readOnly = runQuality('quality:all', '--all', '--warn', '--skip-commands', '--skip-recommendations');
	assert.equal(readOnly.status, 0, readOnly.stderr);
	assert.match(readOnly.stderr, /Duplicate named import/u);
	assert.equal(readFileSync(src, 'utf8'), orig);
	const fixedRun = runQuality('quality:all', '--all', '--skip-commands', '--skip-recommendations', '--fix');
	assert.equal(fixedRun.status, 0, fixedRun.stderr);
	const fixed = readFileSync(src, 'utf8');
	assert.equal((fixed.match(IMPORT_TYPE_RECORDDATA_FROM_TYPES_G_REGEX()) ?? []).length, 1);
	const repeatRun = runQuality('quality:all', '--all', '--skip-commands', '--skip-recommendations', '--fix');
	assert.equal(repeatRun.status, 0, repeatRun.stderr);
	assert.equal(readFileSync(src, 'utf8'), fixed);
});

test('full quality routes unused-variable findings through dead-code once and treats every finding as an error', () => {
	const root = fixtureRoot('hygiene-full-dead-code-coordination-');
	// hygiene-ignore single-use -- Keep the source fixture path visible as the input to this Quality check.
	const src = fixtureFile(root, 'src/main.ts', 'const value = create();\n');
	// hygiene-ignore single-use -- Keep the output marker path named so the test can verify where the subprocess wrote.
	const marker = join(root, 'eslint-args.jsonl');
	const cmdMarker = join(root, 'command-ran.txt');
	const testMarker = join(root, 'test-command-ran.txt');
	const outputEvents = [];
	// hygiene-ignore single-use -- Keep this ESLint stub executable path named so the Quality run targets the intended test linter.
	const eslint = fixtureFile(
		root,
		'bin/eslint.mjs',
		`#!/usr/bin/env node
import { appendFileSync } from 'node:fs';
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(marker)}, JSON.stringify(args) + '\\n');
if (args.includes('--format') && args.includes('json'))
  process.stdout.write(JSON.stringify([{ filePath: ${JSON.stringify(src)}, messages: [{ ruleId: 'unused-imports/no-unused-vars', line: 1, column: 7, message: "'value' is assigned a value but never used." }] }]));
`,
		0o755,
	);
	const cfg = createQualityCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
		tools: { eslint },
		qualityCommands: [
			{
				name: 'followup',
				command: process.execPath,
				args: ['-e', `require('node:fs').writeFileSync(${JSON.stringify(cmdMarker)}, 'ok')`],
			},
			{
				name: 'contract',
				command: process.execPath,
				args: ['-e', `require('node:fs').writeFileSync(${JSON.stringify(testMarker)}, 'ok'); process.stdout.write('test feedback\\n')`],
			},
		],
		enabledChecks: {
			document: false,
			format: false,
			import: false,
			command: true,
			name: false,
			forward: false,
			lint: true,
			knip: false,
			'dead-code': true,
			type: false,
			recommend: false,
			diff: false,
			alias: false,
			security: false,
			'repeated-classes': false,
			'regex-dedup': false,
			'ui-patterns': false,
		},
	});
	resetExitCode();
	const output = [];
	// hygiene-ignore single-use -- Snapshot console.error before replacing it so the test restores the original function.
	const origErr = console.error;
	// hygiene-ignore single-use -- Snapshot stderr.write before replacing it so cleanup restores the original writer.
	const origStderrWrite = process.stderr.write;
	console.error = (...parts) => {
		const line = parts.join(' ');
		output.push(line);
		outputEvents.push(line);
	};
	process.stderr.write = chunk => {
		outputEvents.push(chunk.toString());
		return true;
	};
	try {
		runQualityCli(cfg, ['quality', '--all', '--warn', '--skip-recommendations']);
		const invocations = recordedCmds(root, 'eslint-args.jsonl');
		assert.equal(invocations.filter(a => a.includes('--format') && a.includes('json')).length, 1);
		assert.ok(invocations.some(a => a.includes('--rule') && a.includes('unused-imports/no-unused-vars: off')));
		assert.equal(readFileSync(cmdMarker, 'utf8'), 'ok', 'configured commands still run after blocking manual findings');
		assert.equal(readFileSync(testMarker, 'utf8'), 'ok', 'selected test commands still run after blocking manual findings');
		assert.equal(fixtureText(root, 'src/main.ts'), 'const value = create();\n');
		assert.equal(process.exitCode, 1, 'manual findings fail quality by default');
		resetExitCode();
		runQualityCli(cfg, ['quality', '--all', '--warn', '--skip-recommendations']);
		assert.equal(process.exitCode, 1);
	} finally {
		console.error = origErr;
		process.stderr.write = origStderrWrite;
	}
	const outputText = output.join('\n');
	assert.match(outputText, /\[ERROR\] eslint\/unused-private-declaration/);
	assert.doesNotMatch(outputText, /\[WARNING\]/);
	assert.ok(outputText.indexOf('✗ Dead Code') < outputText.indexOf('[ERROR] eslint/unused-private-declaration'));
	assert.doesNotMatch(outputText, FINDINGS_SUMMARY_REGEX);
	assert.doesNotMatch(outputEvents.join(''), /(?:^|\n)\s*test feedback(?:\n|$)/u);
	assert.match(outputText, /✓ Contract/);
	assert.ok(outputEvents.findLastIndex(l => l.includes('✗ Dead Code')) < outputEvents.findLastIndex(l => l.includes('✓ Contract')));
	resetExitCode();
});

test('the fixing quality command inlines safe values without broad comment cleanup', () => {
	const root = fixtureRoot('hygiene-one-pass-');
	fixtureFile(
		root,
		'src/view.ts',
		`/** src/view.ts */
const value = 'ready';
void value;
CONFIG
//////////////////////////////////////////////////*/
`,
	);
	fixtureFile(root, 'src/untouched.ts', `/** src/untouched.ts */\nCONFIG\n//////////////////////////////////////////////////*/\n`);
	resetExitCode();
	runQualityCli(
		createQualityCfg({
			root,
			sourceRoots: ['src'],
			extensions: ['.ts'],
			enabledChecks: {
				document: false,
				format: false,
				import: false,
				name: false,
				forward: false,
				lint: false,
				knip: false,
				type: false,
				recommend: false,
				command: false,
				diff: false,
				alias: false,
				security: false,
				'repeated-classes': false,
				'regex-dedup': false,
				'ui-patterns': false,
			},
		}),
		['quality', '--all', '--skip-commands', '--skip-recommendations', '--fix'],
	);
	assert.match(fixtureText(root, 'src/view.ts'), /void \('ready'\)/);
	assert.match(fixtureText(root, 'src/view.ts'), CFG_10_REGEX);
	assert.match(fixtureText(root, 'src/untouched.ts'), CFG_10_REGEX);
	assert.match(fixtureText(root, 'src/untouched.ts'), /\*\* src\/untouched\.ts \*\//);
});

test('dead-code reports private unused functions and removes only the proven declaration', () => {
	const root = fixtureRoot('hygiene-dead-code-');
	const src = fixtureFile(root, 'src/main.ts', 'function unused() { return 1; }\nfunction used() { return 2; }\nconsole.log(used(), used());\n');
	// hygiene-ignore single-use -- Keep this ESLint stub executable path named so the Quality run targets the intended test linter.
	const eslint = fixtureFile(
		root,
		'bin/eslint-dead-code.mjs',
		`#!/usr/bin/env node
import { readFileSync } from 'node:fs';
const file = ${JSON.stringify(src)};
const text = readFileSync(file, 'utf8');
process.stdout.write(JSON.stringify([{ filePath: file, messages: text.includes('function unused') ? [{ ruleId: 'unused-imports/no-unused-vars', line: 1, column: 10 }] : [] }]));
`,
		0o755,
	);
	const cfg = createQualityCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
		tools: { eslint },
		enabledChecks: { knip: false },
	});
	resetExitCode();
	runQualityCli(cfg, ['dead-code', '--all', '--warn']);
	assert.equal(process.exitCode, 1);
	assert.match(readFileSync(src, 'utf8'), FN_UNUSED_REGEX);
	resetExitCode();
	runQualityCli(cfg, ['dead-code', '--all', '--fix']);
	assert.equal(process.exitCode, 0);
	assert.doesNotMatch(readFileSync(src, 'utf8'), FN_UNUSED_REGEX);
	assert.match(readFileSync(src, 'utf8'), /function used/);
});

test('dead-code scans the full scope once and applies same-file fixes before rescanning only changed files', () => {
	const root = fixtureRoot('hygiene-dead-code-sweep-');
	const src = fixtureFile(
		root,
		'src/main.ts',
		`function outer() {
  return nested();
}
function nested() { return 1; }
function spare() { return 2; }
`,
	);
	for (let idx = 0; idx < 10; idx += 1) fixtureFile(root, `src/other-${idx}.ts`, 'export {};\n');
	// hygiene-ignore single-use -- Keep the output marker path named so the test can verify where the subprocess wrote.
	const marker = join(root, 'eslint-files.jsonl');
	// hygiene-ignore single-use -- Keep this ESLint stub executable path named so the Quality run targets the intended test linter.
	const eslint = fixtureFile(
		root,
		'bin/eslint-dead-code-sweep.mjs',
		`#!/usr/bin/env node
import { appendFileSync, readFileSync } from 'node:fs';
const files = process.argv.slice(2).filter((arg) => arg.endsWith('.ts'));
appendFileSync(${JSON.stringify(marker)}, JSON.stringify(files) + '\\n');
process.stdout.write(JSON.stringify(files.map((filePath) => {
  const text = readFileSync(filePath, 'utf8');
  const lines = text.split('\\n');
  const names = text.includes('function outer')
    ? ['outer', 'spare']
    : text.includes('function nested') ? ['nested'] : [];
  return { filePath, messages: names.map((name) => ({
    ruleId: 'unused-imports/no-unused-vars',
    line: lines.findIndex((line) => line.includes('function ' + name)) + 1,
    column: 10,
  })) };
})));
`,
		0o755,
	);
	const progress = [];
	// hygiene-ignore single-use -- Snapshot stderr.write before replacing it so cleanup restores the original writer.
	const origStderrWrite = process.stderr.write;
	resetExitCode();
	process.stderr.write = chunk => {
		progress.push(String(chunk));
		return true;
	};
	try {
		runQualityCli(
			createQualityCfg({
				root,
				sourceRoots: ['src'],
				extensions: ['.ts'],
				tools: { eslint },
				enabledChecks: { knip: false },
			}),
			['dead-code', '--all', '--fix'],
		);
	} finally {
		process.stderr.write = origStderrWrite;
	}
	assert.equal(process.exitCode, 0);
	assert.doesNotMatch(fixtureText(root, 'src/main.ts'), /function (?:outer|nested|spare)/);
	const scans = fixtureText(root, 'eslint-files.jsonl')
		.trim()
		.split('\n')
		.map(l => JSON.parse(l));
	assert.equal(scans.length, 3, 'initial full scan plus two changed-file cascade scans');
	assert.equal(scans[0].length, 11, 'all configured files share one initial ESLint process');
	assert.deepEqual(scans[1], [src]);
	assert.deepEqual(scans[2], [src]);
	assert.equal((progress.join('').match(/Single-use declaration scan: \[[█░]*\] (?<!\d)0\/\d+/gu) ?? []).length, 1, `verification reuses the final single-use analysis: ${progress.join('')}`);
	resetExitCode();
});

test('dead-code runs only the configured unused-variable rule through the local flat-config API', t => {
	const workspaceModules = resolve(fileURLToPath(new URL('../../../../', import.meta.url)), 'config/node_modules');
	if (!existsSync(resolve(workspaceModules, 'eslint', 'package.json'))) throw new Error('The configured ESLint installation is required for this package test.');
	const root = fixtureRoot('hygiene-dead-code-focused-eslint-');
	fixtureFile(root, 'src/[main].js', 'const unused = 1;\n');
	fixtureFile(root, 'package.json', '{}\n');
	const marker = join(root, 'slow-rule-ran.txt');
	fixtureFile(
		root,
		'eslint.config.mjs',
		`import { appendFileSync } from 'node:fs';
const unusedRule = {
  meta: { type: 'problem', schema: [] },
  create(context) {
    return { VariableDeclarator(node) { context.report({ node: node.id, message: 'fixture unused variable' }); } };
  },
};
const slowRule = {
  meta: { type: 'problem', schema: [] },
  create() {
    appendFileSync(${JSON.stringify(marker)}, 'ran\\n');
    return {};
  },
};
export default [{
  plugins: {
    'unused-imports': { rules: { 'no-unused-vars': unusedRule } },
    fixture: { rules: { slow: slowRule } },
  },
  rules: { 'unused-imports/no-unused-vars': 'error', 'fixture/slow': 'error' },
}];
`,
	);
	symlinkSync(workspaceModules, join(root, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
	const msgs = [];
	t.mock.method(console, 'error', (...parts) => msgs.push(parts.join(' ')));
	resetExitCode();
	runQualityCli(
		createQualityCfg({
			root,
			sourceRoots: ['src'],
			extensions: ['.js'],
			enabledChecks: { knip: false },
		}),
		['dead-code', '--all', '--warn'],
	);
	assert.equal(process.exitCode, 1);
	assert.match(msgs.join('\n'), /eslint\/unused-private-declaration/);
	assert.equal(existsSync(marker), false, 'the unrelated expensive ESLint rule must not run');
	assert.equal(fixtureText(root, 'src/[main].js'), 'const unused = 1;\n');
	resetExitCode();
});

test('dead-code CLI fails read-only for safe single-use fixes, then inlines the primitive value', () => {
	const root = fixtureRoot('hygiene-dead-code-single-use-cli-');
	const src = fixtureFile(root, 'src/main.ts', "const label = 'ready';\nexport const result = label;\n");
	const alias = join(root, 'src/alias.ts');
	if (process.platform !== 'win32') symlinkSync('main.ts', alias);
	const origStats = lstatSync(src);
	// hygiene-ignore single-use -- Snapshot the source directory entries before the fixer rewrites a file.
	const origInventory = readdirSync(join(root, 'src')).sort();
	const origLink = process.platform === 'win32' ? undefined : readlinkSync(alias);
	const cfg = createQualityCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
		enabledChecks: { lint: false, knip: false },
	});
	// hygiene-ignore single-use -- Snapshot console.error before replacing it so the test restores the original function.
	const origErr = [console.error][0];
	const output = [];
	console.error = (...parts) => output.push(parts.join(' '));
	try {
		resetExitCode();
		runQualityCli(cfg, ['dead-code', '--all', '--warn']);
		assert.equal(process.exitCode, 1);
		assert.equal(readFileSync(src, 'utf8'), "const label = 'ready';\nexport const result = label;\n");
		const currStats = lstatSync(src);
		assert.equal(currStats.mode, origStats.mode, 'read-only mode preserves source permissions');
		assert.equal(currStats.mtimeMs, origStats.mtimeMs, 'read-only mode does not write and restore source files');
		assert.deepEqual(readdirSync(join(root, 'src')).sort(), origInventory, 'read-only mode preserves the source path inventory');
		if (origLink !== undefined) assert.equal(readlinkSync(alias), origLink, 'read-only mode preserves symlink targets');
		assert.match(output.join('\n'), /\[ERROR\] typescript\/single-use: src\/main\.ts:1 label/);
		assert.match(output.join('\n'), /Agent action: Run the canonical dead-code autofix/);
		output.length = 0;
		resetExitCode();
		runQualityCli(cfg, ['dead-code', '--all', '--fix']);
		assert.equal(process.exitCode, 0);
	} finally {
		console.error = origErr;
	}
	assert.doesNotMatch(readFileSync(src, 'utf8'), /const label/);
	assert.match(readFileSync(src, 'utf8'), /export const result = \('ready'\)/);
	resetExitCode();
});

test('full quality blocks on review-only single-use rewrites while safely fixing proven cases', () => {
	const root = fixtureRoot('hygiene-single-use-review-gate-');
	// hygiene-ignore single-use -- Keep the source fixture path visible as the input to this Quality check.
	const src = fixtureFile(
		root,
		'src/main.ts',
		"const direct = 1;\nexport const value = direct;\nexport async function readValue() { const result = await Promise.resolve('ready'); const label = 'ready'; return { result, label }; }\n",
	);
	const cfg = createQualityCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
		enabledChecks: {
			format: false,
			import: false,
			name: false,
			alias: false,
			forward: false,
			document: false,
			lint: false,
			knip: false,
			'dead-code': true,
			type: false,
			recommend: false,
			command: false,
			diff: false,
			github: false,
		},
	});
	// hygiene-ignore single-use -- Snapshot console.error before replacing it so the test restores the original function.
	const origErr = console.error;
	// hygiene-ignore single-use -- Snapshot console.info before replacing it so cleanup restores the original logger.
	const origInfo = console.info;
	const errs = [];
	const info = [];
	console.error = (...parts) => errs.push(parts.join(' '));
	console.info = (...parts) => info.push(parts.join(' '));
	try {
		resetExitCode();
		runQualityCli(cfg, ['quality', '--all', '--fix', '--skip-commands', '--skip-recommendations']);
		assert.equal(process.exitCode, 1);
		assert.match(errs.join('\n'), /\[ERROR\] typescript\/single-use: src\/main\.ts/);
		assert.doesNotMatch(info.join('\n'), /non-blocking inlining suggestions/);
		assert.doesNotMatch(readFileSync(src, 'utf8'), /const direct = 1/);
		resetExitCode();
		runQualityCli(cfg, ['dead-code', '--all', '--warn']);
		assert.equal(process.exitCode, 1);
		assert.match(errs.join('\n'), /\[ERROR\] typescript\/single-use: src\/main\.ts/);
	} finally {
		console.error = origErr;
		console.info = origInfo;
	}
	resetExitCode();
});

test('full quality formats files changed by safe dead-code rewrites before verification', () => {
	const root = fixtureRoot('hygiene-dead-code-final-format-');
	fixtureFile(root, 'node_modules/playwright-core/package.json', JSON.stringify({ name: 'playwright-core', types: 'types.d.ts' }));
	fixtureFile(
		root,
		'node_modules/playwright-core/types.d.ts',
		`export interface Locator {
  getByRole(role: string, options?: { name?: string | RegExp }): Locator;
  click(): Promise<void>;
}
export interface Page extends Locator {}
`,
	);
	const src = fixtureFile(
		root,
		'src/main.ts',
		`import type { Page } from 'playwright-core';
async function inspect(page: Page) {
  const saveButton = page.getByRole('button', { name: 'Save' });
  await saveButton.click();
}
`,
	);
	const cfg = createQualityCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
		tools: {
			prettier: fileURLToPath(new URL('../../../../config/node_modules/.bin/prettier', import.meta.url)),
		},
		enabledChecks: {
			import: false,
			name: false,
			alias: false,
			forward: false,
			document: false,
			lint: false,
			knip: false,
			'dead-code': true,
			type: false,
			recommend: false,
			command: false,
			diff: false,
			github: false,
		},
	});
	resetExitCode();
	runQualityCli(cfg, ['quality', '--all', '--safe-fix', '--skip-commands', '--skip-recommendations']);
	assert.equal(process.exitCode, 0);
	assert.doesNotMatch(readFileSync(src, 'utf8'), /const saveButton/u);
	assert.match(readFileSync(src, 'utf8'), /await .*getByRole/u);
	resetExitCode();
	runQualityCli(cfg, ['quality', '--all', '--warn', '--skip-commands', '--skip-recommendations']);
	assert.equal(process.exitCode, 0);
	resetExitCode();
});

test('dead-code warn preview copies formatter and browser-test configs before comparing Knip findings', () => {
	const root = fixtureRoot('hygiene-dead-code-preview-config-');
	fixtureFile(root, 'src/main.ts', 'export const value = 1;\n');
	fixtureFile(root, 'tests/dashboard.spec.ts', "import './utils/reporter';\n");
	// hygiene-ignore single-use -- Keep the reporter fixture path distinct from the config files that import it.
	const reporter = fixtureFile(root, 'tests/utils/reporter.ts', 'export const reporter = true;\n');
	// hygiene-ignore single-use -- Keep the package manifest fixture path for the Knip preview-copy assertion.
	const packageJson = fixtureFile(root, 'package.json', JSON.stringify({ devDependencies: { 'prettier-plugin-astro': '1.0.0' } }));
	// hygiene-ignore single-use -- Keep the Prettier config fixture path for the preview-copy assertion.
	const prettierCfg = fixtureFile(root, '.prettierrc.mjs', "import 'prettier-plugin-astro';\nexport default {};\n");
	// hygiene-ignore single-use -- Keep the Playwright config fixture path for the preview-copy assertion.
	const playwrightCfg = fixtureFile(root, 'playwright.config.ts', "import './tests/utils/reporter';\nexport default {};\n");
	// hygiene-ignore single-use -- Keep this Knip stub executable path named so the Quality run targets the intended test analyzer.
	const knip = fixtureFile(
		root,
		'bin/knip',
		`#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { join } from 'node:path';
const issues = [];
if (!existsSync(join(process.cwd(), '.prettierrc.mjs'))) issues.push({ file: 'package.json', devDependencies: [{ name: 'prettier-plugin-astro' }] });
if (!existsSync(join(process.cwd(), 'playwright.config.ts'))) issues.push({ file: 'tests/utils/reporter.ts', files: [{ name: 'tests/utils/reporter.ts' }] });
process.stdout.write(JSON.stringify({ issues }));
if (issues.length) process.exitCode = 1;
`,
		0o755,
	);
	const origPath = process.env.PATH;
	// hygiene-ignore single-use -- Snapshot console.error before replacing it so the test restores the original function.
	const origErr = [console.error][0];
	const output = [];
	process.env.PATH = `${join(root, 'bin')}${process.platform === 'win32' ? ';' : ':'}${origPath ?? ''}`;
	console.error = (...parts) => output.push(parts.join(' '));
	try {
		resetExitCode();
		runQualityCli(
			createQualityCfg({
				root,
				sourceRoots: ['src', 'tests'],
				extensions: ['.ts'],
				tools: { knip: 'knip' },
				enabledChecks: { lint: false },
			}),
			['dead-code', '--all', '--warn'],
		);
		assert.equal(process.exitCode, 0, `a complete read-only preview should have no findings:\n${output.join('\n')}`);
		assert.match(output.join('\n'), /no findings remain/);
		assert.doesNotMatch(output.join('\n'), /knip\/(?:files|devDependencies)/);
		assert.deepEqual(
			[readFileSync(packageJson, 'utf8'), readFileSync(prettierCfg, 'utf8'), readFileSync(playwrightCfg, 'utf8'), readFileSync(reporter, 'utf8')],
			[
				JSON.stringify({
					devDependencies: { 'prettier-plugin-astro': '1.0.0' },
				}),
				"import 'prettier-plugin-astro';\nexport default {};\n",
				"import './tests/utils/reporter';\nexport default {};\n",
				'export const reporter = true;\n',
			],
		);
	} finally {
		console.error = origErr;
		if (origPath === undefined) delete process.env.PATH;
		else process.env.PATH = origPath;
		resetExitCode();
	}
	assert.ok(existsSync(knip));
});

test('dead-code CLI reports detached TSDoc as a read-only error', () => {
	const root = fixtureRoot('hygiene-dead-code-tsdoc-cli-');
	const src = fixtureFile(root, 'src/main.ts', '/** Documentation for a removed helper. */\n');
	// hygiene-ignore single-use -- Keep original fixture text separate from the transformed source this test checks.
	const orig = readFileSync(src, 'utf8');
	// hygiene-ignore single-use -- Snapshot console.error before replacing it so the test restores the original function.
	const origErr = [console.error][0];
	const output = [];
	console.error = (...parts) => output.push(parts.join(' '));
	try {
		resetExitCode();
		runQualityCli(
			createQualityCfg({
				root,
				sourceRoots: ['src'],
				extensions: ['.ts'],
				enabledChecks: { lint: false, knip: false },
			}),
			['dead-code', '--all', '--warn'],
		);
	} finally {
		console.error = origErr;
	}
	assert.equal(process.exitCode, 1, 'detached documentation is an error');
	assert.equal(readFileSync(src, 'utf8'), orig, '--warn must not edit the source');
	assert.match(output.join('\n'), /\[ERROR\] tsdoc\/detached: src\/main\.ts:1/);
	assert.match(output.join('\n'), AUTOFIX_NOT_SAFE_OR_NOT_SUPPORTED_REGEX);
	assert.match(output.join('\n'), /Agent action: Attach this TSDoc to the declaration it describes/);
	resetExitCode();
});

test('dead-code removes unused private type declarations with their attached TSDoc', () => {
	const root = fixtureRoot('hygiene-dead-code-types-');
	// hygiene-ignore single-use -- Keep the source fixture path visible as the input to this Quality check.
	const src = fixtureFile(
		root,
		'src/main.ts',
		`/** Obsolete private shape. */\ntype UnusedShape = { ok: boolean };\ninterface AlsoUnused { id: string; }\nexport type PublicShape = string;\nconst first: PublicShape = 'one';\nconst second: PublicShape = 'two';\nvoid [first, second];\n`,
	);
	// hygiene-ignore single-use -- Keep this ESLint stub executable path named so the Quality run targets the intended test linter.
	const eslint = fixtureFile(
		root,
		'bin/eslint-dead-code-types.mjs',
		`#!/usr/bin/env node
import { readFileSync } from 'node:fs';
const file = ${JSON.stringify(src)};
const text = readFileSync(file, 'utf8');
const locate = name => { const offset = text.indexOf(name); const before = text.slice(0, offset).split('\\n'); return { line: before.length, column: before.at(-1).length + 1 }; };
const messages = ['UnusedShape', 'AlsoUnused'].flatMap(name => text.includes(name) ? [{ ruleId: 'unused-imports/no-unused-vars', ...locate(name), message: name + ' is never used' }] : []);
process.stdout.write(JSON.stringify([{ filePath: file, messages }]));
`,
		0o755,
	);
	resetExitCode();
	runQualityCli(
		createQualityCfg({
			root,
			sourceRoots: ['src'],
			extensions: ['.ts'],
			tools: { eslint },
			enabledChecks: { knip: false },
		}),
		['dead-code', '--all', '--fix'],
	);
	assert.equal(process.exitCode, 0);
	const updated = fixtureText(root, 'src/main.ts');
	assert.doesNotMatch(updated, /UnusedShape|AlsoUnused|Obsolete private shape/);
	assert.match(updated, /export type PublicShape/);
	assert.match(updated, /void \[/);
});

test('dead-code removes inert unused values and reports effectful initializers as errors', () => {
	const root = fixtureRoot('hygiene-dead-code-variables-');
	// hygiene-ignore single-use -- Keep the source fixture path visible as the input to this Quality check.
	const src = fixtureFile(root, 'src/main.ts', 'const unusedArrow = () => 1;\nconst unusedData = { count: 1 };\nconst keep = sideEffect();\n');
	// hygiene-ignore single-use -- Keep this ESLint stub executable path named so the Quality run targets the intended test linter.
	const eslint = fixtureFile(
		root,
		'bin/eslint-dead-code-variables.mjs',
		`#!/usr/bin/env node
import { readFileSync } from 'node:fs';
const file = ${JSON.stringify(src)};
const source = readFileSync(file, 'utf8');
const names = ['unusedArrow', 'unusedData', 'keep'];
const messages = names.flatMap(name => {
	const offset = source.indexOf(name);
	if (offset < 0) return [];
	const prefix = source.slice(0, offset).split('\\n');
	return [{ ruleId: 'unused-imports/no-unused-vars', line: prefix.length, column: prefix.at(-1).length + 1, message: "'" + name + "' is defined but never used" }];
});
process.stdout.write(JSON.stringify([{ filePath: file, messages }]));
`,
		0o755,
	);
	resetExitCode();
	const output = [];
	// hygiene-ignore single-use -- Snapshot console.error before replacing it so the test restores the original function.
	const origErr = [console.error][0];
	console.error = (...parts) => output.push(parts.join(' '));
	try {
		runQualityCli(
			createQualityCfg({
				root,
				sourceRoots: ['src'],
				extensions: ['.ts'],
				tools: { eslint },
				enabledChecks: { knip: false },
			}),
			['dead-code', '--all', '--fix'],
		);
	} finally {
		console.error = origErr;
	}
	assert.equal(process.exitCode, 1, 'manual findings block quality');
	assert.doesNotMatch(fixtureText(root, 'src/main.ts'), /unusedArrow|unusedData/);
	assert.match(fixtureText(root, 'src/main.ts'), /const keep = sideEffect\(\)/);
	assert.match(output.join('\n'), /Agent action: Inspect the declaration and its initializer/);
	assert.match(output.join('\n'), /preserve observable effects/);
});

test('dead-code never removes an exported function because one nested callback parameter is unused', () => {
	const root = fixtureRoot('hygiene-dead-code-nested-unused-');
	const src = fixtureFile(root, 'src/main.ts', `export function keepRoute() {\n\treturn [1].map((unused) => 'kept');\n}\n`);
	// hygiene-ignore single-use -- Keep this ESLint stub executable path named so the Quality run targets the intended test linter.
	const eslint = fixtureFile(
		root,
		'bin/eslint-nested-unused.mjs',
		`#!/usr/bin/env node
import { readFileSync } from 'node:fs';
const file = ${JSON.stringify(src)};
const text = readFileSync(file, 'utf8');
const offset = text.indexOf('unused');
const before = text.slice(0, offset).split('\\n');
process.stdout.write(JSON.stringify([{ filePath: file, messages: offset < 0 ? [] : [{ ruleId: 'unused-imports/no-unused-vars', line: before.length, column: before.at(-1).length + 1, message: "'unused' is defined but never used" }] }]));
`,
		0o755,
	);
	resetExitCode();
	const output = [];
	// hygiene-ignore single-use -- Snapshot console.error before replacing it so the test restores the original function.
	const origErr = [console.error][0];
	console.error = (...parts) => output.push(parts.join(' '));
	try {
		runQualityCli(
			createQualityCfg({
				root,
				sourceRoots: ['src'],
				extensions: ['.ts'],
				tools: { eslint },
				enabledChecks: { knip: false },
			}),
			['dead-code', '--all', '--fix'],
		);
	} finally {
		console.error = origErr;
	}
	assert.equal(process.exitCode, 1, 'a nested binding is an error');
	assert.match(readFileSync(src, 'utf8'), /export function keepRoute/);
	assert.match(readFileSync(src, 'utf8'), /\.map\(\(unused\)/);
	assert.match(output.join('\\n'), /preserve its enclosing function/);
	resetExitCode();
});

test('dead-code preserves declarations exposed through a local export list', () => {
	const root = fixtureRoot('hygiene-dead-code-export-list-');
	const src = fixtureFile(
		root,
		'src/records.ts',
		`function deepClone(value: unknown) { return value; }\nfunction coerceRecs(value: unknown) { return deepClone(value); }\nfunction privateHelper() { return true; }\nexport { deepClone };\n`,
	);
	const eslint = fixtureFile(
		root,
		'bin/eslint-export-list.mjs',
		`#!/usr/bin/env node
import { readFileSync } from 'node:fs';
const file = ${JSON.stringify(src)};
const text = readFileSync(file, 'utf8');
const names = ['deepClone', 'privateHelper'];
const messages = names.flatMap(name => {
		const offset = text.indexOf(name);
		if (offset < 0) return [];
		const before = text.slice(0, offset).split('\\n');
		return [{ ruleId: 'unused-imports/no-unused-vars', line: before.length, column: before.at(-1).length + 1, message: name + ' is unused' }];
});
process.stdout.write(JSON.stringify([{ filePath: file, messages }]));
`,
		0o755,
	);
	assert.ok(src && eslint, 'the fixture paths are available to the detector stub');
	resetExitCode();
	runQualityCli(
		createQualityCfg({
			root,
			sourceRoots: ['src'],
			extensions: ['.ts'],
			tools: { eslint },
			enabledChecks: { knip: false },
		}),
		['dead-code', '--all', '--fix'],
	);
	assert.equal(process.exitCode, 1, 'the preserved public declaration remains a reported finding');
	assert.match(fixtureText(root, 'src/records.ts'), /function deepClone/);
	assert.match(fixtureText(root, 'src/records.ts'), /return deepClone\(value\)/);
	assert.doesNotMatch(fixtureText(root, 'src/records.ts'), /function privateHelper/);
	resetExitCode();
});

test('dead-code fails closed when ESLint returns malformed detector output', () => {
	const root = fixtureRoot('hygiene-dead-code-malformed-');
	// hygiene-ignore single-use -- Keep the source fixture path visible as the input to this Quality check.
	const src = fixtureFile(root, 'src/main.ts', 'const unused = 1;\n');
	// hygiene-ignore single-use -- Keep this ESLint stub executable path named so the Quality run targets the intended test linter.
	const eslint = fixtureFile(root, 'bin/eslint-malformed.mjs', `#!/usr/bin/env node\nprocess.stdout.write('{');\n`, 0o755);
	assert.throws(
		() =>
			runQualityCli(
				createQualityCfg({
					root,
					sourceRoots: ['src'],
					extensions: ['.ts'],
					tools: { eslint },
					enabledChecks: { knip: false },
				}),
				['dead-code', '--all', '--warn'],
			),
		/invalid JSON/,
	);
	assert.equal(readFileSync(src, 'utf8'), 'const unused = 1;\n');
});

test('dead-code accepts complete ESLint reports larger than the default subprocess buffer', () => {
	const root = fixtureRoot('hygiene-dead-code-large-report-');
	fixtureFile(root, 'src/main.ts', 'export {};\n');
	// hygiene-ignore single-use -- Keep this ESLint stub executable path named so the Quality run targets the intended test linter.
	const eslint = fixtureFile(
		root,
		'bin/eslint-large-report.mjs',
		`#!/usr/bin/env node
const messages = Array.from({ length: 24000 }, () => ({ ruleId: 'other', line: 1, column: 1, message: 'x'.repeat(64) }));
process.stdout.write(JSON.stringify([{ filePath: ${JSON.stringify(`${root}/src/main.ts`)}, messages }]));
`,
		0o755,
	);
	resetExitCode();
	runQualityCli(
		createQualityCfg({
			root,
			sourceRoots: ['src'],
			extensions: ['.ts'],
			tools: { eslint },
			enabledChecks: { knip: false },
		}),
		['dead-code', '--all', '--warn'],
	);
	assert.equal(process.exitCode, 0);
	assert.equal(fixtureText(root, 'src/main.ts'), 'export {};\n');
});

test('dead-code retains private Knip exports beside named framework entry exports', () => {
	const root = fixtureRoot('hygiene-knip-framework-');
	fixtureFile(root, 'src/pages/api/report.ts', 'export const GET = () => 1;\nexport const extra = 2;\n');
	// hygiene-ignore single-use -- Keep this Knip stub executable path named so the Quality run targets the intended test analyzer.
	const knip = fixtureFile(
		root,
		'bin/knip.mjs',
		`#!/usr/bin/env node\nprocess.stdout.write(JSON.stringify({ issues: [{ file: 'src/pages/api/report.ts', exports: [{ name: 'GET', line: 1 }, { name: 'extra', line: 2 }] }] }));\nprocess.exitCode = 1;\n`,
		0o755,
	);
	const cfg = createQualityCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
		tools: { knip },
		enabledChecks: { lint: false },
		frameworkEntryExports: { 'src/pages/**/*.ts': ['GET'] },
	});
	resetExitCode();
	runQualityCli(cfg, ['dead-code', '--warn']);
	assert.equal(process.exitCode, 1);
	assert.match(fixtureText(root, 'src/pages/api/report.ts'), EXPORT_CONST_EXTRA_REGEX);
	fixtureFile(root, 'src/pages/api/report.ts', 'export const GET = () => 1;\n');
	fixtureFile(
		root,
		'bin/knip.mjs',
		`#!/usr/bin/env node\nprocess.stdout.write(JSON.stringify({ issues: [{ file: 'src/pages/api/report.ts', exports: [{ name: 'GET', line: 1 }] }] }));\nprocess.exitCode = 1;\n`,
		0o755,
	);
	resetExitCode();
	runQualityCli(cfg, ['dead-code', '--warn']);
	assert.equal(process.exitCode, 0);
});

test('dead-code reports a contradictory Knip result as an error', () => {
	const root = fixtureRoot('hygiene-knip-import-consumer-');
	// hygiene-ignore single-use -- Keep the exported owner-module path distinct from its consumer fixtures.
	const owner = fixtureFile(root, 'src/auth.ts', `export function createClient() { return 'ready'; }\n`);
	// hygiene-ignore single-use -- Keep the consumer module fixture path distinct from its exported owner module.
	const consumer = fixtureFile(root, 'src/consumer.ts', `import { createClient as makeClient } from './auth';\nexport const result = makeClient();\n`);
	// hygiene-ignore single-use -- Keep the namespace-import consumer path distinct from the direct-import consumer.
	const namespaceConsumer = fixtureFile(root, 'src/namespace-consumer.ts', `import * as Auth from './auth';\nexport const namespaceResult = Auth.createClient();\n`);
	// hygiene-ignore single-use -- Keep this Knip stub executable path named so the Quality run targets the intended test analyzer.
	const knip = fixtureFile(
		root,
		'bin/knip-used-export.mjs',
		`#!/usr/bin/env node\nprocess.stdout.write(JSON.stringify({ issues: [{ file: 'src/auth.ts', exports: [{ name: 'createClient', line: 1 }] }] }));\nprocess.exitCode = 1;\n`,
		0o755,
	);
	resetExitCode();
	runQualityCli(
		createQualityCfg({
			root,
			sourceRoots: ['src'],
			extensions: ['.ts'],
			tools: { knip },
			enabledChecks: { lint: false },
		}),
		['dead-code', '--all', '--fix'],
	);
	assert.equal(process.exitCode, 1, 'a detector disagreement is an error');
	assert.match(fixtureText(root, 'src/auth.ts'), EXPORT_FN_CREATECLIENT_REGEX);
	assert.match(fixtureText(root, 'src/consumer.ts'), /makeClient\(\)/);
	assert.match(fixtureText(root, 'src/namespace-consumer.ts'), /Auth\.createClient\(\)/);
	assert.equal(readFileSync(owner, 'utf8'), `export function createClient() { return 'ready'; }\n`);
	assert.equal(readFileSync(consumer, 'utf8'), `import { createClient as makeClient } from './auth';\nexport const result = makeClient();\n`);
	assert.equal(readFileSync(namespaceConsumer, 'utf8'), `import * as Auth from './auth';\nexport const namespaceResult = Auth.createClient();\n`);
	resetExitCode();
});

test('dead-code preserves exports consumed by aliased TypeScript import types', () => {
	const root = fixtureRoot('hygiene-knip-import-type-consumer-');
	// hygiene-ignore single-use -- Keep the exported owner-module path distinct from its consumer fixtures.
	const owner = fixtureFile(root, 'src/sanity.types.ts', `/** Generated type inventory. */\nexport type WorkshopCalendarRows = Array<{ start: string }>;\n`);
	fixtureFile(root, 'src/actions.ts', `export type WorkshopCalendarSrc = import('@/sanity.types').WorkshopCalendarRows[number];\n`);
	// hygiene-ignore single-use -- Keep this Knip stub executable path named so the Quality run targets the intended test analyzer.
	const knip = fixtureFile(
		root,
		'bin/knip-import-type.mjs',
		`#!/usr/bin/env node\nprocess.stdout.write(JSON.stringify({ issues: [{ file: 'src/sanity.types.ts', types: [{ name: 'WorkshopCalendarRows', line: 2 }] }] }));\nprocess.exitCode = 1;\n`,
		0o755,
	);
	resetExitCode();
	runQualityCli(
		createQualityCfg({
			root,
			sourceRoots: ['src'],
			extensions: ['.ts'],
			aliases: { '@/': 'src/' },
			tools: { knip },
			enabledChecks: { lint: false },
		}),
		['dead-code', '--all', '--fix'],
	);
	assert.equal(process.exitCode, 1);
	assert.equal(readFileSync(owner, 'utf8'), `/** Generated type inventory. */\nexport type WorkshopCalendarRows = Array<{ start: string }>;\n`);
	resetExitCode();
});

test('dead-code warn reports manual findings with explicit autofix status and makes no source edits', () => {
	const root = fixtureRoot('hygiene-dead-code-warn-manual-');
	const src = fixtureFile(root, 'src/main.ts', 'export const Client = 1;\n');
	const consumer = fixtureFile(root, 'src/use.ts', "import { Client } from './main';\nvoid [Client, Client];\n");
	// hygiene-ignore single-use -- Keep this Knip stub executable path named so the Quality run targets the intended test analyzer.
	const knip = fixtureFile(
		root,
		'bin/knip.mjs',
		`#!/usr/bin/env node\nprocess.stdout.write(JSON.stringify({ issues: [{ file: 'src/main.ts', exports: [{ name: 'Client', line: 1 }] }] }));\nprocess.exitCode = 1;\n`,
		0o755,
	);
	const cfg = createQualityCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
		tools: { knip },
		enabledChecks: { lint: false },
	});
	// hygiene-ignore single-use -- Keep original fixture text separate from the transformed source this test checks.
	const orig = [readFileSync(src, 'utf8'), readFileSync(consumer, 'utf8')];
	const output = [];
	const origErr = [console.error][0];
	console.error = (...parts) => output.push(parts.join(' '));
	try {
		resetExitCode();
		runQualityCli(cfg, ['dead-code', '--all', '--warn']);
	} finally {
		console.error = origErr;
	}
	assert.equal(process.exitCode, 1, `manual findings fail by default even in read-only mode:\n${output.join('\n')}`);
	assert.deepEqual([readFileSync(src, 'utf8'), readFileSync(consumer, 'utf8')], orig);
	assert.match(output.join('\n'), ERR_KNIP_EXPORTS_SRC_MAIN_TS_1_CLIENT_REGEX);
	assert.match(output.join('\n'), AUTOFIX_NOT_SAFE_OR_NOT_SUPPORTED_REGEX);
	assert.match(output.join('\n'), /Agent action: Reconcile the reported consumer/);
	output.length = 0;
	console.error = (...parts) => output.push(parts.join(' '));
	try {
		resetExitCode();
		runQualityCli(cfg, ['dead-code', '--all', '--warn']);
	} finally {
		console.error = origErr;
	}
	assert.equal(process.exitCode, 1, `manual findings always fail quality:\n${output.join('\n')}`);
	assert.match(output.join('\n'), ERR_KNIP_EXPORTS_SRC_MAIN_TS_1_CLIENT_REGEX);
	resetExitCode();
});

test('dead-code reports Astro-consumed exports when Knip disagrees without modifying them', () => {
	const root = fixtureRoot('hygiene-knip-astro-consumer-');
	// hygiene-ignore single-use -- Keep the exported owner-module path distinct from its consumer fixtures.
	const owner = fixtureFile(root, 'src/widget.tsx', `export function Widget() { return null; }\n`);
	// hygiene-ignore single-use -- Keep the Astro page fixture path distinct from the module it imports.
	const astroPage = fixtureFile(root, 'src/page.astro', `---\nimport { Widget as PageWidget } from './widget';\n---\n<PageWidget />\n`);
	// hygiene-ignore single-use -- Keep this Knip stub executable path named so the Quality run targets the intended test analyzer.
	const knip = fixtureFile(
		root,
		'bin/knip-astro-used-export.mjs',
		`#!/usr/bin/env node\nprocess.stdout.write(JSON.stringify({ issues: [{ file: 'src/widget.tsx', exports: [{ name: 'Widget', line: 1 }] }] }));\nprocess.exitCode = 1;\n`,
		0o755,
	);
	resetExitCode();
	runQualityCli(
		createQualityCfg({
			root,
			sourceRoots: ['src'],
			extensions: ['.tsx', '.astro'],
			tools: { knip },
			enabledChecks: { lint: false },
		}),
		['dead-code', '--all', '--fix'],
	);
	assert.equal(process.exitCode, 1, 'a detector disagreement is an error');
	assert.equal(readFileSync(owner, 'utf8'), `export function Widget() { return null; }\n`);
	assert.equal(readFileSync(astroPage, 'utf8'), `---\nimport { Widget as PageWidget } from './widget';\n---\n<PageWidget />\n`);
	resetExitCode();
});

test('read-only dead-code preview copies shared support modules outside configured source roots', () => {
	const root = fixtureRoot('hygiene-preview-shared-support-');
	fixtureFile(root, 'src/main.ts', `import '../shared/regex.mjs';\nexport const value = 1;\n`);
	fixtureFile(root, 'shared/regex.mjs', 'export const pattern = /value/;\n');
	fixtureFile(
		root,
		'node_modules/.bin/eslint',
		`#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { join } from 'node:path';
if (!existsSync(join(process.cwd(), 'shared/regex.mjs'))) {
  process.stderr.write('preview omitted shared/regex.mjs');
  process.exit(2);
}
const files = process.argv.slice(2).filter((arg) => arg.endsWith('.ts'));
process.stdout.write(JSON.stringify(files.map((filePath) => ({ filePath, messages: [] }))));
`,
		0o755,
	);
	resetExitCode();
	runQualityCli(
		createQualityCfg({
			root,
			sourceRoots: ['src'],
			extensions: ['.ts', '.mjs'],
			tools: { eslint: 'eslint' },
			enabledChecks: { knip: false },
		}),
		['dead-code', '--all', '--warn'],
	);
	assert.equal(process.exitCode, 0);
	resetExitCode();
});

test('dead-code reports an exported ESLint location as manual after Knip rewrites its sibling export', () => {
	const root = fixtureRoot('hygiene-knip-eslint-file-boundary-');
	const src = fixtureFile(root, 'src/auth.ts', `export function createClient() { return 'ready'; }\nexport const extra = 1;\n`);
	// hygiene-ignore single-use -- Keep this Knip stub executable path named so the Quality run targets the intended test analyzer.
	const knip = fixtureFile(
		root,
		'bin/knip-file-boundary.mjs',
		`#!/usr/bin/env node
import { readFileSync } from 'node:fs';
const src = readFileSync(${JSON.stringify(src)}, 'utf8');
const issues = src.includes('export const extra') ? [{ file: 'src/auth.ts', exports: [{ name: 'extra', line: 2 }] }] : [];
process.stdout.write(JSON.stringify({ issues }));
if (issues.length) process.exitCode = 1;
`,
		0o755,
	);
	// hygiene-ignore single-use -- Keep this ESLint stub executable path named so the Quality run targets the intended test linter.
	const eslint = fixtureFile(
		root,
		'bin/eslint-file-boundary.mjs',
		`#!/usr/bin/env node
process.stdout.write(JSON.stringify([{ filePath: ${JSON.stringify(src)}, messages: [{ ruleId: 'unused-imports/no-unused-vars', line: 1, column: 17, message: 'unused declaration' }] }]));
`,
		0o755,
	);
	resetExitCode();
	runQualityCli(
		createQualityCfg({
			root,
			sourceRoots: ['src'],
			extensions: ['.ts'],
			tools: { knip, eslint },
		}),
		['dead-code', '--all', '--fix'],
	);
	assert.equal(process.exitCode, 1, 'the unsupported ESLint location is an error');
	assert.match(fixtureText(root, 'src/auth.ts'), EXPORT_FN_CREATECLIENT_REGEX);
	assert.match(fixtureText(root, 'src/auth.ts'), /const extra = 1/);
	assert.doesNotMatch(fixtureText(root, 'src/auth.ts'), EXPORT_CONST_EXTRA_REGEX);
	resetExitCode();
});

test('dead-code safe fixes remove an unused declaration and its now-empty section fence', () => {
	const root = fixtureRoot('hygiene-empty-section-fix-');
	const src = fixtureFile(root, 'src/main.ts', '/*//////////////////////////////////////////////////\nCONFIG\n//////////////////////////////////////////////////*/\nfunction unused() { return 1; }\n');
	const knip = fixtureFile(root, 'bin/knip-empty-section.mjs', '#!/usr/bin/env node\nprocess.stdout.write(JSON.stringify({ issues: [] }));\n', 0o755);
	const eslint = fixtureFile(
		root,
		'bin/eslint-empty-section.mjs',
		`#!/usr/bin/env node
import { readFileSync } from 'node:fs';
const source = readFileSync(${JSON.stringify(src)}, 'utf8');
process.stdout.write(JSON.stringify(source.includes('function unused') ? [{ filePath: ${JSON.stringify(src)}, messages: [{ ruleId: 'unused-imports/no-unused-vars', line: 4, column: 10, message: 'unused declaration' }] }] : [{ filePath: ${JSON.stringify(src)}, messages: [] }]));
`,
		0o755,
	);
	resetExitCode();
	runQualityCli(
		createQualityCfg({
			root,
			sourceRoots: ['src'],
			extensions: ['.ts'],
			tools: { knip, eslint },
		}),
		['dead-code', '--all', '--fix'],
	);
	assert.equal(process.exitCode, 0);
	assert.equal(fixtureText(root, 'src/main.ts'), '');
	resetExitCode();
	runQualityCli(
		createQualityCfg({
			root,
			sourceRoots: ['src'],
			extensions: ['.ts'],
			tools: { knip, eslint },
		}),
		['documentation'],
	);
	assert.equal(process.exitCode, 0);
	resetExitCode();
});

test('dead-code passes a discovered TypeScript flat ESLint config explicitly', () => {
	const root = fixtureRoot('hygiene-eslint-flat-config-');
	// hygiene-ignore single-use -- Keep the source fixture path visible as the input to this Quality check.
	const src = fixtureFile(root, 'src/main.ts', 'export const value = 1;\n');
	// hygiene-ignore single-use -- Keep the discovered ESLint config path for the command-argument assertion.
	const cfg = fixtureFile(root, 'eslint.config.ts', 'export default [];\n');
	// hygiene-ignore single-use -- Keep this ESLint stub executable path named so the Quality run targets the intended test linter.
	const eslint = fixtureFile(
		root,
		'bin/eslint-config-recorder.mjs',
		`#!/usr/bin/env node
import { appendFileSync } from 'node:fs';
appendFileSync(${JSON.stringify(join(root, 'eslint-args.jsonl'))}, JSON.stringify(process.argv.slice(2)) + '\\n');
const files = process.argv.slice(2).filter((arg) => arg.endsWith('.ts') && !arg.includes('eslint.config.ts'));
process.stdout.write(JSON.stringify(files.map((filePath) => ({ filePath, messages: [] }))));
`,
		0o755,
	);
	resetExitCode();
	runQualityCli(
		createQualityCfg({
			root,
			sourceRoots: ['src'],
			extensions: ['.ts'],
			tools: { eslint },
			enabledChecks: { knip: false },
		}),
		['dead-code', '--all', '--warn'],
	);
	assert.equal(process.exitCode, 0);
	const args = JSON.parse(fixtureText(root, 'eslint-args.jsonl').trim());
	assert.deepEqual(args.slice(0, 4), ['--format', 'json', '--no-ignore', '--config']);
	assert.equal(args[4], cfg);
	assert.ok(args.includes(src));
	resetExitCode();
});

test('dead-code preserves Astro frontmatter consumers resolved through configured TypeScript aliases', () => {
	const root = fixtureRoot('hygiene-knip-astro-alias-consumer-');
	// hygiene-ignore single-use -- Keep the exported owner-module path distinct from its consumer fixtures.
	const owner = fixtureFile(root, 'astro/src/lib/auth.server.ts', `export function createClient() { return 'ready'; }\n`);
	// hygiene-ignore single-use -- Keep the Astro page fixture path distinct from the module it imports.
	const astroPage = fixtureFile(root, 'astro/src/pages/index.astro', `---\nimport { createClient } from '@/lib/auth.server';\nconst client = createClient();\n---\n<p>{client}</p>\n`);
	// hygiene-ignore single-use -- Keep this Knip stub executable path named so the Quality run targets the intended test analyzer.
	const knip = fixtureFile(
		root,
		'bin/knip-astro-alias-used-export.mjs',
		`#!/usr/bin/env node\nprocess.stdout.write(JSON.stringify({ issues: [{ file: 'astro/src/lib/auth.server.ts', exports: [{ name: 'createClient', line: 1 }] }] }));\nprocess.exitCode = 1;\n`,
		0o755,
	);
	resetExitCode();
	runQualityCli(
		createQualityCfg({
			root,
			sourceRoots: ['astro/src'],
			extensions: ['.ts', '.astro'],
			aliases: { '@/': 'astro/src/' },
			tools: { knip },
			enabledChecks: { lint: false },
		}),
		['dead-code', '--all', '--fix'],
	);
	assert.equal(process.exitCode, 1, 'a detector disagreement is an error');
	assert.equal(readFileSync(owner, 'utf8'), `export function createClient() { return 'ready'; }\n`);
	assert.equal(readFileSync(astroPage, 'utf8'), `---\nimport { createClient } from '@/lib/auth.server';\nconst client = createClient();\n---\n<p>{client}</p>\n`);
	resetExitCode();
});

test('dead-code removes only proven unused export modifiers and preserves framework contracts', () => {
	const root = fixtureRoot('hygiene-knip-fix-');
	// hygiene-ignore single-use -- Keep the source fixture path visible as the input to this Quality check.
	const src = fixtureFile(root, 'src/pages/api/report.ts', 'export const GET = () => 1;\nexport const extra = 2;\nexport const following = 3;\n');
	// hygiene-ignore single-use -- Keep the private source fixture path distinct from exported source and reexports.
	const privateSrc = fixtureFile(root, 'src/pages/api/_private.ts', 'export const GET = () => 3;\n');
	// hygiene-ignore single-use -- Keep the reexport fixture path distinct from the original owner module.
	const reexports = fixtureFile(root, 'src/reexports.ts', "export { obsoleteStart, used, obsoleteTail, obsoleteTail2 } from './service';\nexport { extra } from './other';\n");
	// hygiene-ignore single-use -- Keep this Knip stub executable path named so the Quality run targets the intended test analyzer.
	const knip = fixtureFile(
		root,
		'bin/knip.mjs',
		`#!/usr/bin/env node
import { readFileSync } from 'node:fs';
const src = readFileSync(${JSON.stringify(src)}, 'utf8');
const privateSrc = readFileSync(${JSON.stringify(privateSrc)}, 'utf8');
const reexports = readFileSync(${JSON.stringify(reexports)}, 'utf8');
const issues = [
	...(src.includes('export const extra') ? [{ file: 'src/pages/api/report.ts', exports: [{ name: 'GET', line: 1 }, { name: 'extra', line: 2 }] }] : []),
	...(privateSrc.includes('export const GET') ? [{ file: 'src/pages/api/_private.ts', exports: [{ name: 'GET', line: 1 }] }] : []),
	...(reexports.includes('obsolete') || reexports.includes("export { extra }") ? [{ file: 'src/reexports.ts', exports: [...(reexports.includes('obsoleteStart') ? [{ name: 'obsoleteStart', line: 1 }] : []), ...(reexports.includes('obsoleteTail,') ? [{ name: 'obsoleteTail', line: 1 }] : []), ...(reexports.includes('obsoleteTail2') ? [{ name: 'obsoleteTail2', line: 1 }] : []), ...(reexports.includes("export { extra }") ? [{ name: 'extra', line: 2 }] : [])] }] : []),
];
process.stdout.write(JSON.stringify({ issues }));
if (issues.length) process.exitCode = 1;
`,
		0o755,
	);
	resetExitCode();
	runQualityCli(
		createQualityCfg({
			root,
			sourceRoots: ['src'],
			extensions: ['.ts'],
			tools: { knip },
			enabledChecks: { lint: false },
			frameworkEntryExports: { 'src/pages/**/*.ts': ['GET'] },
		}),
		['dead-code', '--all', '--fix'],
	);
	assert.equal(process.exitCode, 0);
	assert.match(fixtureText(root, 'src/pages/api/report.ts'), EXPORT_CONST_GET_REGEX);
	assert.match(fixtureText(root, 'src/pages/api/report.ts'), /const extra/);
	assert.doesNotMatch(fixtureText(root, 'src/pages/api/report.ts'), EXPORT_CONST_EXTRA_REGEX);
	assert.match(fixtureText(root, 'src/pages/api/report.ts'), /\nexport const following/);
	assert.doesNotMatch(fixtureText(root, 'src/pages/api/_private.ts'), EXPORT_CONST_GET_REGEX);
	assert.match(fixtureText(root, 'src/reexports.ts'), /export \{ used \} from '\.\/service'/);
	assert.doesNotMatch(fixtureText(root, 'src/reexports.ts'), /obsolete|export \{ extra/);
	assert.match(fixtureText(root, 'src/reexports.ts'), /import '\.\/other';/);
});

test('dead-code keeps an unreachable source file and reports an error for agent review', () => {
	const root = fixtureRoot('hygiene-knip-unused-file-');
	const unused = fixtureFile(root, 'src/orphan.ts', 'export const orphan = true;\n');
	// hygiene-ignore single-use -- Keep this Knip stub executable path named so the Quality run targets the intended test analyzer.
	const knip = fixtureFile(
		root,
		'bin/knip-unused-file.mjs',
		`#!/usr/bin/env node
import { existsSync } from 'node:fs';
const issues = existsSync(${JSON.stringify(unused)}) ? [{ file: 'src/orphan.ts', files: [{ name: 'src/orphan.ts' }] }] : [];
process.stdout.write(JSON.stringify({ issues }));
if (issues.length) process.exitCode = 1;
`,
		0o755,
	);
	resetExitCode();
	runQualityCli(
		createQualityCfg({
			root,
			sourceRoots: ['src'],
			extensions: ['.ts'],
			tools: { knip },
			enabledChecks: { lint: false },
		}),
		['dead-code', '--all', '--fix'],
	);
	assert.equal(process.exitCode, 1);
	assert.equal(existsSync(unused), true);
	resetExitCode();
});

test('dead-code preserves safe file-local fixes when TypeScript rejects another source file', () => {
	const root = fixtureRoot('hygiene-dead-code-type-rollback-');
	const src = fixtureFile(root, 'src/used.ts', `function keep(): number { return 1; }\nexport const result = keep();\n`);
	// hygiene-ignore single-use -- Keep the unused source fixture path for the TypeScript rollback assertion.
	const s = fixtureFile(root, 'src/unused.ts', `function removeMe(): number { return 2; }\n`);
	// hygiene-ignore single-use -- Keep this ESLint stub executable path named so the Quality run targets the intended test linter.
	const eslint = fixtureFile(
		root,
		'bin/eslint-type-rollback.mjs',
		`#!/usr/bin/env node
import { readFileSync } from 'node:fs';
const files = [${JSON.stringify(src)}, ${JSON.stringify(s)}];
const reports = files.map(file => {
	const text = readFileSync(file, 'utf8');
	const name = file === ${JSON.stringify(src)} ? 'keep' : 'removeMe';
	const start = text.indexOf(name);
	const before = text.slice(0, start).split('\\n');
	return { filePath: file, messages: start < 0 ? [] : [{ ruleId: 'unused-imports/no-unused-vars', line: before.length, column: before.at(-1).length + 1, message: name + ' is unused' }] };
});
process.stdout.write(JSON.stringify(reports));
`,
		0o755,
	);
	resetExitCode();
	runQualityCli(
		createQualityCfg({
			root,
			sourceRoots: ['src'],
			extensions: ['.ts'],
			tools: { eslint },
			enabledChecks: { knip: false },
		}),
		['dead-code', '--all', '--fix'],
	);
	assert.equal(process.exitCode, 1, 'the type-rejected file remains an actionable error');
	assert.match(readFileSync(src, 'utf8'), /function keep/);
	assert.doesNotMatch(fixtureText(root, 'src/unused.ts'), /removeMe/);
	resetExitCode();
});

test('dead-code fails closed when Knip exits unsuccessfully with an empty inventory', () => {
	const root = fixtureRoot('hygiene-knip-malformed-');
	fixtureFile(root, 'src/main.ts', 'export const value = 1;\n');
	// hygiene-ignore single-use -- Keep this Knip stub executable path named so the Quality run targets the intended test analyzer.
	const knip = fixtureFile(root, 'bin/knip.mjs', `#!/usr/bin/env node\nprocess.stdout.write(JSON.stringify({ issues: [] }));\nprocess.exitCode = 1;\n`, 0o755);
	assert.throws(
		() =>
			runQualityCli(
				createQualityCfg({
					root,
					sourceRoots: ['src'],
					extensions: ['.ts'],
					tools: { knip },
					enabledChecks: { lint: false },
				}),
				['dead-code', '--warn'],
			),
		/failure without findings/,
	);
	assert.equal(fixtureText(root, 'src/main.ts'), 'export const value = 1;\n');
});

test('dead-code accepts Knip duplicate findings grouped as nested arrays', () => {
	const root = fixtureRoot('hygiene-knip-duplicates-');
	fixtureFile(root, 'src/runtime.ts', 'export const warn = 1;\nexport const error = 2;\n');
	// hygiene-ignore single-use -- Keep this Knip stub executable path named so the Quality run targets the intended test analyzer.
	const knip = fixtureFile(
		root,
		'bin/knip.mjs',
		`#!/usr/bin/env node\nprocess.stdout.write(JSON.stringify({ issues: [{ file: 'src/runtime.ts', duplicates: [[{ name: 'warn', line: 1 }, { name: 'error', line: 2 }]] }] }));\nprocess.exitCode = 1;\n`,
		0o755,
	);
	resetExitCode();
	runQualityCli(
		createQualityCfg({
			root,
			sourceRoots: ['src'],
			extensions: ['.ts'],
			tools: { knip },
			enabledChecks: { lint: false },
		}),
		['dead-code', '--warn'],
	);
	assert.equal(process.exitCode, 1, 'duplicate exports remain actionable quality findings');
	resetExitCode();
});

test('dead-code validates the full Knip inventory before changing any export', () => {
	const root = fixtureRoot('hygiene-knip-incomplete-inventory-');
	// hygiene-ignore single-use -- Keep the source fixture path visible as the input to this Quality check.
	const src = fixtureFile(root, 'src/main.ts', 'export const unused = 1;\n');
	// hygiene-ignore single-use -- Keep this Knip stub executable path named so the Quality run targets the intended test analyzer.
	const knip = fixtureFile(
		root,
		'bin/knip-inventory.mjs',
		`#!/usr/bin/env node\nprocess.stdout.write(JSON.stringify({ issues: [{ file: 'src/main.ts', exports: [{ name: 'unused', line: 1 }] }, { file: '../outside.ts', exports: [{ name: 'external', line: 1 }] }] }));\nprocess.exitCode = 1;\n`,
		0o755,
	);
	assert.throws(
		() =>
			runQualityCli(
				createQualityCfg({
					root,
					sourceRoots: ['src'],
					extensions: ['.ts'],
					tools: { knip },
					enabledChecks: { lint: false },
				}),
				['dead-code', '--all', '--fix'],
			),
		/outside the repository/,
	);
	assert.equal(readFileSync(src, 'utf8'), 'export const unused = 1;\n', 'malformed inventory is rejected before a partial fix');
});

test('dead-code fails closed when ESLint omits a configured source file', () => {
	const root = fixtureRoot('hygiene-eslint-incomplete-inventory-');
	fixtureFile(root, 'src/one.ts', 'export const one = 1;\n');
	fixtureFile(root, 'src/two.ts', 'export const two = 2;\n');
	// hygiene-ignore single-use -- Keep this ESLint stub executable path named so the Quality run targets the intended test linter.
	const eslint = fixtureFile(
		root,
		'bin/eslint-inventory.mjs',
		`#!/usr/bin/env node\nprocess.stdout.write(JSON.stringify([{ filePath: ${JSON.stringify(join(root, 'src/one.ts'))}, messages: [] }]));\n`,
		0o755,
	);
	assert.throws(
		() =>
			runQualityCli(
				createQualityCfg({
					root,
					sourceRoots: ['src'],
					extensions: ['.ts'],
					tools: { eslint },
					enabledChecks: { knip: false },
				}),
				['dead-code', '--all', '--warn'],
			),
		/missing reports/,
	);
	assert.equal(fixtureText(root, 'src/one.ts'), 'export const one = 1;\n');
	assert.equal(fixtureText(root, 'src/two.ts'), 'export const two = 2;\n');
});

test('CLI recommendation execution is opt-in per invocation and command failures block quality', () => {
	const root = fixtureRoot('hygiene-recommendations-');
	// hygiene-ignore single-use -- Keep this test command path named for the subprocess invocation that follows.
	const cmd = recordingCmd(root, 'recommendations.jsonl');
	const cfg = createQualityCfg({
		root,
		sourceRoots: [],
		extensions: ['.ts'],
		enabledChecks: {
			document: false,
			format: false,
			import: false,
			name: false,
			alias: false,
			forward: false,
			lint: false,
			knip: false,
			type: false,
			command: false,
			diff: false,
		},
		recommendationCommands: [{ name: 'fixture', command: cmd, args: ['--advice'] }],
	});
	resetExitCode();
	runQualityCli(cfg, ['quality', '--all', '--fix']);
	assert.deepEqual(recordedCmds(root, 'recommendations.jsonl'), [['--advice']]);
	assert.equal(process.exitCode, 0);
	fixtureFile(root, 'recommendations.jsonl', '');
	// hygiene-ignore single-use -- Keep the failing command fixture path for the Quality failure-propagation assertion.
	const failingCmd = fixtureFile(root, 'bin/failing-recommendation.mjs', '#!/usr/bin/env node\nprocess.exitCode = 2;\n', 0o755);
	cfg.recommendationCommands = [{ name: 'fixture-failure', command: failingCmd }];
	resetExitCode();
	runQualityCli(cfg, ['quality', '--all', '--fix']);
	assert.equal(process.exitCode, 1, 'quality normalizes any failed recommendation command to a failing exit status');
	fixtureFile(root, 'recommendations.jsonl', '');
	resetExitCode();
	runQualityCli(cfg, ['quality', '--all', '--skip-recommendations', '--fix']);
	assert.equal(readFileSync(join(root, 'recommendations.jsonl'), 'utf8'), '');
});

test('CLI UI-pattern dispatch reports advisory findings without failing the command', () => {
	const root = fixtureRoot('hygiene-pattern-dispatch-');
	fixtureFile(root, 'src/view.tsx', '<button>Legacy</button>\n');
	resetExitCode();
	runQualityCli(
		createQualityCfg({
			root,
			sourceRoots: ['src'],
			extensions: ['.tsx'],
			uiPatterns: { forbidden: ['<button'] },
		}),
		['ui-patterns', '--all', '--fix'],
	);
	assert.equal(process.exitCode, 0);
	resetExitCode();
});

test('UI recommendation CLI reminds agents to audit shared component classes against variants', () => {
	const root = fixtureRoot('hygiene-ui-variant-audit-');
	fixtureFile(root, 'src/view.tsx', '<Button className="rounded-md bg-primary-9">Save</Button>\n');
	const output = [];
	// hygiene-ignore single-use -- Restore the CLI output function after capturing its agent guidance.
	const origErr = console.error;
	console.error = (...parts) => output.push(parts.join(' '));
	try {
		resetExitCode();
		runQualityCli(createQualityCfg({ root, sourceRoots: ['src'], extensions: ['.tsx'] }), ['ui-recommendations', '--all']);
	} finally {
		console.error = origErr;
	}
	assert.equal(output[0], 'UI component findings (0)');
	assert.match(output.join('\n'), /scan the complete selected source scope for className props on Terra shared components, including existing call sites/);
	assert.match(output.join('\n'), /native-control scan does not detect redundant classes/);
	assert.equal(process.exitCode, 0);
	resetExitCode();
});

test('full quality labels native component recommendations as their own check', () => {
	const root = fixtureRoot('hygiene-quality-ui-recommendations-');
	fixtureFile(root, 'src/view.tsx', '<button>Save</button>\n');
	// hygiene-ignore single-use -- Keep this test configuration named to make the enabled full-quality check set explicit.
	const cfg = createQualityCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.tsx'],
		enabledChecks: { import: false, name: false, alias: false, forward: false, document: false, 'ui-recommendations': true },
	});
	const output = [];
	// hygiene-ignore single-use -- Restore stderr after running the full-quality reporting path under test.
	const origErr = console.error;
	console.error = (...parts) => output.push(parts.join(' '));
	try {
		resetExitCode();
		runQuality(cfg);
	} finally {
		console.error = origErr;
	}
	assert.match(output.join('\n'), /=== ui-recommendations ===/u);
	assert.match(output.join('\n'), /UI component error: src\/view\.tsx/u);
	assert.equal(process.exitCode, 1);
	resetExitCode();
});

test('quality CLI checks and autofixes Tailwind canonical-class suggestions', async () => {
	const root = fixtureRoot('hygiene-tailwind-cli-');
	fixtureFile(root, 'package.json', '{"type":"module"}\n');
	fixtureFile(root, 'styles/tailwind.css', '@import "tailwindcss";\n');
	fixtureFile(
		root,
		'node_modules/@tailwindcss/node/package.json',
		JSON.stringify({
			name: '@tailwindcss/node',
			type: 'module',
			main: 'index.mjs',
		}),
	);
	fixtureFile(
		root,
		'node_modules/@tailwindcss/node/index.mjs',
		`export async function __unstable__loadDesignSystem() {
	return {
		canonicalizeCandidates(candidates) { return candidates.map((candidate) => candidate === 'border-[var(--sl-color-gray-5)]' ? 'border-(--sl-color-gray-5)' : candidate); },
		resolveThemeValue(key) { return key === '--spacing' ? '0.25rem' : undefined; },
		candidatesToAst(candidates) {
			return candidates.map((candidate) => {
				const match = /^(auto-rows|h)-(?:\\[(\\d+)px\\]|(\\d+))$/.exec(candidate);
				if (!match) return null;
				const value = match[2] ? match[2] + 'px' : 'calc(var(--spacing) * ' + match[3] + ')';
				return [{ kind: 'rule', nodes: [{ kind: 'declaration', property: match[1] === 'h' ? 'height' : 'grid-auto-rows', value, important: false }] }];
			});
		},
	};
}\n`,
	);
	fixtureFile(root, 'src/view.tsx', '<div className="border-[var(--sl-color-gray-5)] auto-rows-[220px] h-[52px]" />\n');
	const cfg = createQualityCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.tsx'],
		tailwindCanonical: { stylesheet: 'styles/tailwind.css' },
		enabledChecks: {
			document: false,
			format: false,
			import: false,
			name: false,
			forward: false,
			lint: false,
			knip: false,
			'dead-code': false,
			type: false,
			recommend: false,
			command: false,
			diff: false,
			alias: false,
			security: false,
			'repeated-classes': false,
			'regex-dedup': false,
			'ui-patterns': false,
			github: false,
		},
	});
	resetExitCode();
	await runQualityCli(
		{
			...cfg,
			enabledChecks: { ...cfg.enabledChecks, 'tailwind-canonical': false },
		},
		['tailwind-canonical'],
	);
	await assert.rejects(runQualityCli({ ...cfg, autofix: { tailwindCanonical: false } }, ['tailwind-canonical']), /failed with 3 suggestions/);
	await runQualityCli(cfg, ['quality', '--all', '--warn', '--skip-commands', '--skip-recommendations', '--report-json', 'quality.json']);
	assert.equal(process.exitCode, 1, 'full quality records a Tailwind failure and continues instead of rejecting');
	assert.deepEqual(
		JSON.parse(fixtureText(root, 'quality.json')).checks.find(c => c.name === 'tailwind-canonical'),
		{ name: 'tailwind-canonical', status: 'failed', findings: 3 },
	);
	assert.equal(fixtureText(root, 'src/view.tsx'), '<div className="border-[var(--sl-color-gray-5)] auto-rows-[220px] h-[52px]" />\n');
	resetExitCode();
	await runQualityCli(cfg, ['quality', '--all', '--skip-commands', '--skip-recommendations', '--fix']);
	assert.equal(fixtureText(root, 'src/view.tsx'), '<div className="border-(--sl-color-gray-5) auto-rows-55 h-13" />\n');
	await runQualityCli(cfg, ['tailwind-canonical', '--warn', '--report-json', 'quality.json']);
	assert.deepEqual(
		JSON.parse(fixtureText(root, 'quality.json')).checks.find(c => c.name === 'tailwind-canonical'),
		{ name: 'tailwind-canonical', status: 'passed', findings: 0 },
	);
	resetExitCode();
});
