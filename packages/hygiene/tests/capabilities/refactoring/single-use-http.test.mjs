/**
 * packages/hygiene/tests/capabilities/refactoring/single-use-http.test.mjs
 * Checks direct request listener registration against installed Node declarations.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import { createHygieneCfg, fixSingleUseDecs, singleUseFindings } from '../../../dist/index.js';
import { fixtureFile, fixtureRoot, fixtureText } from '../../../support/fixtures.mjs';

const direct = "import { createServer } from 'node:http';";
const native = `${direct}
/** Serve the request. */
function serve(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) { res.end(req.url); }
createServer(serve).close();
/** Handle a shared request. */
function shared() {}
createServer(shared);
shared();
`;

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

test('only a documented direct Node listener survives the inline ban', () => {
	const root = fixtureRoot('hygiene-http-native-');
	symlinkSync(new URL('../../../node_modules', import.meta.url), join(root, 'node_modules'), 'dir');
	fixtureFile(root, 'types.ts', '/// <reference types="node" />');
	fixtureFile(root, 'main.ts', native);
	const cfg = createHygieneCfg({ root, sourceRoots: ['.'], extensions: ['.ts'], documentation: { required: { noInlineFunctions: true } } });
	assert.deepEqual(singleUseFindings(cfg), []);
	assert.equal(fixSingleUseDecs(cfg), 0);
	assert.equal(fixtureText(root, 'main.ts'), native);
	assert.deepEqual(
		singleUseFindings({ ...cfg, documentation: { required: { noInlineFunctions: false } } }).map(i => i.name),
		['serve'],
	);
});

test('a documented untyped JavaScript listener is retained only at the native Node slot', () => {
	const root = fixtureRoot('hygiene-http-js-');
	symlinkSync(new URL('../../../node_modules', import.meta.url), join(root, 'node_modules'), 'dir');
	fixtureFile(root, 'types.ts', '/// <reference types="node" />');
	const cases = [
		['/** Serve the request. */\nasync function serve(req, res) { res.end(req.url); }\ncreateServer(serve);', []],
		['/** @param {*} req\n * @param {*} res\n */\nfunction serve(req, res) {}\ncreateServer(serve);', ['serve']],
		['/** Serve. */\nfunction serve(req, res, extra) {}\ncreateServer(serve);', ['serve']],
		['/** Serve. */\nfunction serve(req, res = {}) {}\ncreateServer(serve);', ['serve']],
		['/** Serve. */\nfunction serve(...args) {}\ncreateServer(serve);', ['serve']],
		['/** Serve. */\nconst serve = (req, res) => res.end(req.url);\ncreateServer(serve);', ['serve']],
		['/** Serve. */\nfunction serve(req, res) {}\nserve();\ncreateServer(serve);', []],
	];
	for (const [c, [body]] of cases.entries()) {
		fixtureFile(root, `case${c}.mjs`, `${direct}\n${body}\n`);
	}
	assert.deepEqual(
		singleUseFindings(createHygieneCfg({ root, sourceRoots: ['.'], extensions: ['.mjs', '.ts'], documentation: { required: { noInlineFunctions: true } } }))
			.filter(f => f.name === 'serve')
			.map(f => f.file)
			.sort(),
		['case1.mjs', 'case2.mjs', 'case3.mjs', 'case4.mjs', 'case5.mjs'],
	);
});

test('lookalikes, indirect registrations and invalid slots stay visible', () => {
	const root = fixtureRoot('hygiene-http-negative-');
	symlinkSync(new URL('../../../node_modules', import.meta.url), join(root, 'node_modules'), 'dir');
	fixtureFile(root, 'types.ts', '/// <reference types="node" />');
	fixtureFile(root, 'fake.ts', "export { createServer } from 'node:http';");
	const cases = [
		["declare const createServer: typeof import('node:http').createServer;", 'createServer(cb)'],
		['declare const createServer: any;', 'createServer(cb)'],
		["import { createServer } from './fake';", 'createServer(cb)'],
		["import { createServer as make } from 'node:http';", 'make(cb)'],
		["import type { createServer } from 'node:http';", 'createServer(cb)'],
		["import * as http from 'node:http';", 'http.createServer(cb)'],
		["declare const http: typeof import('node:http');", 'http.createServer(cb)'],
		[direct, 'const make = createServer; make(cb)'],
		[direct, '(createServer as typeof createServer)(cb)'],
		[direct, 'createServer(cb as any)'],
		[direct, 'createServer(cb, {})'],
		[direct, 'createServer({ requestTimeout: cb })'],
		[direct, 'createServer({}, cb)'],
		[direct, 'createServer(...[cb])'],
		[direct, 'createServer?.(cb)'],
		[direct, 'createServer(cb)', false],
		[direct, 'createServer(cb)', true, 'value: string'],
		[direct, 'createServer(cb)', true, 'value: any'],
		[direct, 'cb()'],
	];
	for (const [c, [binding, use, documented = true, args = '']] of cases.entries()) {
		fixtureFile(
			root,
			`case${c}.ts`,
			`export {};
