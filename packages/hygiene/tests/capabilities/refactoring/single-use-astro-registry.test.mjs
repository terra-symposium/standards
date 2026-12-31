/**
 * packages/hygiene/tests/capabilities/refactoring/single-use-astro-registry.test.mjs
 * Verifies narrow, symbol-resolved Astro action namespace registration contracts.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import test from 'node:test';
import { createHygieneCfg, fixSingleUseDecs, singleUseFindings } from '../../../dist/index.js';
import { fixtureFile, fixtureRoot, fixtureText } from '../../../support/fixtures.mjs';

/*//////////////////////////////////////////////////
FIXTURES
//////////////////////////////////////////////////*/

const entry = 'astro/src/actions/index.ts';
const domain = 'astro/src/actions/domains.ts';
const serverSrc = `
import { actualActions, ordinaryConfig, providerHelper, fakeActions, mixedActions, computedActions, spreadActions, duplicateActions, duplicateNamespace, asyncActions, generatorActions, unregisteredActions, memberOnlyActions, typeOnlyActions, disguisedActions, mutableActions } from './domains';
export const server = {
  dashboard: { customers: actualActions, config: ordinaryConfig, provider: providerHelper(), fake: fakeActions, mixed: mixedActions },
  computed: { ['unknown']: computedActions },
  spread: { ...{ other: 1 }, unknown: spreadActions },
  duplicate: { overwritten: duplicateActions, overwritten: 0 },
  duplicateNamespace: duplicateNamespace,
  asyncActions: asyncActions,
  generatorActions: generatorActions,
  memberOnly: memberOnlyActions.get,
  typeOnly: typeOnlyActions,
  disguised: disguisedActions,
  mutable: mutableActions
};
export const other = unregisteredActions;
`;

/**
 * Builds a declaration-resolution fixture. The package-shaped declaration is deliberately synthetic;
 * the installed Astro integration is verified separately, not inferred from this fixture.
 *
 * @return The isolated repository root and exact configured native analysis scope.
 */
function astroFixture() {
	const root = fixtureRoot('hygiene-single-use-astro-registry-');
	fixtureFile(
		root,
		'node_modules/astro/package.json',
		JSON.stringify({
			name: 'astro',
			exports: {
				'./actions/runtime/server.js': './dist/actions/runtime/server.d.ts',
			},
		}),
	);
	fixtureFile(root, 'node_modules/astro/dist/actions/runtime/server.d.ts', 'export declare function defineAction(options: { handler: () => unknown }): () => unknown;\n');
	fixtureFile(root, 'astro/src/env.d.ts', "declare module 'astro:actions' { export { defineAction } from 'astro/actions/runtime/server.js'; }\n");
	fixtureFile(
		root,
		'astro/src/actions/scoped.ts',
		`
import { defineAction as native } from 'astro:actions';
export function scoped(options: Parameters<typeof native>[0]) {
  function handler() { return options.handler(); }
  return native({handler});
}
export function chained(options: Parameters<typeof native>[0]) {
  return scoped(options);
}
export async function asyncFactory(options: Parameters<typeof native>[0]) {
  return native(options);
}
export function* generatorFactory(options: Parameters<typeof native>[0]) {
  return native(options);
}
export function mutableFactory(options: Parameters<typeof native>[0]) {
  const ordinary = () => 1;
  return native({handler: ordinary});
}
`,
	);
	fixtureFile(
		root,
		domain,
		`
import { defineAction as action } from 'astro:actions';
import type { defineAction as typeOnly } from 'astro:actions';
import { chained, asyncFactory, generatorFactory, mutableFactory } from './scoped';
export const actualActions = { get: action({handler() { return 'actual'; }}), nested: { save: chained({handler() { return 'saved'; }}) } };
export const ordinaryConfig = { query: 'customer', limit: 7 };
export function providerHelper() { return 'token'; }
function fakeFactory() { return () => 'not an Astro action'; }
export const fakeActions = { save: fakeFactory() };
export const mixedActions = { get: action({handler() { return 1; }}), count: 1 };
export const computedActions = { get: action({handler() { return 1; }}) };
export const spreadActions = { get: action({handler() { return 1; }}) };
export const duplicateActions = { get: action({handler() { return 1; }}) };
export const duplicateNamespace = { get: action({handler() { return 1; }}), get: action({handler() { return 2; }}) };
export const asyncActions = { get: asyncFactory({handler() { return 1; }}) };
export const generatorActions = { get: generatorFactory({handler() { return 1; }}) };
export const unregisteredActions = { get: action({handler() { return 1; }}) };
export const memberOnlyActions = { get: action({handler() { return 1; }}) };
export const typeOnlyActions = { get: typeOnly({handler() { return 1; }}) };
function disguisedFactory() { return () => 'not an Astro action'; }
const disguised = { defineAction: disguisedFactory } as { defineAction: typeof action };
export const disguisedActions = { get: disguised.defineAction({handler() { return 1; }}) };
export const mutableActions = { get: mutableFactory({handler() { return 1; }}) };
`,
	);
	fixtureFile(root, entry, serverSrc);
	return {
		root,
		cfg: createHygieneCfg({
			root,
			sourceRoots: ['astro/src'],
			extensions: ['.ts'],
			frameworkEntryExports: { [entry]: ['server'] },
		}),
	};
}

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

