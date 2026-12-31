/**
 * packages/hygiene/tests/capabilities/refactoring/single-use-playwright.test.mjs
 * Exercises callback provenance against the installed Playwright Core package.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import { symlinkSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { createHygieneCfg, fixSingleUseDecs, singleUseFindings } from '../../../dist/index.js';
import { fixtureFile, fixtureRoot, fixtureText } from '../../../support/fixtures.mjs';

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

test('installed Playwright owns documented Page and BrowserContext registrations only', () => {
	const root = fixtureRoot('hygiene-playwright-');
	symlinkSync(new URL('../../../../reporting/node_modules', import.meta.url), join(root, 'node_modules'), 'dir');
	const src = `import type { Page, Browser } from '@playwright/test';
declare const fake: { on: Page['on'] }, opaque: any;
declare function wrap(fn: Function): any;
export async function run({ page, browser }: { page: Page; browser: Browser }) {
const ctx = await browser.newContext();
/** Observe requests. */
function observeRequest() {}
page.on('request', observeRequest);
/** Intercept pages. */
function interceptPage() {}
page.route('**/*', interceptPage);
/** Guard browser traffic. */
function guardTraffic() {}
ctx.route('**/*', guardTraffic);
await ctx.close();
/** Reject fake receivers. */
function lookalike() {}
fake.on('request', lookalike);
/** Reject unresolved receivers. */
function unresolved() {}
missing.on('request', unresolved);
/** Reject dynamic receivers. */
function dynamic() {}
opaque.route('**/*',dynamic);
/** Reject indirect listeners. */
function wrapped() {}
page.on('console',wrap(wrapped));
/** Reject invalid event names. */
function invalidEvent() {}
page.on('unknown-event',invalidEvent);
/** Reject a predicate in the first slot. */
function predicate() { return true; }
page.route(predicate,()=>{});
/** Reject computed properties. */
function computed() {}
page['on']('request',computed);
/** Reject an incompatible listener type. */
function incompatible(n: number) {}
page.on('request',incompatible);
function undocumented() {}
page.on('request',undocumented);
}
`;
	fixtureFile(root, 'main.ts', src);
	const cfg = createHygieneCfg({ root, sourceRoots: ['.'], extensions: ['.ts'], documentation: { required: { noInlineFunctions: true } } });
	assert.deepEqual(
		singleUseFindings(cfg)
			.map(i => i.name)
			.sort(),
		['computed', 'dynamic', 'incompatible', 'invalidEvent', 'lookalike', 'predicate', 'undocumented', 'unresolved', 'wrapped'],
	);
	assert.equal(fixSingleUseDecs(cfg), 0);
	assert.equal(fixtureText(root, 'main.ts'), src);
	assert.equal(singleUseFindings({ ...cfg, documentation: { required: { noInlineFunctions: false } } }).length, 12);
});

test('exact-interface casts, object initializers and overwritten registration methods stay visible', () => {
	const root = fixtureRoot('hygiene-playwright-writes-');
	symlinkSync(new URL('../../../../reporting/node_modules', import.meta.url), join(root, 'node_modules'), 'dir');
	const cases = [
		['', 'const page = fake as unknown as Page;', 'on'],
		['', 'const page: Page = { ...fake };', 'route'],
		['page: Page', 'page.on = fake.on;', 'on'],
		['page: Page', "page['route'] = fake.route;", 'route'],
		['page: Page', "page['on'] = fake.on;", 'on'],
		['page: Page', 'page.route = fake.route;', 'route'],
		['page: Page', 'page = fake;', 'on'],
		['', 'const browser = fake as Browser; const page = await browser.newContext();', 'route'],
	];
	for (const [i, [params, setup, method]] of cases.entries()) {
		fixtureFile(
			root,
			`case${i}.ts`,
			`import type { Page, Browser } from '@playwright/test';
declare const fake: any;
export async function run(${params}) {
${setup}
/** Observe registration. */
function cb() {}
page.${method}('request', cb);
}
`,
		);
	}
	assert.deepEqual(
		singleUseFindings(createHygieneCfg({ root, sourceRoots: ['.'], extensions: ['.ts'], documentation: { required: { noInlineFunctions: true } } }))
			.filter(i => i.name === 'cb')
			.map(i => i.file)
			.sort(),
		cases.map((_, i) => `case${i}.ts`).sort(),
	);
});