${binding}
${documented ? '/** Serve requests. */' : ''}
function cb(${args}) {}
${use};
`,
		);
	}
	assert.deepEqual(
		singleUseFindings(createHygieneCfg({ root, sourceRoots: ['.'], extensions: ['.ts'], documentation: { required: { noInlineFunctions: true } } }))
			.filter(f => f.name === 'cb')
			.map(f => f.file)
			.sort(),
		cases.map((_, c) => `case${c}.ts`).sort(),
	);
});

test('an installed analyzer uses consumer Node types and fails closed without them', async () => {
	const packageRoot = fileURLToPath(new URL('../../../', import.meta.url));
	for (const hasTypes of [true, false]) {
		const root = fixtureRoot(hasTypes ? 'hygiene-http-installed-types-' : 'hygiene-http-installed-no-types-');
		const modules = join(root, 'node_modules');
		const installedPackage = join(modules, '@terra-symposium', 'hygiene');
		mkdirSync(installedPackage, { recursive: true });
		cpSync(join(packageRoot, 'dist'), join(installedPackage, 'dist'), { recursive: true });
		cpSync(join(packageRoot, 'package.json'), join(installedPackage, 'package.json'));
		for (const dependency of ['typescript', 'postcss', 'postcss-selector-parser']) symlinkSync(join(packageRoot, 'node_modules', dependency), join(modules, dependency), 'dir');
		mkdirSync(join(modules, '@terra-symposium'), { recursive: true });
		symlinkSync(join(packageRoot, 'node_modules', '@terra-symposium', 'boundaries'), join(modules, '@terra-symposium', 'boundaries'), 'dir');
		if (hasTypes) {
			mkdirSync(join(modules, '@types'), { recursive: true });
			symlinkSync(join(packageRoot, 'node_modules', '@types', 'node'), join(modules, '@types', 'node'), 'dir');
			fixtureFile(root, 'src/types.ts', '/// <reference types="node" />');
		}
		fixtureFile(
			root,
			'src/main.ts',
			`${direct}\n/** Handle requests. */\nfunction serve(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) { res.end(req.url); }\ncreateServer(serve);\n`,
		);
		const installedHygiene = await import(pathToFileURL(join(installedPackage, 'dist', 'index.js')).href);
		assert.deepEqual(
			installedHygiene
				.singleUseFindings(installedHygiene.createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.ts'], documentation: { required: { noInlineFunctions: true } } }))
				.map(f => f.name),
			hasTypes ? [] : ['serve'],
		);
	}
});

test('ambient node:http declarations cannot authorize a registration', () => {
	const root = fixtureRoot('hygiene-http-ambient-');
	symlinkSync(new URL('../../../node_modules', import.meta.url), join(root, 'node_modules'), 'dir');
	fixtureFile(root, 'src/types.ts', '/// <reference types="node" />');
	fixtureFile(root, 'ambient.ts', "declare module 'node:http' { export function createServer(cb: () => void): void; }");
	fixtureFile(
		root,
		'main.ts',
		`${direct}
/** Serve requests. */
function serve() {}
createServer(serve);
`,
	);
	assert.deepEqual(
		singleUseFindings(createHygieneCfg({ root, sourceRoots: ['.'], extensions: ['.ts'], documentation: { required: { noInlineFunctions: true } } })).map(i => i.name),
		['serve'],
	);
});
