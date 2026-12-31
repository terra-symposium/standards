/**
 * packages/hygiene/tests/capabilities/refactoring/single-use.test.mjs
 * Verifies candidate discovery, semantic safety classification, cross-file
 * type inlining, import editing, report generation, and no-op boundaries.
 * The fixtures intentionally exercise every classification branch. A finding
 * is only considered single-use when imports are excluded and exactly one
 * in-scope consumer remains.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import test from 'node:test';
import ts from 'typescript';
import { createHygieneCfg, fixSingleUseDecs as runSingleUseDecs, fixSingleUseTypes, singleUseFindings, srcFiles } from '../../../dist/index.js';
import { fixtureFile, fixtureRoot, fixtureText } from '../../../support/fixtures.mjs';

/**
 * Runs the single-use fixer with fixture configuration and optional changed-file scope.
 *
 * @param cfg Synthetic Hygiene configuration.
 * @param changedFiles Optional selected source paths.
 *
 * @returns The fixer result.
 */
function fixSingleUse(cfg, changedFiles) {
	return runSingleUseDecs(cfg, changedFiles) + fixSingleUseTypes(cfg, changedFiles);
}

/*//////////////////////////////////////////////////
REGEX
//////////////////////////////////////////////////*/

const EXPORT_TYPE_PAYLOAD_REGEX = /export type Payload/;
const EXPORT_FN_PARSEREPORT_REGEX = /export function parseReport/;

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

test('single-use retains only directly imported registration callbacks when inline functions are forbidden', () => {
	const root = fixtureRoot('hygiene-single-use-test-registration-');
	fixtureFile(
		root,
		'src/node.ts',
		`
import register, { test as registerTest, describe as suite } from 'node:test';
import * as runner from 'node:test';
function nodeDefault() {}
function nodeNamed() {}
function nodeSuite() {}
function nodeDefaultSuite() {}
function nodeNamespace() {}
function nodeNamespaceSuite() {}
function nodeWrongArgument() {}
function nodeHook() {}
function ordinary() {}
function wrapper() {}
register('default', nodeDefault);
registerTest('named', {}, nodeNamed);
suite('suite', nodeSuite);
register.describe('suite', nodeDefaultSuite);
runner.test('namespace', nodeNamespace);
runner.describe('namespace suite', nodeNamespaceSuite);
registerTest('wrong argument', nodeWrongArgument, {});
register.before(nodeHook);
ordinary();
function scope(register: (title: string, run: () => void) => void) {
	register('shadowed', wrapper);
}
scope(register);
`,
	);
	fixtureFile(
		root,
		'src/playwright.ts',
		`
import { test as browserTest, expect as other } from '@playwright/test';
import * as runner from '@playwright/test';
function browserCase() {}
function browserSuite() {}
function browserNamespace() {}
function stepCallback() {}
function browserHook() {}
function unrelatedMember() {}
function otherImport() {}
function expressionFactory() {}
function callbackVariable() {}
const assigned = () => {};
browserTest('title', browserCase);
browserTest.describe('suite', browserSuite);
runner.test('namespace test', browserNamespace);
browserTest.step('step', stepCallback);
browserTest.beforeEach(browserHook);
runner.describe('not exported', unrelatedMember);
other('not registration', otherImport);
browserTest('nested expression', expressionFactory());
browserTest('named variable', assigned);
callbackVariable();
`,
	);
	fixtureFile(
		root,
		'src/playwright-direct.ts',
		`
import { test as directTest, expect as directExpect } from 'playwright/test';
import * as directRunner from 'playwright/test';
function directCase() {}
function directSuite() {}
function directNamespace() {}
function directHook() {}
function directStep() {}
function directOtherImport() {}
function directWrongMember() {}
function directShadowed() {}
directTest('title', directCase);
directTest.describe('suite', directSuite);
directRunner.test('namespace test', directNamespace);
directTest.beforeEach(directHook);
directTest.step('not registration', directStep);
directExpect('ordinary', directOtherImport);
directRunner.describe('not exported', directWrongMember);
function localScope(directTest: (title: string, fn: () => void) => void) {
 directTest('not a Playwright registration', directShadowed);
}
localScope(directTest);
`,
	);
	fixtureFile(
		root,
		'src/local.ts',
		`
import { test } from './somewhere';
function unrelatedTest() {}
test('not a test runner', unrelatedTest);
`,
	);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	const protectedNames = [
		'nodeDefault',
		'nodeNamed',
		'nodeSuite',
		'nodeDefaultSuite',
		'nodeNamespace',
		'nodeNamespaceSuite',
		'browserCase',
		'browserSuite',
		'browserNamespace',
		'directCase',
		'directSuite',
		'directNamespace',
	];
	const ordinaryNames = [
		'nodeWrongArgument',
		'nodeHook',
		'ordinary',
		'wrapper',
		'stepCallback',
		'browserHook',
		'unrelatedMember',
		'otherImport',
		'expressionFactory',
		'assigned',
		'callbackVariable',
		'unrelatedTest',
		'directHook',
		'directStep',
		'directOtherImport',
		'directWrongMember',
		'directShadowed',
	];
	const defaultFindings = singleUseFindings(cfg);
	const strictFindings = singleUseFindings({ ...cfg, documentation: { required: { noInlineFunctions: true } } });
	for (const name of [...protectedNames, ...ordinaryNames])
		assert.ok(
			defaultFindings.some(f => f.name === name),
			`default: ${name}`,
		);
	for (const name of protectedNames) assert.ok(!strictFindings.some(f => f.name === name), `protected: ${name}`);
	for (const name of ordinaryNames)
		assert.ok(
			strictFindings.some(f => f.name === name),
			`ordinary: ${name}`,
		);
});

test('single-use proves extended Playwright fixture identity across relative module bindings', () => {
	const root = fixtureRoot('hygiene-single-use-playwright-fixtures-');
	fixtureFile(
		root,
		'src/diagnostics.ts',
		`
import { test as base } from '@playwright/test';
import { loadTest } from '@terra-symposium/reporting/playwright';
import { test as fake } from './unrelated';
declare const profile: boolean;
export const test = profile ? loadTest.extend({}) : loadTest;
export const second = base.extend({});
export const mixed = profile ? second : fake;
export const converted = fake.extend({});
export let mutable = base;
export const manufactured = getTest(base);
function getTest(v: unknown) { return v; }
`,
	);
	fixtureFile(root, 'src/reexport.ts', `export { test as aliased } from './diagnostics';`);
	fixtureFile(root, 'src/unrelated.ts', `export const test = { extend() { return test; } };`);
	fixtureFile(
		root,
		'src/suite.ts',
		`
import { test, second, mixed, converted, mutable, manufactured } from './diagnostics';
import { aliased } from './reexport';
function fixtureCase() {}
function fixtureSuite() {}
function extendedCase() {}
function reexportedCase() {}
function fixtureHook() {}
function fixtureStep() {}
function incidentalCall() {}
function mixedCase() {}
function fakeExtension() {}
function mutableCase() {}
function arbitraryWrapper() {}
test('fixture', fixtureCase);
test.describe('suite', fixtureSuite);
second('extended', extendedCase);
aliased('reexported', reexportedCase);
test.beforeEach(fixtureHook);
test.step('step', fixtureStep);
test('wrong argument', incidentalCall, {});
mixed('mixed', mixedCase);
converted('fake', fakeExtension);
mutable('mutable', mutableCase);
manufactured('wrapping', arbitraryWrapper);
`,
	);
	const cfg = createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.ts'] });
	const retained = ['fixtureCase', 'fixtureSuite', 'extendedCase', 'reexportedCase'];
	const ordinary = ['fixtureHook', 'fixtureStep', 'incidentalCall', 'mixedCase', 'fakeExtension', 'mutableCase', 'arbitraryWrapper'];
	const defaults = singleUseFindings(cfg);
	const strict = singleUseFindings({ ...cfg, documentation: { required: { noInlineFunctions: true } } });
	for (const name of [...retained, ...ordinary])
		assert.ok(
			defaults.some(f => f.name === name),
			`default: ${name}`,
		);
	for (const name of retained) assert.ok(!strict.some(f => f.name === name), `retained: ${name}`);
	for (const name of ordinary)
		assert.ok(
			strict.some(f => f.name === name),
			`ordinary: ${name}`,
		);
});

test('single-use preserves directly imported React lifecycle registrations only when inline functions are forbidden', () => {
	const root = fixtureRoot('hygiene-single-use-react-effects-');
	fixtureFile(
		root,
		'src/effects.ts',
		`
import React, { useEffect as effect, useLayoutEffect, useInsertionEffect, useMemo as memo } from 'react';
import * as namespaceReact from 'react';
import { useEffect as unrelatedEffect } from './unrelated';
function direct() {}
function layout() {}
function insertion() {}
function defaultMember() {}
function namespaceMember() {}
function unrelated() {}
function shadowed() {}
function dependency() {}
function ordinaryMemo() {}
function wrongMember() {}
effect(direct, []);
useLayoutEffect(layout, []);
useInsertionEffect(insertion);
React.useEffect(defaultMember, []);
namespaceReact.useLayoutEffect(namespaceMember, []);
unrelatedEffect(unrelated, []);
function component(effect: (cb: () => void, deps: unknown[]) => void) { effect(shadowed, []); }
component(effect);
effect([], dependency);
memo(ordinaryMemo, []);
React.someOtherMethod(wrongMember, []);
`,
	);
	fixtureFile(root, 'src/unrelated.ts', `export function useEffect(fn: () => void) { fn(); }`);
	const cfg = createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.ts'] });
	const required = ['direct', 'layout', 'insertion', 'defaultMember', 'namespaceMember'];
	const ordinary = ['unrelated', 'shadowed', 'dependency', 'ordinaryMemo', 'wrongMember'];
	const defaults = singleUseFindings(cfg);
	const strict = singleUseFindings({ ...cfg, documentation: { required: { noInlineFunctions: true } } });
	for (const name of [...required, ...ordinary])
		assert.ok(
			defaults.some(f => f.name === name),
			`default: ${name}`,
		);
	for (const name of required) assert.ok(!strict.some(f => f.name === name), `registration: ${name}`);
	for (const name of ordinary)
		assert.ok(
			strict.some(f => f.name === name),
			`ordinary: ${name}`,
		);
});