test('single-use preserves only statically registered namespaces of native Astro action factories', () => {
	const { root, cfg } = astroFixture();
	const names = new Set(singleUseFindings(cfg).map(f => f.name));
	assert.equal(names.has('actualActions'), false);
	for (const name of [
		'ordinaryConfig',
		'providerHelper',
		'fakeActions',
		'mixedActions',
		'computedActions',
		'spreadActions',
		'duplicateActions',
		'duplicateNamespace',
		'asyncActions',
		'generatorActions',
		'unregisteredActions',
		'memberOnlyActions',
		'typeOnlyActions',
		'disguisedActions',
		'mutableActions',
		'fakeFactory',
		'chained',
	])
		assert.ok(names.has(name), name);
	const registeredDec = fixtureText(root, domain)
		.split('\n')
		.find(l => l.startsWith('export const actualActions = '));
	assert.ok(registeredDec);
	fixSingleUseDecs(cfg);
	assert.ok(fixtureText(root, domain).includes(registeredDec));
	assert.equal(fixtureText(root, entry), serverSrc);
});

test('single-use does not infer Astro registration from names, inactive entry files, or mutated server bindings', () => {
	const { root, cfg } = astroFixture();
	assert.ok(singleUseFindings(createHygieneCfg({ root, sourceRoots: ['astro/src'], extensions: ['.ts'] })).some(f => f.name === 'actualActions'));
	fixtureFile(root, 'astro/src/actions.ts', 'export const ordinary = 1;\n');
	assert.ok(singleUseFindings(cfg).some(f => f.name === 'actualActions'));
	const active = astroFixture();
	fixtureFile(active.root, entry, serverSrc + '\nserver.dashboard.customers = server.dashboard.customers;\n');
	assert.ok(singleUseFindings(active.cfg).some(f => f.name === 'actualActions'));
});

/**
 * Mirrors a production project whose normal compiler excludes a separate test-time ambient stub.
 * The package-shaped declaration remains a synthetic resolution fixture; actual installed Astro is checked separately.
 *
 * @param include Authored project root patterns, or null to leave no nearest TypeScript project.
 *
 * @return Full scanner configuration retaining both production and test source roots.
 */
function shadowedAstroFixture(include = ['src/**/*.ts']) {
	const { root } = astroFixture();
	fixtureFile(
		root,
		'node_modules/astro/package.json',
		JSON.stringify({
			name: 'astro',
			exports: {
				'./client': './client.d.ts',
				'./actions/runtime/server.js': './dist/actions/runtime/server.d.ts',
			},
		}),
	);
	fixtureFile(root, 'node_modules/astro/client.d.ts', '/// <reference path="types/actions.d.ts" />\n');
	fixtureFile(root, 'node_modules/astro/types/actions.d.ts', "declare module 'astro:actions' { export { defineAction } from 'astro/actions/runtime/server.js'; }\n");
	fixtureFile(root, 'astro/src/env.d.ts', '/// <reference types="astro/client" />\n');
	fixtureFile(root, 'tests/shared/astro-env.d.ts', "declare module 'astro:actions' { export const defineAction: typeof import('astro/actions/runtime/server.js').defineAction; }\n");
	if (include) fixtureFile(root, 'astro/tsconfig.json', JSON.stringify({ compilerOptions: { module: 'ESNext', moduleResolution: 'Bundler', target: 'ESNext', skipLibCheck: true }, include }));
	return { root, cfg: createHygieneCfg({ root, sourceRoots: ['astro/src', 'tests'], extensions: ['.ts'], frameworkEntryExports: { [entry]: ['server'] } }) };
}

test('single-use proves the native Astro namespace in its authored production project despite a separate test ambient', () => {
	const { root, cfg } = shadowedAstroFixture();
	const names = new Set(singleUseFindings(cfg).map(f => f.name));
	assert.equal(names.has('actualActions'), false);
	for (const name of [
		'ordinaryConfig',
		'providerHelper',
		'fakeActions',
		'mixedActions',
		'computedActions',
		'spreadActions',
		'duplicateActions',
		'duplicateNamespace',
		'asyncActions',
		'generatorActions',
		'unregisteredActions',
		'memberOnlyActions',
		'typeOnlyActions',
		'disguisedActions',
		'mutableActions',
		'fakeFactory',
		'chained',
	])
		assert.ok(names.has(name), name);
	assert.match(fixtureText(root, 'tests/shared/astro-env.d.ts'), /declare module 'astro:actions'/u);
	assert.equal(fixtureText(root, entry), serverSrc);
});

test('single-use fails closed when the nearest Astro project is missing, excludes a candidate root, or includes a fake ambient factory', () => {
	assert.ok(singleUseFindings(shadowedAstroFixture(null).cfg).some(f => f.name === 'actualActions'));
	assert.ok(singleUseFindings(shadowedAstroFixture(['src/env.d.ts', 'src/actions/index.ts']).cfg).some(f => f.name === 'actualActions'));
	const spoof = shadowedAstroFixture();
	fixtureFile(spoof.root, 'astro/src/fake-ambient.d.ts', "declare module 'astro:actions' { export const defineAction: typeof import('astro/actions/runtime/server.js').defineAction; }\n");
	assert.ok(singleUseFindings(spoof.cfg).some(f => f.name === 'actualActions'));
});