test('single-use preserves actual typed Playwright browser serialization callbacks, not lookalikes or other callback positions', () => {
	const root = fixtureRoot('hygiene-single-use-browser-serialization-');
	fixtureFile(root, 'node_modules/playwright-core/package.json', JSON.stringify({ name: 'playwright-core', types: 'types/types.d.ts' }));
	fixtureFile(
		root,
		'node_modules/playwright-core/types/types.d.ts',
		`
export interface Page {
 evaluate(cb: unknown, arg?: unknown): void;
 waitForFunction(cb: unknown, arg?: unknown): void;
 route(url: string, cb: unknown): void;
 on(event: string, cb: unknown): void;
}
export interface Locator { evaluate(cb: unknown, arg?: unknown): void; evaluateAll(cb: unknown, arg?: unknown): void; }
export interface Frame { evaluate(cb: unknown, arg?: unknown): void; }
export interface ElementHandle { evaluate(cb: unknown, arg?: unknown): void; }
export interface ArbitraryRunner { evaluate(cb: unknown, arg?: unknown): void; }
`,
	);
	fixtureFile(root, 'src/fake.ts', `export interface Page { evaluate(cb: unknown, arg?: unknown): void; }`);
	fixtureFile(
		root,
		'src/browser.ts',
		`
import type { Page, Locator, Frame, ElementHandle, ArbitraryRunner } from 'playwright-core';
import type { Page as FakePage } from './fake';
declare const fakePage: FakePage;
declare const page: Page;
declare const locator: Locator;
declare const frame: Frame;
declare const handle: ElementHandle;
declare const arbitrary: ArbitraryRunner;
declare const projected: Pick<Page, 'evaluate'>;
declare const unresolved: any;
interface LocalPage { evaluate(cb: unknown, arg?: unknown): void; }
declare const local: LocalPage;
function pageEval() {}
function locatorEval() {}
function locatorEvalAll() {}
function frameEval() {}
function handleEval() {}
function waitFor() {}
function indirectWrapper() {}
function localLookalike() {}
function sameNamedLocalInterface() {}
function unrecognizedInterface() {}
function projectedReceiver() {}
function wrongPosition() {}
function routeCallback() {}
function eventCallback() {}
function unresolvedCallback() {}
function aliasedMethod() {}
function evaluate(cb: unknown) { page.evaluate(cb); }
const alias = page.evaluate;
page.evaluate(pageEval);
locator.evaluate(locatorEval);
locator.evaluateAll(locatorEvalAll);
frame.evaluate(frameEval);
handle.evaluate(handleEval);
page.waitForFunction(waitFor);
evaluate(indirectWrapper);
local.evaluate(localLookalike);
fakePage.evaluate(sameNamedLocalInterface);
arbitrary.evaluate(unrecognizedInterface);
projected.evaluate(projectedReceiver);
page.evaluate('expression', wrongPosition);
page.route('**/*', routeCallback);
page.on('request', eventCallback);
unresolved.evaluate(unresolvedCallback);
alias(aliasedMethod);
`,
	);
	fixtureFile(
		root,
		'src/unresolved.js',
		`
function unresolvedJavaScriptCallback() {}
unresolvedTab.evaluate(unresolvedJavaScriptCallback);
`,
	);
	const cfg = createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.ts', '.js'] });
	const required = ['pageEval', 'locatorEval', 'locatorEvalAll', 'frameEval', 'handleEval', 'waitFor'];
	const ordinary = [
		'indirectWrapper',
		'localLookalike',
		'sameNamedLocalInterface',
		'unrecognizedInterface',
		'projectedReceiver',
		'wrongPosition',
		'routeCallback',
		'eventCallback',
		'unresolvedCallback',
		'aliasedMethod',
		'unresolvedJavaScriptCallback',
	];
	const defaults = singleUseFindings(cfg);
	const strict = singleUseFindings({ ...cfg, documentation: { required: { noInlineFunctions: true } } });
	for (const name of [...required, ...ordinary])
		assert.ok(
			defaults.some(f => f.name === name),
			`default: ${name}`,
		);
	for (const name of required) assert.ok(!strict.some(f => f.name === name), `serialized: ${name}`);
	for (const name of ordinary)
		assert.ok(
			strict.some(f => f.name === name),
			`ordinary: ${name}`,
		);
});

test('single-use fixing inlines typed DOM closest as the final returned record field', () => {
	const root = fixtureRoot('hygiene-single-use-dom-closest-record-');
	fixtureFile(
		root,
		'src/main.ts',
		`function context(target: Element) {
	const form = target.closest<HTMLFormElement>('form');
	return { action: 'submit', form };
}
`,
	);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	assert.equal(fixSingleUse(cfg), 1);
	const updated = fixtureText(root, 'src/main.ts');
	assert.doesNotMatch(updated, /const form/);
	assert.match(updated, /return \{ action: 'submit', form: \(target\.closest<HTMLFormElement>\('form'\)\) \}/);
	assert.equal(fixSingleUse(cfg), 0, 'the transform is idempotent');
});

test('single-use analysis reports CSS classes with one static consumer and recommends Tailwind', () => {
	const root = fixtureRoot('hygiene-single-use-css-class-');
	fixtureFile(root, 'src/styles.css', `.app-body { color: red; }\n.app-body button { color: blue; }\n.single-use { display: block; }\n.repeated { color: red; }\n`);
	fixtureFile(root, 'src/Layout.astro', `<body class="app-body repeated">\n<div class="single-use" />\n<div class="repeated" />\n</body>\n`);
	const findings = singleUseFindings(
		createHygieneCfg({
			root,
			sourceRoots: ['src'],
			extensions: ['.astro', '.ts'],
		}),
	);
	assert.deepEqual(
		findings.filter(f => f.file === 'src/styles.css').map(f => [f.name, f.line, f.decision]),
		[
			['app-body', 1, 'REVIEW'],
			['single-use', 3, 'REVIEW'],
		],
	);
	assert.equal(findings.find(f => f.name === 'app-body')?.autofixable, false);
	assert.match(findings.find(f => f.name === 'app-body')?.agentAction ?? '', /Tailwind/);
});

test('single-use CSS analysis ignores classes with dynamic or repeated uses', () => {
	const root = fixtureRoot('hygiene-single-use-css-class-review-');
	fixtureFile(root, 'src/styles.css', `.app-body { position: relative; }\n`);
	fixtureFile(root, 'src/Layout.astro', `<body class={\`app-body \${mode}\`}>\n</body>\n<div class="app-body" />\n`);
	assert.equal(
		singleUseFindings(
			createHygieneCfg({
				root,
				sourceRoots: ['src'],
				extensions: ['.astro', '.ts'],
			}),
		).some(f => f.name === 'app-body'),
		false,
	);
});

test('single-use fixing keeps a DOM closest binding when earlier record fields can run code', () => {
	const root = fixtureRoot('hygiene-single-use-dom-closest-effect-');
	const original = `function context(target: Element, action: () => string) {
	const form = target.closest<HTMLFormElement>('form');
	return { action: action(), form };
}
`;
	fixtureFile(root, 'src/main.ts', original);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	assert.ok(singleUseFindings(cfg).some(f => f.name === 'form' && f.decision === 'REVIEW'));
	assert.equal(fixSingleUse(cfg), 0);
	assert.equal(fixtureText(root, 'src/main.ts'), original);
});

test('single-use fixing keeps a closest binding with authored comments or non-DOM types', () => {
	const root = fixtureRoot('hygiene-single-use-closest-review-boundaries-');
	const commented = `function context(target: Element) {
	const form = target.closest<HTMLFormElement>('form');
	// Keep the lookup boundary visible.
	return { action: 'submit', form };
}
`;
	const custom = `function context(target: { closest: (selector: string) => Element | null }) {
	const form = target.closest('form');
	return { action: 'submit', form };
}
`;
	fixtureFile(root, 'src/commented.ts', commented);
	fixtureFile(root, 'src/custom.ts', custom);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	assert.equal(singleUseFindings(cfg).filter(f => f.name === 'form').length, 2);
	assert.equal(fixSingleUse(cfg), 0);
	assert.equal(fixtureText(root, 'src/commented.ts'), commented);
	assert.equal(fixtureText(root, 'src/custom.ts'), custom);
});

test('single-use fixing inlines the exact awaited boolean fallback into its guard', () => {
	const root = fixtureRoot('hygiene-single-use-awaited-fallback-');
	fixtureFile(
		root,
		'src/main.ts',
		`async function verify(run: () => Promise<void>) {
	const valid = await run().then(() => true).catch(() => false);
	if (!valid) throw new Error('invalid');
}
`,
	);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	assert.equal(fixSingleUse(cfg), 1);
	const updated = fixtureText(root, 'src/main.ts');
	assert.doesNotMatch(updated, /const valid/);
	assert.match(updated, /if \(!\(await run\(\)\.then\(\(\) => true\)\.catch\(\(\) => false\)\)\) throw/);
	assert.equal(fixSingleUse(cfg), 0, 'the transform is idempotent');
});

test('single-use fixing keeps modified promise fallback chains for review', () => {
	const root = fixtureRoot('hygiene-single-use-awaited-fallback-boundary-');
	const original = `async function verify(run: () => Promise<void>) {
	const valid = await run().then(() => true).catch(() => true);
	if (!valid) throw new Error('invalid');
}
`;
	fixtureFile(root, 'src/main.ts', original);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	assert.ok(singleUseFindings(cfg).some(f => f.name === 'valid' && f.decision === 'REVIEW'));
	assert.equal(fixSingleUse(cfg), 0);
	assert.equal(fixtureText(root, 'src/main.ts'), original);
});

test('root-wide single-use fixes ignore dependency files loaded by TypeScript', () => {
	const root = fixtureRoot('hygiene-single-use-node-modules-');
	const dependencyPath = 'node_modules/.pnpm/sample-package@1.0.0/node_modules/sample-package/index.ts';
	const dependencyText = 'const internalValue = 1;\nconst derivedValue = internalValue + 1;\nexport const exportedValue = derivedValue;\n';
	fixtureFile(root, dependencyPath, dependencyText);
	// hygiene-ignore single-use -- Keep the main source fixture path distinct from dependency and generated files.
	const mainPath = fixtureFile(root, 'src/main.ts', "import { exportedValue } from '../node_modules/.pnpm/sample-package@1.0.0/node_modules/sample-package/index';\nvoid exportedValue;\n");
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['.'],
		extensions: ['.ts'],
	});
	assert.deepEqual(srcFiles(cfg), [mainPath]);
	assert.equal(fixSingleUse(cfg), 0);
	assert.equal(fixtureText(root, dependencyPath), dependencyText);
});

test('single-use functions with attached prose require review and remain unchanged', () => {
	const root = fixtureRoot('hygiene-single-use-comments-');
	fixtureFile(
		root,
		'src/main.ts',
		`/*//////////////////////////////////////////////////
REGRESSIONS CONTRACTS
//////////////////////////////////////////////////*/
describe('fixture', () => {
  /** Walks configured source roots. */
  function walk(dir: string) { /* Keep this body reason. */ return [dir]; }
  /*//////////////////////////////////////////////////
  TESTS
  //////////////////////////////////////////////////*/
  for (const item of walk('src')) void item;
});
`,
	);
	assert.equal(fixSingleUse(createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.ts'] })), 0);
	const result = fixtureText(root, 'src/main.ts');
	assert.match(result, /REGRESSIONS CONTRACTS/);
	assert.match(result, /TESTS/);
	assert.match(result, /Walks configured source roots/);
	assert.match(result, /Keep this body reason/);
	assert.match(result, /function walk\(dir: string\)/);
	assert.equal((result.match(/Walks configured source roots/g) ?? []).length, 1);
	assert.equal(ts.createSourceFile('main.ts', result, ts.ScriptTarget.Latest, true).parseDiagnostics.length, 0);
});

test('single-use fixing preserves attached TSDoc for constants and types', () => {
	const root = fixtureRoot('hygiene-single-use-comment-kinds-');
	const orig = `/** Explains the displayed value. */
const greeting = 'hello';
/** Defines the wire payload. */
type Payload = { value: string };
const result: Payload = { value: greeting };
void result;
`;
	fixtureFile(root, 'src/main.ts', orig);
	assert.equal(fixSingleUse(createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.ts'] })), 0);
	assert.equal(fixtureText(root, 'src/main.ts'), orig);
	assert.equal(ts.createSourceFile('main.ts', orig, ts.ScriptTarget.Latest, true).parseDiagnostics.length, 0);
});

test('single-use analysis blocks function inlining and preserves attached TSDoc', () => {
	const root = fixtureRoot('hygiene-single-use-callable-tsdoc-');
	fixtureFile(
		root,
		'src/main.ts',
		`/** Reads the configured value. */
function readValue(value: string): string { return value; }
/** Transforms the configured value. */
const transformValue = (value: string): string => value;
const result = readValue('ready');
void result;
void result;
const transformed = transformValue(result);
void transformed;
void transformed;
`,
	);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	assert.deepEqual(
		singleUseFindings(cfg).map(({ name: n, decision: d }) => [n, d]),
		[
			['readValue', 'REVIEW'],
			['transformValue', 'REVIEW'],
		],
	);
	assert.equal(fixSingleUse(cfg), 0);
	const result = fixtureText(root, 'src/main.ts');
	assert.match(result, /\/\*\* Reads the configured value/);
	assert.match(result, /\/\*\* Transforms the configured value/);
	assert.match(result, /function readValue/);
	assert.match(result, /const transformValue/);
	assert.equal(ts.createSourceFile('main.ts', result, ts.ScriptTarget.Latest, true).parseDiagnostics.length, 0);
});

test('single-use analysis counts recursive function and arrow references', () => {
	const root = fixtureRoot('hygiene-single-use-recursion-');
	fixtureFile(
		root,
		'src/main.ts',
		`function walk(node: { child?: { child?: unknown } }): void {
		if (node.child) walk(node.child);
	}
	const visit = (depth: number): number => (depth > 0 ? visit(depth - 1) : 0);
	walk({ child: {} });
	void visit(2);
	`,
	);
	assert.deepEqual(
		singleUseFindings(createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.ts'] })).filter(({ name: n }) => n === 'walk' || n === 'visit'),
		[],
	);
});

test('single-use analysis excludes callback-captured and loop-repeated runtime references', () => {
	const root = fixtureRoot('hygiene-single-use-repeated-runtime-');
	fixtureFile(
		root,
		'src/main.ts',
		`const callbackRoot = '/callbacks';
const renderFile = (name: string): string => \`\${callbackRoot}/\${name}\`;
void ['one', 'two'].map(renderFile);
const loopRoot = '/loop';
for (const name of ['one', 'two']) {
  const suffix = '.md';
  void \`\${loopRoot}/\${name}\${suffix}\`;
}
const requireFromAstro = (specifier: string) => ({ specifier });
void ['astro', 'vite'].flatMap((dependency) => requireFromAstro(dependency));
const output = '/dist';
function copyRuntime(dir: string): string {
  if (dir.length > 1) copyRuntime(dir.slice(1));
  return \`\${output}/\${dir}\`;
}
void copyRuntime('/src');
`,
	);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	const findings = singleUseFindings(cfg);
	assert.deepEqual(
		findings.map(({ name: n }) => n),
		['suffix'],
	);
	assert.equal(findings[0]?.autofixable, true);
	assert.equal(fixSingleUse(cfg), 1);
	assert.doesNotMatch(fixtureText(root, 'src/main.ts'), /const suffix/);
});

test('single-use analysis blocks hook calls and other effectful initializers', () => {
	const root = fixtureRoot('hygiene-single-use-effects-');
	fixtureFile(
		root,
		'src/view.tsx',
		`import { useMemo } from 'react';
export function View({ enabled }: { enabled: boolean }) {
  const memo = useMemo(() => 1, []);
  const property = globalThis.location;
  return enabled ? <>{memo}{property.href}</> : null;
}
`,
	);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.tsx'],
	});
	const findings = singleUseFindings(cfg);
	assert.ok(findings.some(f => f.name === 'memo' && f.decision === 'REVIEW' && /hook order/.test(f.reason)));
	assert.ok(findings.some(f => f.name === 'property' && f.decision === 'REVIEW'));
	assert.equal(fixSingleUse(cfg), 0);
	assert.match(fixtureText(root, 'src/view.tsx'), /const memo = useMemo/);
});

test('single-use analysis preserves eager Vite glob registries at module scope', () => {
	const root = fixtureRoot('hygiene-single-use-eager-glob-');
	const src = `const eagerPages = import.meta.glob('./pages/**/index.md', { eager: true });
const lazyPages = import.meta.glob('./pages/**/preview.md');
function readPage(path: string) { return eagerPages[path]; }
function loadPage(path: string) { return lazyPages[path]; }
`;
	fixtureFile(root, 'src/local-development.ts', src);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	const findings = singleUseFindings(cfg);
	assert.equal(
		findings.some(f => f.name === 'eagerPages'),
		false,
	);
	assert.equal(findings.find(f => f.name === 'lazyPages')?.decision, 'REVIEW');
	assert.equal(fixSingleUse(cfg), 0);
	assert.equal(fixtureText(root, 'src/local-development.ts'), src);
});

test('single-use agent actions name the actual unsafe boundary without irrelevant React guidance', () => {
	const root = fixtureRoot('hygiene-single-use-agent-actions-');
	fixtureFile(root, 'src/script.mjs', `const setting = process.env.SETTING;\nconsole.log(setting);\n`);
	fixtureFile(root, 'src/helpers.ts', `const offset = 1;\nexport function addOffset(value: number) { return value + offset; }\n`);
	fixtureFile(root, 'src/consumer.ts', `import { addOffset } from './helpers';\nconsole.log(addOffset(1));\n`);
	const findings = singleUseFindings(
		createHygieneCfg({
			root,
			sourceRoots: ['src'],
			extensions: ['.mjs', '.ts'],
		}),
	);
	const scriptAction = findings.find(f => f.name === 'setting')?.agentAction ?? '';
	const crossFileAction = findings.find(f => f.name === 'addOffset')?.agentAction ?? '';
	assert.doesNotMatch(scriptAction, /hook order/i);
	assert.match(scriptAction, /evaluation order and timing/);
	assert.match(crossFileAction, /declaring module/);
	assert.match(crossFileAction, /module-local dependencies/);
});

test('single-use analysis classifies pure data, runtime boundaries, callable declarations, large values, and type consumers', () => {
	const root = fixtureRoot('hygiene-single-use-classify-');
	fixtureFile(
		root,
		'src/main.ts',
		`export {};
const pureObject = { value: true };
const pureArray = [true];
const pureString = 'value';
const pureNumber = 1;
const pureTrue = true;
const pureFalse = false;
const pureNull = null;
const runtimeCall = makeValue();
const runtimeNew = new Date();
const runtimeAwait = await Promise.resolve(true);
const arrowFunction = () => true;
const expressionFunction = function named() { return true; };
const reviewExpression = left + right;
const largeLiteral = '${'x'.repeat(801)}';
function helper() { return true; }
export function publicHelper() { return true; }
const noInitializer: any;
type InlineType = { value: string };
interface InlineInterface { value: string; }
const twice = { value: true };
const unused = { value: true };
const typed: InlineType = { value: 'x' };
const interfaced: InlineInterface = { value: 'x' };
void [pureObject, pureArray, pureString, pureNumber, pureTrue, pureFalse, pureNull, runtimeCall, runtimeNew, runtimeAwait, arrowFunction, expressionFunction, reviewExpression, largeLiteral, helper, publicHelper, noInitializer, typed, interfaced, twice];
void twice;
`,
	);
	const findings = new Map(singleUseFindings(createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.ts'] })).map(f => [f.name, f]));
	for (const name of ['pureObject', 'pureArray', 'pureString', 'pureNumber', 'pureTrue', 'pureFalse', 'pureNull', 'noInitializer', 'InlineType', 'InlineInterface'])
		assert.ok(findings.has(name), name);
	for (const name of ['pureString', 'pureNumber', 'pureTrue', 'pureFalse', 'pureNull']) assert.equal(findings.get(name).decision, 'INLINE', name);
	for (const name of ['pureObject', 'pureArray', 'arrowFunction', 'expressionFunction', 'helper', 'reviewExpression', 'largeLiteral']) assert.equal(findings.get(name).decision, 'REVIEW', name);
	for (const name of ['runtimeCall', 'runtimeNew', 'noInitializer']) assert.equal(findings.get(name).decision, 'REVIEW', name);
	assert.equal(findings.get('publicHelper').decision, 'REVIEW');
	assert.equal(findings.get('runtimeAwait').decision, 'REVIEW');
	assert.equal(findings.get('InlineType').decision, 'INLINE');
	assert.equal(findings.get('InlineInterface').decision, 'INLINE');
	assert.equal(findings.has('twice'), false);
	assert.equal(findings.has('unused'), false);
});

test('single-use fixes inline literals nested in exported functions', () => {
	const root = fixtureRoot('hygiene-single-use-nested-public-function-');
	// hygiene-ignore single-use -- Capture the original fixture text before the tested transformation changes or compares it.
	const orig = `export function createDocument() {
	const tableWidth = 9706;
	return tableWidth;
}
export const documentWidth = createDocument();
`;
	fixtureFile(root, 'src/document.ts', orig);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	const findings = singleUseFindings(cfg);
	assert.equal(findings.find(({ name: n }) => n === 'tableWidth')?.autofixable, true);
	assert.equal(findings.find(({ name: n }) => n === 'createDocument')?.autofixable, false);
	assert.equal(fixSingleUse(cfg), 1);
	const updated = fixtureText(root, 'src/document.ts');
	assert.match(updated, /export function createDocument/);
	assert.doesNotMatch(updated, /const tableWidth/);
	assert.match(updated, /return \(9706\);/);
});

test('single-use analysis marks generated declarations for generator review', () => {
	const root = fixtureRoot('hygiene-single-use-generated-source-');
	const orig = `/**\n * This file has been generated by FixtureBuilder.\n */
export type Payload = { value: string };
const payload: Payload = { value: 'ready' };
void payload;
`;
	fixtureFile(root, 'src/generated.ts', orig);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	const finding = singleUseFindings(cfg).find(({ name: n }) => n === 'Payload');
	assert.equal(finding?.autofixable, false);
	assert.match(finding?.reason ?? '', /generated source/);
	assert.match(finding?.agentAction ?? '', /generator/);
	assert.equal(fixSingleUse(cfg), 0);
	assert.equal(fixtureText(root, 'src/generated.ts'), orig);
});

test('single-use analysis marks module exports for contract review', () => {
	const root = fixtureRoot('hygiene-single-use-module-export-');
	const orig = `export type PublicPayload = { value: string };
const payload: PublicPayload = { value: 'ready' };
void payload;
`;
	fixtureFile(root, 'src/public.ts', orig);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	const finding = singleUseFindings(cfg).find(({ name: n }) => n === 'PublicPayload');
	assert.equal(finding?.autofixable, false);
	assert.match(finding?.reason ?? '', /external contract/);
	assert.match(finding?.agentAction ?? '', /external consumers/);
	assert.equal(fixSingleUse(cfg), 0);
	assert.equal(fixtureText(root, 'src/public.ts'), orig);
});

test('single-use analysis counts cross-file consumers but ignores import syntax itself and honors include roots', () => {
	const root = fixtureRoot('hygiene-single-use-scope-');
	fixtureFile(root, 'src/types.ts', 'export type Payload = { value: string };\nexport const data = { value: true };\n');
	fixtureFile(root, 'src/consumer.ts', `import type { Payload } from '@/types';\nimport { data } from '@/types';\nconst payload: Payload = { value: 'ok' };\nvoid [payload, data];\n`);
	fixtureFile(root, 'src/ambient.d.ts', 'declare global { var API_KEY: string; }\nexport {};\n');
	fixtureFile(root, 'included/consumer.ts', 'const included = true;\nvoid included;\n');
	const findings = singleUseFindings(
		createHygieneCfg({
			root,
			sourceRoots: ['src'],
			includeRoots: ['included'],
			extensions: ['.ts'],
			aliases: { '@/': 'src/' },
		}),
	);
	assert.deepEqual(
		findings.map(f => f.name),
		['included', 'Payload', 'data', 'payload'],
	);
	assert.equal(
		findings.some(f => f.name === 'API_KEY'),
		false,
	);
});

test('single-use type fixing preserves exported aliases and interfaces with one consumer', () => {
	const root = fixtureRoot('hygiene-single-use-fix-');
	fixtureFile(root, 'src/types.ts', `export type Payload = { value: string };\nexport interface Result { ok: boolean; }\n`);
	fixtureFile(
		root,
		'src/consumer.ts',
		`import type { Payload, Extra } from './types';
import type { Result } from './types';
const payload: Payload = { value: 'ok' };
const result: Result = { ok: true };
void [payload, result];
`,
	);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	const changedFiles = new Set();
	assert.equal(fixSingleUse(cfg, changedFiles), 0);
	assert.deepEqual([...changedFiles], []);
	assert.match(fixtureText(root, 'src/types.ts'), /export type Payload/);
	assert.match(fixtureText(root, 'src/types.ts'), /export interface Result/);
	const consumer = fixtureText(root, 'src/consumer.ts');
	assert.match(consumer, /import type \{ Payload, Extra \} from '\.\/types';/);
	assert.match(consumer, /import type \{ Result \}/);
	assert.match(consumer, /: Payload|: Result/);
	assert.match(consumer, /void \[payload, result\]/);
	assert.equal(ts.createSourceFile('consumer.ts', consumer, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS).parseDiagnostics.length, 0);
	assert.equal(fixSingleUseTypes(cfg), 0);
});
for (const [fixerName, fixer] of [
	['fixSingleUseDecs', runSingleUseDecs],
	['fixSingleUseTypes', fixSingleUseTypes],
]) {
	test(`${fixerName} preserves exported application and UI contracts`, () => {
		const root = fixtureRoot(`hygiene-single-use-public-types-${fixerName}-`);
		const publicTypes = `export type MoveGroup = { id: string };
export type HygieneFilter = 'all' | 'saved';
export type ActionVariant = 'primary' | 'secondary';
export type SurfaceVariant = 'default' | 'subtle';
export interface SpotifyUser { id: string; displayName: string; }
export type ButtonProps = { variant: 'primary' | 'secondary' };
export type ButtonVariant = 'primary' | 'secondary';
export type CardVariant = 'compact' | 'expanded';
`;
		fixtureFile(root, 'src/public-types.ts', publicTypes);
		fixtureFile(
			root,
			'src/consumer.ts',
			`import type { MoveGroup, HygieneFilter, ActionVariant, SurfaceVariant, SpotifyUser, ButtonProps, ButtonVariant, CardVariant } from './public-types';
export function consumeContracts(
	group: MoveGroup,
	filter: HygieneFilter,
	action: ActionVariant,
	surface: SurfaceVariant,
	user: SpotifyUser,
	button: ButtonProps,
	buttonVariant: ButtonVariant,
	cardVariant: CardVariant,
) {
	return [group.id, filter, action, surface, user.displayName, button.variant, buttonVariant, cardVariant];
}
`,
		);
		// hygiene-ignore single-use -- Snapshot consumer source before the fixer changes cross-file declarations.
		const origConsumer = fixtureText(root, 'src/consumer.ts');
		fixer(createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.ts'] }));
		assert.equal(fixtureText(root, 'src/public-types.ts'), publicTypes);
		const consumer = fixtureText(root, 'src/consumer.ts');
		for (const name of ['MoveGroup', 'HygieneFilter', 'ActionVariant', 'SurfaceVariant', 'SpotifyUser', 'ButtonProps', 'ButtonVariant', 'CardVariant'])
			assert.match(consumer, new RegExp(`\\b${name}\\b`));
		assert.equal(consumer, origConsumer);
		assert.equal(ts.createSourceFile('consumer.ts', consumer, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS).parseDiagnostics.length, 0);
	});
}
test('single-use type fixing preserves exported declarations in grouped imports', () => {
	const root = fixtureRoot('hygiene-single-use-grouped-types-');
	fixtureFile(root, 'src/types.ts', `export type First = { first: string };\nexport type Second = { second: number };\nexport interface Third { third: boolean; }\nexport type Retained = string;\n`);
	fixtureFile(
		root,
		'src/consumer.ts',
		`import type { First, Second, Third, Retained } from './types';\nconst first: First = { first: 'ok' };\nconst second: Second = { second: 2 };\nconst third: Third = { third: true };\nvoid [first, second, third];\n`,
	);
	assert.equal(fixSingleUse(createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.ts'] })), 0);
	const consumer = fixtureText(root, 'src/consumer.ts');
	assert.match(consumer, /import type \{ First, Second, Third, Retained \} from '\.\/types';/);
	assert.match(consumer, /: (?:First|Second|Third)\b/);
	assert.equal(ts.createSourceFile('consumer.ts', consumer, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS).parseDiagnostics.length, 0);
	assert.deepEqual(
		ts
			.getPreEmitDiagnostics(
				ts.createProgram([`${root}/src/types.ts`, `${root}/src/consumer.ts`], {
					module: ts.ModuleKind.ESNext,
					moduleResolution: ts.ModuleResolutionKind.Bundler,
					strict: true,
					noEmit: true,
				}),
			)
			.map(d => ts.flattenDiagnosticMessageText(d.messageText, '\n')),
		[],
	);
});

test('single-use type analysis distinguishes same-named declarations by resolved symbol', () => {
	const root = fixtureRoot('hygiene-single-use-same-name-');
	fixtureFile(root, 'src/first.ts', `export type Payload = { first: string };\n`);
	fixtureFile(root, 'src/second.ts', `export type Payload = { second: number };\n`);
	fixtureFile(root, 'src/consumer.ts', `import type { Payload } from './second';\nconst payload: Payload = { second: 1 };\nvoid payload;\n`);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	assert.deepEqual(
		singleUseFindings(cfg)
			.filter(f => f.name === 'Payload')
			.map(({ file: f }) => f),
		['src/second.ts'],
	);
	assert.equal(fixSingleUse(cfg), 0);
	assert.match(fixtureText(root, 'src/first.ts'), EXPORT_TYPE_PAYLOAD_REGEX);
	assert.match(fixtureText(root, 'src/second.ts'), EXPORT_TYPE_PAYLOAD_REGEX);
	assert.match(fixtureText(root, 'src/consumer.ts'), /: Payload/);
});

test('single-use type fixing substitutes generic alias and interface arguments', () => {
	const root = fixtureRoot('hygiene-single-use-generic-');
	fixtureFile(root, 'src/types.ts', `export type Prepared<T> = { value: T };\nexport interface Wrapped<T> { item: T; }\n`);
	fixtureFile(
		root,
		'src/consumer.ts',
		`import type { Prepared, Wrapped } from './types';\nconst prepared: Prepared<string> = { value: 'ready' };\nconst wrapped: Wrapped<number> = { item: 1 };\nvoid [prepared, prepared, wrapped, wrapped];\n`,
	);
	assert.equal(fixSingleUse(createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.ts'] })), 0);
	const consumer = fixtureText(root, 'src/consumer.ts');
	assert.match(consumer, /Prepared<string>/);
	assert.match(consumer, /Wrapped<number>/);
	assert.equal(ts.createSourceFile('consumer.ts', consumer, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS).parseDiagnostics.length, 0);
});

test('single-use type fixing expands generic references through namespace imports', () => {
	const root = fixtureRoot('hygiene-single-use-namespace-generic-');
	fixtureFile(root, 'src/types.ts', `export type Prepared<T> = { value: T };\n`);
	fixtureFile(root, 'src/consumer.ts', `import * as Types from './types';\nconst prepared: Types.Prepared<string> = { value: 'ready' };\nvoid [prepared, prepared];\n`);
	assert.equal(fixSingleUse(createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.ts'] })), 0);
	const consumer = fixtureText(root, 'src/consumer.ts');
	assert.match(consumer, /Types\.Prepared<string>/);
	assert.equal(ts.createSourceFile('consumer.ts', consumer, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS).parseDiagnostics.length, 0);
});

test('single-use export consumers include namespace members used in Astro markup', () => {
	const root = fixtureRoot('hygiene-single-use-astro-namespace-markup-');
	fixtureFile(root, 'src/lib/ui-classes.ts', `export const CLASS_USED = 'used';\nexport const CLASS_UNUSED = 'unused';\n`);
	fixtureFile(root, 'src/pages/index.astro', `---\nimport * as SharedClasses from '@lib/ui-classes';\n---\n<div class={SharedClasses.CLASS_USED}></div>\n`);
	assert.equal(
		fixSingleUse(
			createHygieneCfg({
				root,
				sourceRoots: ['src'],
				extensions: ['.ts', '.astro'],
				aliases: { '@lib/*': 'src/lib/*' },
			}),
		),
		0,
	);
	const classes = fixtureText(root, 'src/lib/ui-classes.ts');
	assert.match(classes, /CLASS_USED/);
	assert.match(classes, /CLASS_UNUSED/);
});

test('single-use fixing inlines only primitive constants and leaves object identity intact', () => {
	const root = fixtureRoot('hygiene-single-use-no-fix-');
	// hygiene-ignore single-use -- Keep this source fixture path named so the test can identify the exact file under inspection.
	const file = fixtureFile(
		root,
		'src/main.ts',
		`type Reused = { value: string };
const first: Reused = { value: 'a' };
const second: Reused = { value: 'b' };
const pure = true;
const pureArray = ['one', 'two'];
const sharedItem = { value: true };
void [first, second, pure, pureArray];
void { sharedItem, nested: { ...sharedItem } };
`,
	);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	assert.equal(fixSingleUse(cfg), 1);
	const updated = fixtureText(root, 'src/main.ts');
	assert.equal(updated.includes('const pure ='), false);
	assert.equal(updated.includes('const pureArray ='), true);
	assert.equal(updated.includes('const sharedItem ='), true);
	assert.match(updated, /void \[first, second, \(true\), pureArray\]/);
	assert.equal(singleUseFindings(cfg).find(f => f.name === 'pureArray')?.decision, 'REVIEW');
	assert.equal(fixSingleUseTypes(cfg), 0);
	assert.equal(file.endsWith('src/main.ts'), true);
});

test('single-use fixing inlines stable const aliases but preserves mutable and shadowed bindings', () => {
	const root = fixtureRoot('hygiene-single-use-stable-alias-');
	fixtureFile(
		root,
		'src/stable.ts',
		`export {};
type Value = { ready: boolean };
function getValue(): Value { return { ready: true }; }
function consume(value: Value): Value { return value; }
const source = getValue();
const alias = source;
function readLater() { return consume(alias); }
void source;
readLater();
`,
	);
	fixtureFile(
		root,
		'src/mutable.ts',
		`export {};
let source = 1;
const alias = source;
source = 2;
function consume(value: number) { return value; }
consume(alias);
void source;
`,
	);
	fixtureFile(
		root,
		'src/shadowed.ts',
		`export {};
const source = 'outer';
const alias = source;
function read(source: string) { return alias; }
void read('inner');
void source;
`,
	);
	fixtureFile(
		root,
		'src/tdz.ts',
		`export {};
const alias = source;
const source = 1;
function consume(value: number) { return value; }
consume(alias);
void source;
`,
	);
	fixtureFile(root, 'src/imported.ts', `export const source = 1;\n`);
	fixtureFile(
		root,
		'src/import-alias.ts',
		`export {};
import { source } from './imported';
const alias = source;
function consume(value: number) { return value; }
consume(alias);
`,
	);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	const findings = new Map(singleUseFindings(cfg).map(({ file: f, name: n, autofixable: a }) => [`${f}:${n}`, a]));
	assert.equal(findings.get('src/stable.ts:alias'), true);
	assert.equal(findings.get('src/mutable.ts:alias'), false);
	assert.equal(findings.get('src/shadowed.ts:alias'), false);
	assert.equal(findings.get('src/tdz.ts:alias'), false);
	assert.equal(findings.get('src/import-alias.ts:alias'), false);
	assert.equal(fixSingleUse(cfg), 1);
	const stable = fixtureText(root, 'src/stable.ts');
	assert.doesNotMatch(stable, /const alias = source/u);
	assert.match(stable, /consume\(\(source\)\)/u);
	assert.equal(ts.createSourceFile('stable.ts', stable, ts.ScriptTarget.Latest, true).parseDiagnostics.length, 0);
	assert.equal(fixSingleUse(cfg), 0);
	assert.match(fixtureText(root, 'src/mutable.ts'), /const alias = source/u);
	assert.match(fixtureText(root, 'src/shadowed.ts'), /const alias = source/u);
	assert.match(fixtureText(root, 'src/tdz.ts'), /const alias = source/u);
	assert.match(fixtureText(root, 'src/import-alias.ts'), /const alias = source/u);
});

test('single-use fixing moves initializers only to an immediate first-evaluation use', () => {
	const root = fixtureRoot('hygiene-single-use-immediate-value-');
	fixtureFile(
		root,
		'src/direct.ts',
		`function readSnapshot() { return { ready: true }; }
function build() {
  const snapshot = readSnapshot();
  return snapshot;
}
`,
	);
	fixtureFile(
		root,
		'src/nested.ts',
		`function readSnapshot() { return { ready: true }; }
function otherValue() { return { ready: false }; }
function merge(first: unknown, second: unknown) { return [first, second]; }
function build() {
  const nestedValue = readSnapshot();
  return merge(otherValue(), nestedValue);
}
`,
	);
	fixtureFile(
		root,
		'src/separated.ts',
		`function readSnapshot() { return { ready: true }; }
function recordBoundary() {}
function build() {
  const separatedValue = readSnapshot();
  recordBoundary();
  return separatedValue;
}
`,
	);
	fixtureFile(
		root,
		'src/deferred.ts',
		`function readSnapshot() { return { ready: true }; }
function build() {
  const deferredValue = readSnapshot();
  return () => deferredValue;
}
`,
	);
	fixtureFile(
		root,
		'src/awaited.ts',
		`async function readSnapshot() { return { ready: true }; }
async function build() {
  const awaitedValue = await readSnapshot();
  return awaitedValue.ready;
}
`,
	);
	fixtureFile(
		root,
		'src/member.ts',
		`async function readRows() { return [{ ready: true }]; }
async function build() {
  const rows = await readRows();
  return rows[0].ready;
}
`,
	);
	fixtureFile(
		root,
		'src/first-operand.ts',
		`function loadFirst() { return { value: 1 }; }
function loadSecond() { return 2; }
function build() {
  const first = loadFirst();
  return first.value + loadSecond();
}
`,
	);
	fixtureFile(
		root,
		'src/later-operand.ts',
		`function loadValue() { return 1; }
function prepare() { return 2; }
function build() {
  const later = loadValue();
  return prepare() + later;
}
`,
	);
	fixtureFile(
		root,
		'src/argument.ts',
		`function loadValue() { return 1; }
function combine(value: number) { return value; }
function build() {
  const argument = loadValue();
  return combine(argument);
}
`,
	);
	fixtureFile(
		root,
		'src/conditional.ts',
		`function loadValue() { return 1; }
function build(condition: boolean) {
  const branch = loadValue();
  return condition ? branch : 0;
}
`,
	);
	fixtureFile(
		root,
		'src/method-binding.ts',
		`const service = { read() { return true; } };
function build() {
  const callback = service.read;
  return callback();
}
`,
	);
	fixtureFile(
		root,
		'src/dynamic.ts',
		`function readSnapshot() { return { ready: true }; }
function build() {
  const dynamicValue = readSnapshot();
  eval('dynamicValue');
  return dynamicValue;
}
`,
	);
	fixtureFile(
		root,
		'src/commented.ts',
		`function readSnapshot() { return { ready: true }; }
function build() {
  const commentedValue = readSnapshot(); // Keep this declaration boundary visible.
  return commentedValue;
}
`,
	);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	const findings = new Map(singleUseFindings(cfg).map(({ file: f, name: n, autofixable: a }) => [`${f}:${n}`, a]));
	assert.equal(findings.get('src/direct.ts:snapshot'), true);
	assert.equal(findings.get('src/nested.ts:nestedValue'), false);
	assert.equal(findings.get('src/separated.ts:separatedValue'), false);
	assert.equal(findings.get('src/deferred.ts:deferredValue'), false);
	assert.equal(findings.get('src/awaited.ts:awaitedValue'), true);
	assert.equal(findings.get('src/member.ts:rows'), true);
	assert.equal(findings.get('src/first-operand.ts:first'), true);
	assert.equal(findings.get('src/later-operand.ts:later'), false);
	assert.equal(findings.get('src/argument.ts:argument'), false);
	assert.equal(findings.get('src/conditional.ts:branch'), false);
	assert.equal(findings.get('src/method-binding.ts:callback'), false);
	assert.equal(findings.get('src/dynamic.ts:dynamicValue'), false);
	assert.equal(findings.get('src/commented.ts:commentedValue'), false);
	assert.equal(fixSingleUse(cfg), 4);
	assert.match(fixtureText(root, 'src/direct.ts'), /return \(readSnapshot\(\)\);/u);
	assert.match(fixtureText(root, 'src/nested.ts'), /const nestedValue = readSnapshot\(\)/u);
	assert.match(fixtureText(root, 'src/awaited.ts'), /return \(await readSnapshot\(\)\)\.ready;/u);
	assert.match(fixtureText(root, 'src/member.ts'), /return \(await readRows\(\)\)\[0\]\.ready;/u);
	assert.match(fixtureText(root, 'src/first-operand.ts'), /return \(loadFirst\(\)\)\.value \+ loadSecond\(\);/u);
	assert.match(fixtureText(root, 'src/later-operand.ts'), /const later = loadValue\(\)/u);
	assert.match(fixtureText(root, 'src/argument.ts'), /const argument = loadValue\(\)/u);
	assert.match(fixtureText(root, 'src/conditional.ts'), /const branch = loadValue\(\)/u);
	assert.match(fixtureText(root, 'src/method-binding.ts'), /const callback = service\.read/u);
	assert.match(fixtureText(root, 'src/commented.ts'), /Keep this declaration boundary visible/u);
	assert.equal(ts.createSourceFile('direct.ts', fixtureText(root, 'src/direct.ts'), ts.ScriptTarget.Latest, true).parseDiagnostics.length, 0);
});

test('single-use fixing inlines data-only object arguments only at module call boundaries', () => {
	const root = fixtureRoot('hygiene-single-use-call-literal-');
	fixtureFile(
		root,
		'src/main.ts',
		`const viewportOptions = {
  tag: "@viewport:xl",
  annotation: { type: "viewport-reason", description: "Desktop editor." },
} as const;
registerTest("desktop", viewportOptions, () => {});
const deferredOptions = { tag: "@viewport:xl" } as const;
const typedOptions: { tag: string } = { tag: "@viewport:typed" };
registerTest("typed", typedOptions, () => {});
function registerLater() {
  registerTest("deferred", deferredOptions, () => {});
}
`,
	);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	const findings = singleUseFindings(cfg);
	assert.equal(findings.find(({ name: n }) => n === 'viewportOptions')?.autofixable, true);
	assert.equal(findings.find(({ name: n }) => n === 'deferredOptions')?.decision, 'REVIEW');
	assert.equal(findings.find(({ name: n }) => n === 'typedOptions')?.decision, 'REVIEW');
	assert.equal(fixSingleUse(cfg), 1);
	const updated = fixtureText(root, 'src/main.ts');
	assert.doesNotMatch(updated, /const viewportOptions/u);
	assert.match(updated, /registerTest\("desktop", \(\{/u);
	assert.match(updated, /description: "Desktop editor\."\s*\},\s*\} as const\),/u);
	assert.match(updated, /const deferredOptions =/u);
	assert.match(updated, /registerTest\("deferred", deferredOptions/u);
	assert.match(updated, /const typedOptions: \{ tag: string \}/u);
	assert.match(updated, /registerTest\("typed", typedOptions/u);
	assert.equal(fixSingleUse(cfg), 0);
	assert.equal(fixtureText(root, 'src/main.ts'), updated);
});
for (const [fixerName, fixer] of [
	['fixSingleUseDecs', runSingleUseDecs],
	['fixSingleUseTypes', fixSingleUseTypes],
]) {
	test(`${fixerName} inlines adjacent static configuration at a default export`, () => {
		const root = fixtureRoot(`hygiene-single-use-default-config-${fixerName}-`);
		fixtureFile(
			root,
			'src/config.mjs',
			`import * as prettierPluginAstro from 'prettier-plugin-astro';
/* CONFIG */
const cfg = {
	$schema: 'http://json.schemastore.org/prettierrc',
	plugins: [prettierPluginAstro],
	overrides: [{ files: ['*.ts'], options: { parser: 'typescript' } }],
};
export default cfg;
`,
		);
		const cfg = createHygieneCfg({
			root,
			sourceRoots: ['src'],
			extensions: ['.mjs'],
		});
		assert.equal(singleUseFindings(cfg).find(({ name: n }) => n === 'cfg')?.autofixable, true);
		assert.equal(fixer(cfg), 1);
		const updated = fixtureText(root, 'src/config.mjs');
		assert.doesNotMatch(updated, /const cfg\b/u);
		assert.match(updated, /\/\* CONFIG \*\/\s*export default \{/u);
		assert.match(updated, /plugins: \[prettierPluginAstro\]/u);
		assert.match(updated, /files: \['\*\.ts'\]/u);
		assert.equal(ts.createSourceFile('config.mjs', updated, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS).parseDiagnostics.length, 0);
		assert.equal(fixer(cfg), 0);
		assert.equal(fixtureText(root, 'src/config.mjs'), updated);
	});
}
test('single-use analysis rejects default-export inlining across execution or comment boundaries', () => {
	const root = fixtureRoot('hygiene-single-use-default-config-boundaries-');
	fixtureFile(root, 'src/dynamic.mjs', `const cfg = buildConfig();\nexport default cfg;\n`);
	fixtureFile(root, 'src/separated.mjs', `const cfg = { enabled: true };\nrunSetup();\nexport default cfg;\n`);
	fixtureFile(root, 'src/commented.mjs', `const cfg = { /* preserve authored note */ enabled: true };\nexport default cfg;\n`);
	fixtureFile(root, 'src/gapped-comment.mjs', `const cfg = { enabled: true }; // preserve boundary note\nexport default cfg;\n`);
	fixtureFile(root, 'src/named-and-default.mjs', `export const cfg = { enabled: true };\nexport default cfg;\n`);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.mjs'],
	});
	const findings = new Map(singleUseFindings(cfg).map(({ file: f, name: n, autofixable: a }) => [`${f}:${n}`, a]));
	assert.equal(findings.size, 5);
	for (const file of ['src/dynamic.mjs', 'src/separated.mjs', 'src/commented.mjs', 'src/gapped-comment.mjs', 'src/named-and-default.mjs']) {
		assert.equal(findings.get(`${file}:cfg`), false, file);
	}
	assert.equal(fixSingleUse(cfg), 0);
	assert.match(fixtureText(root, 'src/dynamic.mjs'), /const cfg = buildConfig\(\)/u);
	assert.match(fixtureText(root, 'src/separated.mjs'), /const cfg = \{ enabled: true \}/u);
	assert.match(fixtureText(root, 'src/commented.mjs'), /preserve authored note/u);
	assert.match(fixtureText(root, 'src/gapped-comment.mjs'), /preserve boundary note/u);
});

test('single-use autofix batches every independent safe declaration in one pass', () => {
	const root = fixtureRoot('hygiene-single-use-batch-');
	fixtureFile(
		root,
		'src/main.ts',
		`const label = 'ready';
const retryCount = 3;
const available = true;
export const status = [label, retryCount, available];
`,
	);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	assert.equal(singleUseFindings(cfg).filter(f => f.autofixable).length, 3);
	assert.equal(fixSingleUse(cfg), 1);
	const updated = fixtureText(root, 'src/main.ts');
	assert.doesNotMatch(updated, /const (?:label|retryCount|available)\b/u);
	assert.match(updated, /export const status = \[\('ready'\), \(3\), \(true\)\]/u);
	assert.deepEqual(singleUseFindings(cfg), []);
	assert.equal(fixSingleUse(cfg), 0);
	assert.equal(fixtureText(root, 'src/main.ts'), updated);
});

test('single-use fixing inlines static queries from actual Playwright receiver types', () => {
	const root = fixtureRoot('hygiene-single-use-playwright-query-');
	fixtureFile(root, 'node_modules/playwright-core/package.json', JSON.stringify({ name: 'playwright-core', types: 'types.d.ts' }));
	fixtureFile(
		root,
		'node_modules/playwright-core/types.d.ts',
		`export interface Locator {
  getByRole(role: string, options?: { name?: string | RegExp }): Locator;
  locator(selector: string): Locator;
  first(): Locator;
  click(): Promise<void>;
}
export interface Page extends Locator {}
`,
	);
	fixtureFile(
		root,
		'src/main.spec.ts',
		`import type { Page } from 'playwright-core';
async function inspect(page: Page, selector: string) {
  const saveButton = page.getByRole('button', { name: 'Save' });
  await saveButton.click();
  const dynamic = page.locator(selector).first();
  await dynamic.click();
}
async function inspectLocal(page: { getByRole(role: string, options?: { name?: string }): { click(): Promise<void> } }) {
  const localButton = page.getByRole('button', { name: 'Save' });
  await localButton.click();
}
async function runInspection(page: Page) {
  await inspect(page, 'dynamic');
}
`,
	);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	const findings = singleUseFindings(cfg);
	assert.equal(findings.find(f => f.name === 'saveButton')?.autofixable, true);
	assert.equal(findings.find(f => f.name === 'dynamic')?.autofixable, false);
	assert.equal(findings.find(f => f.name === 'localButton')?.autofixable, false);
	assert.equal(fixSingleUse(cfg), 1);
	const updated = fixtureText(root, 'src/main.spec.ts');
	assert.match(updated, /await \(?page\.getByRole\('button', \{ name: 'Save' \}\)\)?\.click\(\)/u);
	assert.match(updated, /const dynamic = page\.locator\(selector\)\.first\(\)/u);
	assert.match(updated, /const localButton = page\.getByRole\('button', \{ name: 'Save' \}\)/u);
});

test('single-use inlining removes the declaration line without leaving indentation whitespace', () => {
	const root = fixtureRoot('hygiene-single-use-line-removal-');
	fixtureFile(
		root,
		'src/main.ts',
		`function write(value: string) { return value; }
function run() {
	const label = 'ready';
	write(label);
}
`,
	);
	assert.equal(fixSingleUse(createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.ts'] })), 1);
	const updated = fixtureText(root, 'src/main.ts');
	assert.match(updated, /function run\(\) \{\n\twrite\(\('ready'\)\);\n\}/u);
	assert.doesNotMatch(updated, /^[\t ]+$/mu);
});

test('single-use fixing leaves typed variables that depend on imported types intact', () => {
	const root = fixtureRoot('hygiene-single-use-imported-type-');
	fixtureFile(root, 'src/types.ts', `export type ReportRun = { results: string[] };\n`);
	fixtureFile(
		root,
		'src/main.ts',
		`import type { ReportRun } from './types.js';\nconst run: ReportRun = { results: [] };\nwrite(run);\nexport function record(value: ReportRun): void { void value; }\n`,
	);
	assert.equal(fixSingleUse(createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.ts'] })), 0);
	assert.match(fixtureText(root, 'src/main.ts'), /import type \{ ReportRun \}/);
	assert.match(fixtureText(root, 'src/main.ts'), /const run: ReportRun/);
});

test('single-use fixing preserves explicit annotations that select overloads', () => {
	const root = fixtureRoot('hygiene-single-use-explicit-overload-type-');
	fixtureFile(
		root,
		'src/main.ts',
		"declare function select(value: 'ready'): 'literal';\n" +
			"declare function select(value: string): 'broad';\n" +
			"const value: string = 'ready';\n" +
			"const selected: 'broad' = select(value);\n" +
			'void selected;\n',
	);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});

	assert.equal(fixSingleUse(cfg), 0);
	assert.match(fixtureText(root, 'src/main.ts'), /const value: string = 'ready'/);
	assert.equal(singleUseFindings(cfg).find(f => f.name === 'value')?.reason, 'inlining could change overload or generic call resolution');
});

test('single-use fixing leaves nested object identities behind for review', () => {
	const root = fixtureRoot('hygiene-single-use-nested-');
	fixtureFile(
		root,
		'src/main.ts',
		`export function View() {
		const improvementCards = [{ key: 'one' }, { key: 'two' }] as const;
		return improvementCards.map((card) => card.key).join(',');
	}
`,
	);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	assert.deepEqual(
		singleUseFindings(cfg).map(f => f.name),
		['improvementCards'],
	);
	assert.equal(singleUseFindings(cfg).find(f => f.name === 'improvementCards')?.decision, 'REVIEW');
	assert.equal(fixSingleUse(cfg), 0);
	assert.match(fixtureText(root, 'src/main.ts'), /const improvementCards/);
});

test('single-use analysis does not move awaited initializers into callback bodies', () => {
	const root = fixtureRoot('hygiene-single-use-await-');
	fixtureFile(root, 'src/main.ts', `const externalNews = await loadNews();\nsetBrief(current => current ? { ...current, externalNews } : current);\n`);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	assert.equal(singleUseFindings(cfg).find(f => f.name === 'externalNews')?.decision, 'REVIEW');
	assert.equal(fixSingleUse(cfg), 0);
	assert.match(fixtureText(root, 'src/main.ts'), /const externalNews = await loadNews\(\)/);
});

test('single-use fixing retains module values until a nested component has moved', () => {
	const root = fixtureRoot('hygiene-single-use-component-default-');
	fixtureFile(
		root,
		'src/main.tsx',
		`const LEVELS = [{ value: 'ready' }] as const;\nfunction Figure({ levels = LEVELS }: { levels?: typeof LEVELS }) { return <div>{levels[0].value}</div>; }\nexport function Page() { return <Figure />; }\n`,
	);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.tsx'],
	});
	assert.ok(singleUseFindings(cfg).some(f => f.name === 'LEVELS'));
	assert.ok(singleUseFindings(cfg).some(f => f.name === 'Figure'));
	fixSingleUse(cfg);
	const updated = fixtureText(root, 'src/main.tsx');
	assert.match(updated, /const LEVELS =/);
	assert.match(updated, /levels = LEVELS/);
	assert.match(updated, /typeof LEVELS/);
	assert.match(updated, /^function Figure/m);
	assert.match(updated, /value: 'ready'/);
	assert.equal(ts.createSourceFile('main.tsx', updated, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX).parseDiagnostics.length, 0);
});

test('single-use fixing preserves exported functions consumed by Astro frontmatter', () => {
	const root = fixtureRoot('hygiene-single-use-astro-consumer-');
	fixtureFile(root, 'src/admin.tsx', `export function AdminPage() { return null; }\n`);
	fixtureFile(root, 'src/index.astro', `---\nimport { AdminPage } from './admin';\n---\n<AdminPage client:load />\n`);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts', '.tsx', '.astro'],
	});
	assert.equal(
		singleUseFindings(cfg).some(f => f.name === 'AdminPage'),
		false,
	);
	assert.equal(fixSingleUse(cfg), 0);
	assert.match(fixtureText(root, 'src/admin.tsx'), /export function AdminPage/);
});

test('single-use analysis preserves an aliased export consumed by Astro frontmatter and markup', () => {
	const root = fixtureRoot('hygiene-single-use-astro-alias-markup-');
	fixtureFile(root, 'src/constants.ts', `export const APP_LABEL = 'Salesphere';\n`);
	fixtureFile(root, 'src/consumer.ts', `import { APP_LABEL } from './constants';\nexport const label = APP_LABEL;\n`);
	fixtureFile(root, 'src/page.astro', `---\nimport { APP_LABEL as PageLabel } from './constants';\n---\n<h1>{PageLabel}</h1>\n`);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts', '.astro'],
	});
	assert.equal(
		singleUseFindings(cfg).some(f => f.name === 'APP_LABEL'),
		false,
	);
	assert.equal(fixSingleUse(cfg), 0);
	assert.equal(fixtureText(root, 'src/constants.ts'), `export const APP_LABEL = 'Salesphere';\n`);
});

test('single-use analysis preserves namespace exports consumed by Astro markup', () => {
	const root = fixtureRoot('hygiene-single-use-astro-namespace-markup-');
	fixtureFile(root, 'src/ui-classes.ts', `export const CLASS_MX_AUTO_W_FULL_MAX_W_5XL_PX_5_PB_20_PT_28_SM_PX_8_LG_PX_12 = 'classes';\n`);
	fixtureFile(
		root,
		'src/page.astro',
		`---\nimport * as SharedClasses from './ui-classes';\n---\n<div class={SharedClasses.CLASS_MX_AUTO_W_FULL_MAX_W_5XL_PX_5_PB_20_PT_28_SM_PX_8_LG_PX_12}>Ready</div>\n`,
	);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts', '.astro'],
	});
	assert.equal(
		singleUseFindings(cfg).some(f => f.name === 'CLASS_MX_AUTO_W_FULL_MAX_W_5XL_PX_5_PB_20_PT_28_SM_PX_8_LG_PX_12'),
		false,
	);
	assert.equal(fixSingleUse(cfg), 0);
	assert.match(fixtureText(root, 'src/ui-classes.ts'), /export const CLASS_MX_AUTO_W_FULL_MAX_W_5XL_PX_5_PB_20_PT_28_SM_PX_8_LG_PX_12/u);
});

test('single-use analysis discovers Astro named imports outside the configured TypeScript extensions', () => {
	const root = fixtureRoot('hygiene-single-use-astro-configured-extensions-');
	fixtureFile(root, 'src/SiteLayout.tsx', `export function SiteLayout({ children }: { children: unknown }) { return children; }\n`);
	fixtureFile(root, 'src/page.astro', `---\nimport { SiteLayout as PageLayout } from './SiteLayout';\n---\n<PageLayout><p>Ready</p></PageLayout>\n`);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts', '.tsx'],
	});
	assert.equal(
		singleUseFindings(cfg).some(f => f.name === 'SiteLayout'),
		false,
	);
	assert.equal(fixSingleUse(cfg), 0);
	assert.match(fixtureText(root, 'src/SiteLayout.tsx'), /export function SiteLayout/);
});

test('single-use analysis recognizes default exports consumed by Astro frontmatter', () => {
	const root = fixtureRoot('hygiene-single-use-astro-default-import-');
	fixtureFile(root, 'src/Marquee.tsx', `export default function Marquee() { return null; }\n`);
	fixtureFile(root, 'src/consumer.tsx', `import Marquee from './Marquee';\nexport const preview = <Marquee />;\n`);
	fixtureFile(root, 'src/page.astro', `---\nimport Marquee from './Marquee';\n---\n<Marquee client:load />\n`);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts', '.tsx'],
	});
	assert.equal(
		singleUseFindings(cfg).some(f => f.name === 'Marquee'),
		false,
	);
	assert.equal(fixSingleUse(cfg), 0);
	assert.match(fixtureText(root, 'src/Marquee.tsx'), /export default function Marquee/);
});

test('single-use analysis reports a default function used once in Astro under a different import name', () => {
	const root = fixtureRoot('hygiene-single-use-astro-renamed-default-function-');
	fixtureFile(root, 'src/about-content.tsx', `export default function VuHuaProfile() { return null; }\n`);
	fixtureFile(root, 'src/about-vu-hua.astro', `---\nimport AboutPage from './about-content';\n---\n<AboutPage />\n`);
	const cfg = createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.ts', '.tsx'] });
	const finding = singleUseFindings(cfg).find(({ name: n }) => n === 'VuHuaProfile');

	assert.deepEqual(finding && { name: finding.name, decision: finding.decision, autofixable: finding.autofixable }, { name: 'VuHuaProfile', decision: 'REVIEW', autofixable: false });
	assert.match(finding.reason, /one Astro framework consumer/u);
	assert.equal(fixSingleUse(cfg), 0);
	assert.match(fixtureText(root, 'src/about-content.tsx'), /export default function VuHuaProfile/);
});

test('unused Astro import syntax is not a framework consumer', () => {
	const root = fixtureRoot('hygiene-single-use-astro-import-only-');
	fixtureFile(root, 'src/admin.tsx', `export function AdminPage() { return null; }\nvoid AdminPage;\n`);
	fixtureFile(root, 'src/index.astro', `---\nimport { AdminPage } from './admin';\n---\n<p>Ready</p>\n`);
	assert.equal(
		singleUseFindings(
			createHygieneCfg({
				root,
				sourceRoots: ['src'],
				extensions: ['.ts', '.tsx', '.astro'],
			}),
		).some(f => f.name === 'AdminPage'),
		true,
	);
});

test('single-use counts real runtime imports resolved to adjacent .d.mts declarations, not unrelated names', () => {
	const root = fixtureRoot('hygiene-single-use-runtime-declaration-');
	fixtureFile(root, 'src/main.mjs', 'export function shared() { return 1; }\nexport function unrelated() { return 2; }\nvoid shared(); void unrelated();\n');
	fixtureFile(root, 'src/main.d.mts', 'export function shared(): number;\nexport function unrelated(): number;\n');
	fixtureFile(root, 'other/main.d.mts', 'export function unrelated(): number;\n');
	fixtureFile(root, 'tests/consumer.mjs', "import { shared as runtime } from '../src/main.mjs';\nimport { unrelated } from '../other/main.mjs';\nvoid runtime(); void unrelated();\n");
	const cfg = createHygieneCfg({ root, sourceRoots: ['src', 'tests'], extensions: ['.mjs', '.mts'] });
	assert.deepEqual(
		singleUseFindings(cfg).map(({ name: n }) => n),
		['unrelated'],
	);
	assert.equal(fixSingleUse(cfg), 0);
});

test('single-use counts compiled module consumers only when an actual declaration map identifies the source', () => {
	const root = fixtureRoot('hygiene-single-use-compiled-declaration-');
	fixtureFile(root, 'src/main.ts', 'export function shared() { return 1; }\nvoid shared();\n');
	fixtureFile(root, 'dist/main.js', 'export function shared() { return 1; }\n');
	fixtureFile(root, 'dist/main.d.ts', 'export function shared(): number;\n');
	fixtureFile(root, 'tests/consumer.mjs', "import { shared } from '../dist/main.js';\nvoid shared();\n");
	const cfg = createHygieneCfg({ root, sourceRoots: ['src', 'tests'], extensions: ['.ts', '.mjs'] });
	assert.ok(singleUseFindings(cfg).some(f => f.name === 'shared'));
	fixtureFile(root, 'dist/main.d.ts.map', JSON.stringify({ version: 3, file: 'main.d.ts', sourceRoot: '', sources: ['../src/main.ts'], names: [], mappings: 'AAAA' }));
	assert.ok(!singleUseFindings(cfg).some(f => f.name === 'shared'));
	assert.equal(fixSingleUse(cfg), 0);
	fixtureFile(root, 'dist/main.d.ts.map', JSON.stringify({ version: 3, file: 'other.d.ts', sources: ['../src/main.ts'] }));
	assert.ok(singleUseFindings(cfg).some(f => f.name === 'shared'));
	fixtureFile(root, 'src/missing.ts', 'export function missingRuntime() { return 2; }\nvoid missingRuntime();\n');
	fixtureFile(root, 'dist/missing.d.ts', 'export function missingRuntime(): number;\n');
	fixtureFile(root, 'dist/missing.d.ts.map', JSON.stringify({ version: 3, file: 'missing.d.ts', sources: ['../src/missing.ts'], mappings: 'AAAA' }));
	fixtureFile(root, 'tests/missing.mjs', "import { missingRuntime } from '../dist/missing.js';\nvoid missingRuntime();\n");
	assert.ok(singleUseFindings(cfg).some(f => f.name === 'missingRuntime'));
});

test('single-use analysis includes exports unless an external framework consumer is configured', () => {
	const root = fixtureRoot('hygiene-single-use-public-export-');
	fixtureFile(root, 'src/main.ts', `export function parseReport() { return { ok: true }; }\nwrite(parseReport());\n`);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	assert.deepEqual(
		singleUseFindings(cfg).map(({ name: n, decision: d }) => [n, d]),
		[['parseReport', 'REVIEW']],
	);
	assert.equal(fixSingleUse(cfg), 0);
	assert.match(fixtureText(root, 'src/main.ts'), EXPORT_FN_PARSEREPORT_REGEX);
});

test('package entry exports are preserved without exempting private declarations in the same module', () => {
	const root = fixtureRoot('hygiene-single-use-package-entry-');
	fixtureFile(root, 'src/main.ts', `export function parseReport() { return { ok: true }; }\nfunction formatInternal() { return 'ready'; }\nwrite(parseReport(), formatInternal());\n`);
	fixtureFile(root, 'package.json', JSON.stringify({ exports: { '.': './dist/main.js' } }));
	fixtureFile(
		root,
		'tsconfig.json',
		JSON.stringify({
			compilerOptions: { rootDir: 'src', outDir: 'dist' },
			include: ['src'],
		}),
	);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	assert.deepEqual(
		singleUseFindings(cfg).map(({ name: n }) => n),
		['formatInternal'],
	);
	assert.equal(fixSingleUse(cfg), 0);
	assert.match(fixtureText(root, 'src/main.ts'), EXPORT_FN_PARSEREPORT_REGEX);
});

test('package entry barrels protect declarations re-exported from their source modules', () => {
	const root = fixtureRoot('hygiene-single-use-package-entry-barrel-');
	fixtureFile(root, 'src/lib/api.ts', `export function parseReport() { return { ok: true }; }\nconst report = parseReport();\nvoid report;\n`);
	fixtureFile(root, 'src/index.ts', `export { parseReport } from './lib/api.js';\n`);
	fixtureFile(root, 'package.json', JSON.stringify({ exports: { '.': './dist/index.js' } }));
	fixtureFile(
		root,
		'tsconfig.json',
		JSON.stringify({
			compilerOptions: { rootDir: 'src', outDir: 'dist' },
			include: ['src'],
		}),
	);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	assert.equal(
		singleUseFindings(cfg).some(({ name: n }) => n === 'parseReport'),
		false,
	);
	assert.equal(fixSingleUse(cfg), 0);
	assert.match(fixtureText(root, 'src/lib/api.ts'), EXPORT_FN_PARSEREPORT_REGEX);
});

test('package-local tsconfig remains preferred over the shared configRoot tsconfig', () => {
	const root = fixtureRoot('hygiene-single-use-package-config-root-');
	fixtureFile(root, 'packages/widget/src/main.ts', `export function parseReport() { return { ok: true }; }\nfunction formatInternal() { return 'ready'; }\nwrite(parseReport(), formatInternal());\n`);
	fixtureFile(root, 'packages/widget/package.json', JSON.stringify({ exports: { '.': './dist/main.js' } }));
	fixtureFile(
		root,
		'packages/widget/config/tsconfig.json',
		JSON.stringify({
			compilerOptions: { rootDir: '../src', outDir: '../dist' },
			include: ['../src'],
		}),
	);
	fixtureFile(
		root,
		'tooling/tsconfig.json',
		JSON.stringify({
			compilerOptions: {
				rootDir: '../packages/widget/src',
				outDir: '../packages/widget/lib',
			},
			include: ['../packages/widget/src'],
		}),
	);
	assert.deepEqual(
		singleUseFindings(
			createHygieneCfg({
				root,
				configRoot: 'tooling',
				sourceRoots: ['packages/widget/src'],
				extensions: ['.ts'],
			}),
		).map(({ name: n }) => n),
		['formatInternal'],
	);
});

test('single-use fixing never removes a multi-use explicit-any compatibility alias', () => {
	const root = fixtureRoot('hygiene-single-use-any-alias-');
	fixtureFile(
		root,
		'src/main.ts',
		`type UncheckedActionRow = any;\nconst first = rows.map((row: UncheckedActionRow) => row.id);\nconst second = rows.filter((row: UncheckedActionRow) => row.active);\nvoid [first, second];\n`,
	);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	assert.equal(
		singleUseFindings(cfg).some(f => f.name === 'UncheckedActionRow'),
		false,
	);
	assert.equal(fixSingleUse(cfg), 0);
	const updated = fixtureText(root, 'src/main.ts');
	assert.match(updated, /type UncheckedActionRow = any/);
	assert.doesNotMatch(updated, /row: any/);
});

test('single-use scope includes every configured directory and reports manual cases explicitly', () => {
	const root = fixtureRoot('hygiene-single-use-skip-');
	fixtureFile(root, 'src/components/button.tsx', 'export function Button() { return null; }\nvoid Button;\n');
	fixtureFile(root, 'src/domain.ts', 'export const value = { ok: true };\nvoid value;\n');
	fixtureFile(root, 'src/types.ts', 'export type SharedByComponents = { value: string };\n');
	fixtureFile(root, 'src/components/consumer.ts', `import type { SharedByComponents } from '../types';\nconst value: SharedByComponents = { value: 'ok' };\nvoid value;\n`);
	const findings = singleUseFindings(
		createHygieneCfg({
			root,
			sourceRoots: ['src'],
			extensions: ['.ts', '.tsx'],
		}),
	);
	assert.ok(findings.some(f => f.file.startsWith('src/components/')));
	assert.ok(findings.some(f => f.name === 'value'));
	assert.ok(findings.some(f => f.name === 'SharedByComponents'));
	assert.ok(findings.every(f => ['INLINE', 'REVIEW'].includes(f.decision)));
});

test('single-use directory skips exclude candidates but retain their references', () => {
	const root = fixtureRoot('hygiene-single-use-skipped-reference-');
	fixtureFile(root, 'src/shared.ts', 'export const sharedValue = 1;\n');
	fixtureFile(root, 'src/app.ts', "import { sharedValue } from './shared.js';\nvoid sharedValue;\n");
	fixtureFile(root, 'src/generated/reference.ts', "import { sharedValue } from '../shared.js';\nvoid sharedValue;\n");
	assert.equal(
		singleUseFindings(
			createHygieneCfg({
				root,
				sourceRoots: ['src'],
				extensions: ['.ts'],
				singleUse: { skippedDirectories: ['src/generated'] },
			}),
		).some(f => f.name === 'sharedValue'),
		false,
	);
});

test('single-use analysis includes candidates in every configured directory', () => {
	const root = fixtureRoot('hygiene-single-use-all-directories-');
	fixtureFile(root, 'src/hygiene/internal.ts', 'const internalOnly = 1;\nvoid internalOnly;\n');
	fixtureFile(root, 'src/shared.ts', 'export const sharedValue = 1;\n');
	fixtureFile(root, 'src/hygiene/consumer.ts', "import { sharedValue } from '../shared.js';\nvoid sharedValue;\n");
	const names = singleUseFindings(createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.ts'] })).map(f => f.name);
	assert.ok(names.includes('internalOnly'));
	assert.ok(names.includes('sharedValue'));
});

test('single-use fixer does not treat an export specifier as a local consumer', () => {
	const root = fixtureRoot('hygiene-single-use-export-');
	fixtureFile(root, 'src/module.ts', `function Action() { return true; }\nexport { Action };\n`);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	assert.equal(
		singleUseFindings(cfg).some(f => f.name === 'Action'),
		false,
	);
	assert.equal(fixSingleUse(cfg), 0);
	assert.match(fixtureText(root, 'src/module.ts'), /export \{ Action \}/);
});

test('single-use analysis ignores destructuring bindings as declaration consumers', () => {
	const root = fixtureRoot('hygiene-single-use-binding-');
	fixtureFile(root, 'src/main.ts', `function summarize() { return true; }\nconst { summarize: localSummarize } = source;\nvoid localSummarize;\n`);
	assert.equal(
		singleUseFindings(createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.ts'] })).some(f => f.name === 'summarize'),
		false,
	);
});

test('single-use analysis preserves currentTarget snapshots captured by inline and named callbacks', () => {
	const root = fixtureRoot('hygiene-current-target-snapshot-');
	fixtureFile(
		root,
		'src/main.ts',
		`type InputEvent = { currentTarget: { value: string } };
type Setter = (callback: (current: string[]) => string[]) => void;
function updateInline(event: InputEvent, set: Setter) {
	const inlineSnapshot = event.currentTarget.value;
	set(current => current.map((name, index) => index === 0 ? inlineSnapshot : name));
}
function updateNamed(event: InputEvent, set: Setter) {
	const namedSnapshot = event.currentTarget.value;
	function applyName(current: string[]) { return current.map((name, index) => index === 0 ? namedSnapshot : name); }
	set(applyName);
}
void [updateInline, updateNamed];
`,
	);
	assert.equal(
		singleUseFindings(createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.ts'] })).some(f => ['inlineSnapshot', 'namedSnapshot'].includes(f.name)),
		false,
	);
});

test('single-use analysis keeps cross-file closures and write-target values intact', () => {
	const root = fixtureRoot('hygiene-single-use-context-safety-');
	fixtureFile(root, 'src/helpers.ts', `const offset = 1;\nexport function addOffset(value: number) { return value + offset; }\nexport let position = 0;\n`);
	fixtureFile(root, 'src/consumer.ts', `import { addOffset, position } from './helpers';\nconst result = addOffset(1);\nposition++;\nvoid result;\n`);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	assert.deepEqual(
		singleUseFindings(cfg)
			.filter(f => ['addOffset', 'position'].includes(f.name))
			.map(({ name: n, decision: d }) => [n, d]),
		[
			['addOffset', 'REVIEW'],
			['position', 'REVIEW'],
		],
	);
	assert.ok(fixSingleUse(cfg) <= 2);
	assert.match(fixtureText(root, 'src/consumer.ts'), /position\+\+/);
});

test('single-use analysis preserves values captured from event currentTarget for callbacks', () => {
	const root = fixtureRoot('hygiene-single-use-current-target-');
	fixtureFile(
		root,
		'src/main.ts',
		`function onChange(event: { currentTarget: { value: string } }, setValue: (update: (current: string) => string) => void) {
	const value = event.currentTarget.value;
	setValue((current) => (current === value ? current : value));
}
void onChange;
`,
	);
	assert.equal(
		singleUseFindings(createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.ts'] })).some(f => f.name === 'value'),
		false,
	);
});

test('single-use analysis preserves event currentTarget snapshots referenced by named callbacks', () => {
	const root = fixtureRoot('hygiene-single-use-current-target-named-');
	fixtureFile(
		root,
		'src/main.ts',
		`function onChange(event: { currentTarget: { value: string } }, schedule: (callback: () => void) => void) {
	const value = event.currentTarget.value;
	function update() {
		console.log(value);
	}
	schedule(update);
}
void onChange;
`,
	);
	assert.equal(
		singleUseFindings(createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.ts'] })).some(f => f.name === 'value'),
		false,
	);
});

test('single-use fixing retains object values referenced through typeof', () => {
	const root = fixtureRoot('hygiene-single-use-value-type-query-');
	fixtureFile(root, 'src/main.ts', `const value = { status: 'ready' as const };\ntype Value = typeof value;\nvoid (null as unknown as Value);\n`);
	assert.equal(fixSingleUse(createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.ts'] })), 1);
	const updated = fixtureText(root, 'src/main.ts');
	assert.match(updated, /typeof value/);
	assert.match(updated, /const value = \{ status: 'ready' as const \}/);
	assert.equal(ts.createSourceFile('main.ts', updated, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS).parseDiagnostics.length, 0);
});

test('single-use fixing leaves documented type declarations and their comments intact', () => {
	const root = fixtureRoot('hygiene-single-use-documented-type-');
	const orig = `/** Canonical groups used to order and label source imports. */\ntype ImportGroup = 'API' | 'COMPONENTS' | 'DATA' | 'TYPES';\nexport const selected: ImportGroup = 'API';\n/** Context-menu target and its optional node or edge identifier. */\ntype FlowMenuContext = { type: 'pane' | '_node' | 'e'; id: string | null };\nfunction selectMenu(context: FlowMenuContext) { return context; }\nconst selectedMenu = selectMenu({ type: 'pane', id: null });\nvoid selectedMenu;\n`;
	fixtureFile(root, 'src/main.ts', orig);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	assert.equal(fixSingleUse(cfg), 0);
	assert.equal(fixtureText(root, 'src/main.ts'), orig);
	const finding = singleUseFindings(cfg).find(c => c.name === 'ImportGroup');
	assert.equal(finding?.decision, 'REVIEW');
	assert.equal(finding?.autofixable, false);
	assert.match(finding?.reason ?? '', /authored documentation and requires agent review/);
	const ctxFinding = singleUseFindings(cfg).find(c => c.name === 'FlowMenuContext');
	assert.equal(ctxFinding?.decision, 'REVIEW');
	assert.equal(ctxFinding?.autofixable, false);
	assert.match(ctxFinding?.reason ?? '', /authored documentation and requires agent review/);
});

test('single-use fixer reports functions in call, JSX, and type-query positions for review', () => {
	const root = fixtureRoot('hygiene-single-use-context-');
	fixtureFile(
		root,
		'src/main.tsx',
		`function add(value: number): number { return value + 1; }
function Card({ label }: { label: string }) { return <span>{label}</span>; }
function build<T extends object>(value: T): T { return value; }
const built: ReturnType<typeof build> = { ok: true };
const result = add(1);
export function Page() { return <Card label={String(result)} />; }
void built;
`,
	);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts', '.tsx'],
	});
	assert.ok(singleUseFindings(cfg).some(f => f.decision === 'REVIEW'));
	assert.equal(fixSingleUse(cfg), 0);
	const updated = fixtureText(root, 'src/main.tsx');
	assert.match(updated, /^function add\(/m);
	assert.match(updated, /^function Card\(/m);
	assert.match(updated, /^function build</m);
	assert.match(updated, /ReturnType/);
	assert.doesNotMatch(updated, /__hygieneCreateElement/);
	assert.equal(ts.createSourceFile('main.tsx', updated, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX).parseDiagnostics.length, 0);
});

test('reasoned trailing single-use exceptions suppress one finding and prevent autofix', () => {
	const root = fixtureRoot('hygiene-single-use-inline-ignore-');
	const orig = `function keepBoundary() { return 'ready'; } // hygiene-ignore single-use -- The named boundary preserves a stable stack frame for the caller.\nexport const result = keepBoundary();\n`;
	fixtureFile(root, 'src/main.ts', orig);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	assert.ok(!singleUseFindings(cfg).some(f => f.name === 'keepBoundary' || f.name === 'single-use-ignore'));
	assert.equal(fixSingleUse(cfg), 0);
	assert.equal(fixtureText(root, 'src/main.ts'), orig);
});

test('reasoned preceding single-use exceptions remain discoverable after template literals', () => {
	const root = fixtureRoot('hygiene-single-use-inline-ignore-template-');
	const orig = `const route = \`/resource/${'${id}'}\`;\n// hygiene-ignore single-use -- The named function preserves its stack frame and captures route at this point.\nfunction keepBoundary() { return route; }\nexport const result = keepBoundary();\n`;
	fixtureFile(root, 'src/main.ts', orig);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	const findings = singleUseFindings(cfg);
	assert.ok(findings.some(f => f.name === 'route' && f.decision === 'REVIEW'));
	assert.ok(!findings.some(f => f.name === 'keepBoundary' || f.name === 'single-use-ignore'));
	assert.equal(fixSingleUse(cfg), 0);
	assert.equal(fixtureText(root, 'src/main.ts'), orig);
});

test('a single-use exception applies only to its adjacent declaration', () => {
	const root = fixtureRoot('hygiene-single-use-adjacent-ignore-');
	fixtureFile(
		root,
		'src/main.ts',
		`// hygiene-ignore single-use -- Keep this function name for its stable stack frame.\nfunction keep() { return 1; }\nfunction inline() { return 2; }\nexport const first = keep();\nexport const second = inline();\n`,
	);
	const findings = singleUseFindings(createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.ts'] }));
	assert.ok(!findings.some(f => f.name === 'keep' || f.name === 'single-use-ignore'));
	assert.ok(findings.some(f => f.name === 'inline'));
});

test('a package-local single-use exception remains valid when a repository scan finds another module consumer', () => {
	const root = fixtureRoot('hygiene-single-use-cross-scope-ignore-');
	fixtureFile(root, 'src/helper.ts', '// hygiene-ignore single-use -- Keep the exported helper as a named boundary for both callers.\nexport function helper() { return 1; }\n');
	fixtureFile(root, 'src/local.ts', "import { helper } from './helper';\nexport const local = helper();\n");
	fixtureFile(root, 'tests/remote.ts', "import { helper } from '../src/helper';\nexport const remote = helper();\n");
	for (const srcRoots of [['src'], ['src', 'tests']]) {
		assert.ok(
			!singleUseFindings(createHygieneCfg({ root, sourceRoots: srcRoots, extensions: ['.ts'] })).some(f => f.name === 'helper' || f.name === 'single-use-ignore'),
			`marker should remain specific in ${srcRoots.join(', ')}`,
		);
	}
});

test('a package-local exception remains valid when its only consumer is outside the package scan', () => {
	const root = fixtureRoot('hygiene-single-use-external-only-ignore-');
	fixtureFile(root, 'src/helper.ts', '// hygiene-ignore single-use -- Keep the helper as a named API for the root integration test.\nexport function helper() { return 1; }\n');
	fixtureFile(root, 'tests/remote.ts', "import { helper } from '../src/helper';\nexport const result = helper();\n");
	for (const srcRoots of [['src'], ['src', 'tests']]) {
		assert.ok(
			!singleUseFindings(createHygieneCfg({ root, sourceRoots: srcRoots, extensions: ['.ts'] })).some(f => f.name === 'helper' || f.name === 'single-use-ignore'),
			`the marker must remain attached in ${srcRoots.join(', ')}`,
		);
	}
	const staleRoot = fixtureRoot('hygiene-single-use-truly-unused-export-ignore-');
	fixtureFile(staleRoot, 'src/helper.ts', '// hygiene-ignore single-use -- Stale reason without any consumer.\nexport function helper() { return 1; }\n');
	fixtureFile(staleRoot, 'tests/other.ts', 'export const other = 1;\n');
	assert.ok(
		singleUseFindings(
			createHygieneCfg({
				root: staleRoot,
				sourceRoots: ['src', 'tests'],
				extensions: ['.ts'],
			}),
		).some(f => f.name === 'single-use-ignore'),
	);
});

test('a single-use exception before TSDoc preserves the documented declaration', () => {
	const root = fixtureRoot('hygiene-single-use-tsdoc-ignore-');
	const orig = `// hygiene-ignore single-use -- Keep the named helper and its documented parameter contract.\n/** Reads the value.\n * @param value Input value.\n * @return The same value.\n */\nfunction readValue(value: number): number { return value; }\nexport const result = readValue(1);\n`;
	fixtureFile(root, 'src/main.ts', orig);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	assert.ok(!singleUseFindings(cfg).some(f => f.name === 'readValue' || f.name === 'single-use-ignore'));
	assert.equal(fixSingleUse(cfg), 0);
	assert.equal(fixtureText(root, 'src/main.ts'), orig);
});

test('malformed, detached, and stale single-use exceptions remain findings', () => {
	const root = fixtureRoot('hygiene-single-use-inline-ignore-stale-');
	fixtureFile(
		root,
		'src/main.ts',
		`function malformed() { return 1; } // hygiene-ignore single-use --\nexport const malformedResult = malformed();\n// hygiene-ignore single-use -- This marker is detached from the declaration.\n\nfunction detached() { return 2; }\nexport const first = detached();\nfunction stale() { return 3; } // hygiene-ignore single-use -- This declaration now has multiple consumers.\nexport const third = stale();\nexport const fourth = stale();\n`,
	);
	const findings = singleUseFindings(createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.ts'] }));
	const directiveFindings = findings.filter(f => f.name === 'single-use-ignore');
	assert.equal(directiveFindings.length, 3);
	assert.ok(directiveFindings.some(f => f.reason.includes('require a concrete reason')));
	assert.ok(directiveFindings.some(f => f.reason.includes('immediately before or after')));
	assert.ok(directiveFindings.some(f => f.reason.includes('stale')));
	assert.ok(
		findings.some(f => f.name === 'malformed'),
		'malformed markers do not hide the candidate',
	);
	assert.ok(
		findings.some(f => f.name === 'detached'),
		'detached markers do not hide the candidate',
	);
});

test('autofix removes only attached stale or duplicate single-use markers', () => {
	const root = fixtureRoot('hygiene-single-use-ignore-autofix-');
	// hygiene-ignore single-use -- Keep the multi-marker fixture text intact for post-fix assertions.
	const src = `function unused() { return 1; } // hygiene-ignore single-use -- No in-scope consumer remains.\nfunction active() { return 2; } // hygiene-ignore single-use -- Preserve the named boundary.\nexport const result = active();\nconst malformed = 3; // hygiene-ignore single-use --\nexport const malformedResult = malformed;\n`;
	fixtureFile(root, 'src/main.ts', src);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	const initial = singleUseFindings(cfg);
	assert.equal(initial.filter(f => f.name === 'single-use-ignore').length, 2);
	assert.equal(initial.filter(f => f.name === 'single-use-ignore' && f.autofixable).length, 1);
	assert.equal(fixSingleUse(cfg), 1);
	const updated = fixtureText(root, 'src/main.ts');
	assert.doesNotMatch(updated, /unused\(\).*hygiene-ignore/);
	assert.match(updated, /active\(\).*hygiene-ignore single-use -- Preserve the named boundary/);
	assert.match(updated, /const malformed = 3; \/\/ hygiene-ignore single-use --\n/);
	assert.equal(fixSingleUse(cfg), 0, 'the cleanup is idempotent');
});

test('autofix removes a duplicate trailing marker while retaining the active marker', () => {
	const root = fixtureRoot('hygiene-single-use-ignore-duplicate-');
	// hygiene-ignore single-use -- Keep the duplicate-marker fixture text intact for post-fix assertions.
	const src = `// hygiene-ignore single-use -- Preserve this named boundary.\nfunction boundary() { return 1; } // hygiene-ignore single-use -- Duplicate marker.\nexport const result = boundary();\n`;
	fixtureFile(root, 'src/main.ts', src);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	assert.ok(singleUseFindings(cfg).some(f => f.name === 'single-use-ignore' && f.autofixable));
	assert.equal(fixSingleUse(cfg), 1);
	const updated = fixtureText(root, 'src/main.ts');
	assert.match(updated, /hygiene-ignore single-use -- Preserve this named boundary/);
	assert.doesNotMatch(updated, /Duplicate marker/);
	assert.equal(fixSingleUse(cfg), 0, 'the cleanup is idempotent');
});

test('inline markers remain agent-owned and block automatic declaration edits', () => {
	const root = fixtureRoot('hygiene-single-use-malformed-inline-');
	const orig = `const safe = 3; // hygiene-ignore single-use --\nexport const result = safe;\n`;
	fixtureFile(root, 'src/main.ts', orig);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	const initial = singleUseFindings(cfg);
	assert.ok(initial.some(f => f.name === 'single-use-ignore'));
	assert.ok(initial.some(f => f.name === 'safe'));
	assert.equal(fixSingleUse(cfg), 0);
	assert.equal(fixtureText(root, 'src/main.ts'), orig);
	assert.ok(singleUseFindings(cfg).some(f => f.name === 'single-use-ignore'));
});
