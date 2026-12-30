/**
 * packages/hygiene/tests/capabilities/naming/transform.test.mjs
 * Verifies the public naming and alias-analysis APIs independently from the
 * CLI dispatcher, including tokenisation, scope safety, callback initials,
 * protected framework names, and alias replacement semantics.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import test from 'node:test';
import ts from 'typescript';
// prettier-ignore
import { aliasFindings, callbackAlias, createHygieneAnalysis, createHygieneCfg, fixNaming, hasReplacement, idTokens, isApprovedId, isCallbackDec, isProtectedFilename, isProtectedPath, isRenamableDec, namingFindings, renameDec, renameId } from '../../../dist/index.js';
import { fixtureFile, fixtureRoot, fixtureText } from '../../../support/fixtures.mjs';

// DATA
import { CALLBACK_METHODS, PROTECTED_IDS, REPLACEMENTS } from '../../../dist/index.js';

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

test('naming checks ignore archived Markdown prose while keeping Markdown in the hygiene scope', () => {
	const root = fixtureRoot('hygiene-naming-markdown-');
	const orig = '# Repository\n\nThe organization publishes documentation for every contributor.\n';
	fixtureFile(root, 'docs/guide.md', orig);
	assert.deepEqual(namingFindings(createHygieneCfg({ root, sourceRoots: ['.'], extensions: ['.md'] })), []);
	assert.equal(fixtureText(root, 'docs/guide.md'), orig);
});

test('naming scanner leaves Rust snake_case identifiers and descriptive locals unchanged', () => {
	const root = fixtureRoot('hygiene-naming-rust-boundary-');
	const rust = 'fn main() { let new_syntax = true; let next = new_syntax; println!("{next}"); }\n';
	fixtureFile(root, 'src/main.rs', rust);
	fixtureFile(root, 'src/main.ts', 'const new_syntax = true; const next = new_syntax; void next;\n');
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.rs', '.ts'],
	});
	assert.deepEqual(namingFindings(cfg), []);
	assert.equal(fixNaming(cfg), 0);
	assert.equal(fixtureText(root, 'src/main.rs'), rust);
	assert.equal(fixtureText(root, 'src/main.ts'), 'const new_syntax = true; const next = new_syntax; void next;\n');
});

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

// hygiene-ignore single-use -- Keep the documented identifiers declaration so its parameter and return contract remains attached.
/**
 * Returns every identifier in a small in-memory TypeScript source file.
 *
 * @param src Source text to parse.
 *
 * @return Parsed source file and identifier nodes in traversal order.
 */
function ids(src) {
	const file = ts.createSourceFile('fixture.ts', src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
	const nodes = [];
	/**
	 *
	 * @param node
	 */
	const visit = node => {
		if (ts.isIdentifier(node)) nodes.push(node);
		ts.forEachChild(node, visit);
	};
	visit(file);
	return { file, nodes };
}

test('naming maps are immutable and identifier tokenisation preserves separators, acronyms, and numbers', () => {
	assert.equal(Object.isFrozen(REPLACEMENTS), true);
	assert.ok(CALLBACK_METHODS.has('map'));
	assert.deepEqual(idTokens('HTTPServer2URL'), ['HTTP', 'Server', '2', 'URL']);
	assert.deepEqual(idTokens('article_error-2_value'), ['article', 'error', '2', 'value']);
	assert.deepEqual(idTokens(''), []);
});

test('callback aliases use collection initials and the conventional numeric index', () => {
	assert.equal(callbackAlias('member'), 'member');
	assert.equal(callbackAlias('member', [], true), 'm');
	assert.equal(callbackAlias('unknownValue'), 'unknownValue');
	assert.equal(callbackAlias('unknownValue', [], true), 'u');
	assert.equal(callbackAlias('field'), 'field');
	assert.equal(callbackAlias('label'), 'label');
	assert.equal(callbackAlias('row'), 'r');
	assert.equal(callbackAlias('event'), 'e');
	assert.equal(callbackAlias('indexes'), 'is');
	assert.equal(callbackAlias('row', ['r']), 'row');
	assert.equal(callbackAlias('event', ['e']), 'event');
	assert.equal(callbackAlias('customer', ['c']), 'customer');
	assert.equal(callbackAlias('index'), 'i');
	assert.equal(callbackAlias('index', ['i']), 'index');
	assert.equal(callbackAlias('_unused'), '_unused');
	assert.equal(renameId('index', { numericIndex: true }), 'i');
	assert.equal(renameId('indexes', { callback: true }), 'is');
	assert.equal(renameId('row'), 'row');
	assert.equal(renameId('row', { callback: true }), 'r');
	assert.equal(renameId('event'), 'event');
	assert.equal(renameId('event', { callback: true }), 'e');
	assert.equal(renameId('node', { callback: true }), 'node');
	assert.equal(renameId('node', { callback: true, reserved: ['n'] }), 'node');
	assert.equal(renameId('Request'), 'Request');
	assert.equal(renameId('_'), '_');
});

test('renameId shortens established terms without abbreviating domain words or touching substrings', () => {
	const cases = {
		category: 'category',
		customerCategory: 'customerCategory',
		intelligence: 'intel',
		previous: 'prev',
		previousValue: 'prevVal',
		source: 'src',
		sources: 'srcs',
		dataSource: 'dataSrc',
		DATA_SOURCE: 'DATA_SRC',
		destination: 'dest',
		destinationPath: 'destPath',
		current: 'curr',
		currentValue: 'currVal',
		value: 'val',
		VALUE: 'VAL',
		evaluateFilterToken: 'evalFilterToken',
		resolveValue: 'resVal',
		operator: 'op',
		saveContext: 'saveCtx',
		configReadOnly: 'cfgReadOnly',
		CONFIG_READ_ONLY: 'CFG_READ_ONLY',
		image: 'img',
		imagePath: 'imgPath',
		images: 'imgs',
		customerIntelligence: 'customerIntel',
		categories: 'categories',
		intelligences: 'intels',
		commitment: 'commitment',
		terror: 'terror',
		isActive: 'isActive',
		normalizedResponse: 'normRes',
		newCalculation: 'newCalc',
		newCalculations: 'newCalcs',
		NewCalculation: 'NewCalc',
		NEW_CALCULATION: 'NEW_CALC',
		NEW_CALCULATIONS: 'NEW_CALCS',
		new_calculation: 'new_calc',
		newNormalisedValue: 'newNormVal',
		target: 'tgt',
		targets: 'tgts',
		targetValue: 'tgtVal',
	};
	for (const [name, expected] of Object.entries(cases)) assert.equal(renameId(name), expected, name);
	assert.equal(renameId('activeCard'), 'activeCard');
	assert.equal(renameId('nextCard'), 'nextCard');
	assert.equal(renameId('cleanCard'), 'cleanCard');
	assert.equal(renameId('safeCard'), 'safeCard');
	assert.equal(hasReplacement('activeCard'), false);
	assert.equal(hasReplacement('normalisedValue'), true);
	assert.equal(hasReplacement('customerNormalisedValue'), true);
	assert.equal(hasReplacement('NEW_CALCULATION'), true);
	assert.equal(hasReplacement('customerCategory'), false);
	assert.equal(isApprovedId('org'), true);
	assert.equal(isApprovedId('organization'), false);
});

test('naming fixes shared replacements in bindings and documented parameters', () => {
	const root = fixtureRoot('hygiene-naming-replacements-');
	fixtureFile(
		root,
		'src/main.ts',
		'/** Copies a sourcePath file.\n * @param sourcePath Input sourcePath file.\n * @param destinationPath Output destinationPath file.\n */\nfunction copy(sourcePath: string, destinationPath: string): string { return sourcePath + destinationPath; }\n',
	);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	assert.equal(fixNaming(cfg), 1);
	assert.equal(
		fixtureText(root, 'src/main.ts'),
		'/** Copies a sourcePath file.\n * @param srcPath Input sourcePath file.\n * @param destPath Output destinationPath file.\n */\nfunction copy(srcPath: string, destPath: string): string { return srcPath + destPath; }\n',
	);
	assert.deepEqual(namingFindings(cfg), []);
});

test('naming fixes numeric indexes in direct, nested, and Array.from callbacks', () => {
	const root = fixtureRoot('hygiene-naming-map-index-');
	fixtureFile(
		root,
		'src/main.ts',
		'const direct = records.map((source, index) => source + index);\nconst nested = groups.map((group) => group.map((field, index) => ({ field, index })));\nconst from = Array.from({ length: 3 }, (_, index) => index);\nvoid [direct, nested, from];\n',
	);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	assert.equal(fixNaming(cfg), 1);
	assert.equal(
		fixtureText(root, 'src/main.ts'),
		'const direct = records.map((src, i) => src + i);\nconst nested = groups.map((g) => g.map((f, i) => ({ field: f, index: i })));\nconst from = Array.from({ length: 3 }, (_, i) => i);\nvoid [direct, nested, from];\n',
	);
	assert.deepEqual(namingFindings(cfg), []);
});

test('naming preserves outer bindings when nested callback proposals share an initial', () => {
	const root = fixtureRoot('hygiene-nested-rename-capture-');
	const src =
		'const sections = [{ end: 2 }];\nconst statements = [{ start: 3, end: 4 }];\nconst result = sections.map(section => statements.some(statement => statement.start >= section.end));\nvoid result;\n';
	fixtureFile(root, 'src/main.ts', src);
	const cfg = createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.ts'] });
	assert.equal(fixNaming(cfg), 1);
	const updated = fixtureText(root, 'src/main.ts');
	assert.match(updated, /sections\.map\(s => statements\.some\(t => t\.start >= s\.end\)\)/u);
	assert.deepEqual(Function(src + 'return result;')(), [true]);
	assert.deepEqual(Function(updated + 'return result;')(), [true]);
	assert.equal(fixNaming(cfg), 0);
	assert.deepEqual(namingFindings(cfg), []);
	const nestedSrc =
		'const sections = [{ end: 2 }];\nconst statements = [{ start: 3, end: 4 }];\nconst steps = [{ start: 5 }];\nconst result = sections.map(section => statements.some(statement => steps.some(step => step.start > statement.end && statement.start >= section.end)));\nvoid result;\n';
	fixtureFile(root, 'src/main.ts', nestedSrc);
	assert.equal(fixNaming(cfg), 1);
	assert.deepEqual(Function(nestedSrc + 'return result;')(), [true]);
	assert.deepEqual(Function(fixtureText(root, 'src/main.ts') + 'return result;')(), [true]);
	assert.equal(fixNaming(cfg), 0);
});

test('target locals shorten without changing the target object property', () => {
	const root = fixtureRoot('hygiene-target-local-');
	fixtureFile(root, 'src/main.ts', 'function move(item) { const target = item.target; return target; }\n');
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	assert.deepEqual(
		namingFindings(cfg).map(({ name: n, suggestion: s }) => [n, s]),
		[['target', 'tgt']],
	);
	assert.equal(fixNaming(cfg), 1);
	assert.equal(fixtureText(root, 'src/main.ts'), 'function move(item) { const tgt = item.target; return tgt; }\n');
});

test('protected path and filename predicates use consumer quality config', () => {
	assert.equal(isProtectedPath('/repo/node_modules/pkg.ts'), false);
	assert.equal(isProtectedPath('/repo/node_modules/pkg.ts', ['node_modules']), true);
	assert.equal(isProtectedPath('C:\\repo\\src\\components\\ui\\button.tsx', ['src/components/ui']), true);
	assert.equal(isProtectedPath('/repo/types/global.d.ts'), true);
	assert.equal(isProtectedPath('/repo/src/lib/main.ts'), false);
	assert.equal(isProtectedFilename('/repo/app/page.tsx'), false);
	assert.equal(isProtectedFilename('/repo/app/page.tsx', ['page.tsx']), true);
	assert.equal(isProtectedFilename('C:\\repo\\route.ts', ['route.ts']), true);
	assert.equal(isProtectedFilename('/repo/page.tsx.bak'), false);
	assert.ok(PROTECTED_IDS.has('Request'));
});

test('naming protections apply only when the consumer configures them', () => {
	const root = fixtureRoot('hygiene-configured-name-protection-');
	fixtureFile(root, 'src/page.ts', 'const error = true;\nvoid error;\n');
	fixtureFile(root, 'src/route.ts', 'const error = true;\nvoid error;\n');
	const base = { root, sourceRoots: ['src'], extensions: ['.ts'] };
	assert.equal(namingFindings(createHygieneCfg(base)).length, 2);
	assert.deepEqual(
		namingFindings(
			createHygieneCfg({
				...base,
				protectedFilenames: ['page.ts'],
				protectedPathParts: ['src/route.ts'],
			}),
		).map(({ file: f }) => f),
		[],
	);
});

test('target identifiers use the concise form in owned source', () => {
	const root = fixtureRoot('hygiene-target-naming-');
	fixtureFile(root, 'src/main.ts', 'const targets = [1];\nconsole.log(targets);\n');
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	assert.deepEqual(
		namingFindings(cfg).map(({ name: n, suggestion: s }) => [n, s]),
		[['targets', 'tgts']],
	);
	assert.equal(fixNaming(cfg), 1);
	assert.match(fixtureText(root, 'src/main.ts'), /const tgts = \[1\];/);
	assert.deepEqual(namingFindings(cfg), []);
});

test('generated headers stay in source scope but do not receive source naming rewrites', () => {
	const root = fixtureRoot('hygiene-generated-source-');
	const src = '/**\n * This file has been generated by Sanity TypeGen.\n * Do not edit this file directly.\n */\nconst organization = 1;\nvoid organization;\n';
	// hygiene-ignore single-use -- Keep this source fixture path named so the test can identify the exact file under inspection.
	const file = fixtureFile(root, 'src/sanity.types.ts', src);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	assert.ok(namingFindings(cfg).some(({ file: p, name: n }) => p.endsWith('sanity.types.ts') && n === 'organization'));
	assert.equal(fixNaming(cfg), 0);
	assert.equal(fixtureText(root, 'src/sanity.types.ts'), src);
	assert.equal(file.endsWith('sanity.types.ts'), true);
});

test('declaration predicates include exported declarations and exclude parameter properties', () => {
	const { nodes } = ids(`
const localValue = 1;
export const publicValue = 2;
function localFunction(parameter: string) { return parameter; }
export function publicFunction(parameter: string) { return parameter; }
class LocalClass {}
export class PublicClass {}
interface LocalContract {}
export interface PublicContract {}
type LocalType = string;
export type PublicType = string;
const expression = function namedExpression() { return true; };
class WithProperty { constructor(readonly destination: string) {} }
`);
	const dec = name => nodes.find(n => n.text === name && n.parent.name === n);
	for (const name of ['localValue', 'localFunction', 'LocalClass', 'LocalContract', 'LocalType', 'namedExpression']) assert.equal(isRenamableDec(dec(name)), true, name);
	for (const name of ['publicValue', 'publicFunction', 'PublicClass', 'PublicContract', 'PublicType']) assert.equal(isRenamableDec(dec(name)), true, name);
	const param = dec('parameter');
	assert.equal(isRenamableDec(param), true);
	assert.equal(isRenamableDec(dec('destination')), false);
	assert.equal(renameDec(param), 'parameter');
});

test('callback declaration APIs classify inline helper, collection, and event-handler callbacks', () => {
	// hygiene-ignore single-use -- Keep this source fixture path named so the test can identify the exact file under inspection.
	const file = ts.createSourceFile(
		'fixture.tsx',
		`
const mapped = values.map((customer, index) => customer.id + index);
const rendered = problemRendererPair('hint', (block) => <_ProblemHint block={block} />);
const ordinary = (customer) => customer.id;
function handle(customer: string) { return customer; }
const view = <button onClick={(event) => handle(event.type)}>Open</button>;
const column = { render: (member) => member.signature };
void [mapped, rendered, ordinary, handle, view, column];
	`,
		ts.ScriptTarget.Latest,
		true,
		ts.ScriptKind.TSX,
	);
	const callbacks = [];
	/**
	 *
	 * @param node
	 */
	const visit = node => {
		if (ts.isIdentifier(node) && ['block', 'customer', 'index', 'event', 'member'].includes(node.text) && ts.isParameter(node.parent)) callbacks.push(node);
		ts.forEachChild(node, visit);
	};
	visit(file);
	assert.equal(callbacks.length, 7);
	const supported = callbacks.filter(n => isCallbackDec(n));
	assert.equal(supported.length, 6);
	assert.equal(renameDec(supported[0]), 'c');
	assert.equal(renameDec(supported[1]), 'i');
	assert.equal(renameDec(supported[2]), 'block');
	assert.equal(renameDec(supported[3]), 'customer');
	assert.equal(renameDec(supported[4]), 'e');
	assert.equal(renameDec(supported[5]), 'member');
});

test('naming keeps descriptive callback names assigned to object properties', () => {
	const root = fixtureRoot('hygiene-object-callback-');
	fixtureFile(root, 'src/main.ts', 'const spec = { render: (member) => member.signature };\nvoid spec;\n');
	assert.deepEqual(namingFindings(createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.ts'] })), []);
});

test('collection callbacks shorten row aliases and numeric indexes', () => {
	const root = fixtureRoot('hygiene-callback-initials-');
	fixtureFile(
		root,
		'src/main.ts',
		`const mapped = rows.map((row, index) => row.id + index);
const markets = values.map((market) => market.id);
const nested = (withRows) => withRows((rows) => rows.map((row) => omitRecordKey(row, 'key')));
const collided = values.map((member, metadata, m) => member + metadata + m);
void [mapped, nested, collided];
`,
	);
	// hygiene-ignore single-use -- Keep this test configuration named so its fixture scope is established before the check under test runs.
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	assert.deepEqual(
		namingFindings(cfg).map(({ name: n, suggestion: s }) => [n, s]),
		[
			['row', 'r'],
			['index', 'i'],
			['market', 'm'],
			['rows', 'rs'],
			['row', 'r'],
			['member', 'e'],
			['metadata', 't'],
		],
	);
	const params = [];
	const visit = node => {
		if (ts.isIdentifier(node) && ['row', 'index'].includes(node.text) && ts.isParameter(node.parent)) params.push(node);
		ts.forEachChild(node, visit);
	};
	visit(ts.createSourceFile('fixture.ts', 'rows.map((row, index) => row + index)', ts.ScriptTarget.Latest, true, ts.ScriptKind.TS));
	assert.deepEqual(params.map(renameDec), ['r', 'i']);
});

test('object render and nested JSX event callbacks use concise aliases', () => {
	const root = fixtureRoot('hygiene-callback-render-event-aliases-');
	fixtureFile(
		root,
		'src/main.tsx',
		`const fieldOpts = '';
const updateField = (id: string, nextText: string) => void [id, nextText];
const spec = {
	key: 'options',
	label: 'Options / tags',
	width: 'wide',
	render: (row: { kind: string; isNew: boolean; name: string; options?: string[]; id: string }) =>
		row.kind === 'select' || row.kind === 'labels' ? (
			<Input
				aria-label={row.isNew ? 'Options and tags for new field' : \`Options and tags for \${row.name}\`}
				placeholder="Separate items with commas"
				value={row.isNew ? fieldOpts : (row.options?.join(', ') ?? '')}
				onChange={(event: { currentTarget: { value: string } }) => {
					const opts = event.currentTarget.value.split(',').map((val) => val.trim()).filter(Boolean);
					if (row.isNew) setFieldOpts(event.currentTarget.value);
					else updateField(row.id, opts.join(','));
				}}
			/>
		) : (
			<span>—</span>
		),
};
void spec;
`,
	);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.tsx'],
	});
	assert.deepEqual(
		namingFindings(cfg).map(({ name: n, suggestion: s }) => [n, s]),
		[
			['row', 'r'],
			['event', 'e'],
		],
	);
	assert.equal(fixNaming(cfg), 1);
	const updated = fixtureText(root, 'src/main.tsx');
	assert.match(updated, /render: \(r:/u);
	assert.match(updated, /r\.kind/u);
	assert.match(updated, /onChange=\{\(e:/u);
	assert.match(updated, /e\.currentTarget/u);
	assert.match(updated, /updateField\(r\.id/u);
	assert.deepEqual(namingFindings(cfg), []);
	assert.equal(fixNaming(cfg), 0);
});

test('callback aliases stay descriptive when their initial is already bound', () => {
	const root = fixtureRoot('hygiene-callback-initial-collision-');
	fixtureFile(
		root,
		'src/main.ts',
		`const outer = 'outer';
const mapped = rows.map((row) => row.id + r + outer);
const nested = values.map((event, e) => event + e);
void [mapped, nested];
`,
	);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	assert.deepEqual(namingFindings(cfg), []);
	assert.equal(fixNaming(cfg), 0);
	assert.match(fixtureText(root, 'src/main.ts'), /\(row\) => row\.id \+ r/u);
	assert.match(fixtureText(root, 'src/main.ts'), /\(event, e\) => event \+ e/u);
});

test('configured concise names apply to nested state-update callbacks', () => {
	const root = fixtureRoot('hygiene-nested-state-callback-');
	fixtureFile(root, 'src/main.tsx', `const view = <button onClick={() => setState(previous => previous + 1)} />;\nvoid view;\n`);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.tsx'],
	});
	assert.deepEqual(
		namingFindings(cfg).map(({ name: n, suggestion: s }) => [n, s]),
		[['previous', 'prev']],
	);
	assert.equal(fixNaming(cfg), 1);
	assert.equal(fixtureText(root, 'src/main.tsx'), `const view = <button onClick={() => setState(prev => prev + 1)} />;\nvoid view;\n`);
});

test('alias analysis keeps only stable local identifier and type aliases', () => {
	const root = fixtureRoot('hygiene-alias-api-');
	fixtureFile(
		root,
		'src/main.ts',
		`const base = { value: true };
const localAlias = base;
const propertyAlias = base.value;
const elementAlias = base['value'];
const optionalAlias = base?.value;
let mutableAlias = base;
const first = base, second = base;
export const publicAlias = base;
interface Contract { value: boolean; }
type LocalAlias = Contract;
type InternalAlias = Contract;
export type PublicTypeAlias = Contract;
type GenericAlias<T> = Contract;
const typedValue: InternalAlias = { value: true };
void [localAlias, propertyAlias, elementAlias, optionalAlias, mutableAlias, first, second, publicAlias];
void typedValue;
`,
	);
	fixtureFile(root, 'src/consumer.ts', `import type { LocalAlias } from './main';\nconst value: LocalAlias = { value: true };\nvoid value;\n`);
	assert.deepEqual(
		aliasFindings(createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.ts'] })).map(f => [f.kind, f.name, f.replacement]),
		[
			['const', 'localAlias', 'base'],
			['type', 'InternalAlias', 'Contract'],
		],
	);
});

test('alias autofix replaces references and shorthand properties, supports the shared analysis overload, and is idempotent', () => {
	const root = fixtureRoot('hygiene-alias-fix-');
	// hygiene-ignore single-use -- Keep this source fixture path named so the test can identify the exact file under inspection.
	const file = fixtureFile(
		root,
		'src/main.ts',
		`const base = { value: true };
const alias = base;
	let value = alias.value;
const shorthand = { alias };
	let indexed = alias['value'];
void [value, shorthand, indexed];
`,
	);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	assert.deepEqual(
		aliasFindings(cfg, createHygieneAnalysis(cfg), true).map(f => f.name),
		['alias'],
	);
	const updated = fixtureText(root, 'src/main.ts');
	assert.equal(updated.includes('const alias = base;'), false);
	assert.match(updated, /let value = base\.value;/);
	assert.match(updated, /const shorthand = \{ alias: base \};/);
	assert.match(updated, /let indexed = base\['value'\];/);
	assert.deepEqual(aliasFindings(cfg), []);
	assert.equal(file.endsWith('src/main.ts'), true);
});

test('alias analysis preserves property snapshots and mutable roots', () => {
	const root = fixtureRoot('hygiene-alias-snapshots-');
	fixtureFile(
		root,
		'src/main.ts',
		`const state = { value: 1 };
const propertySnapshot = state.value;
const elementSnapshot = state['value'];
let current = state;
const mutableRootSnapshot = current;
state.value = 2;
current = { value: 3 };
export const result = [propertySnapshot, elementSnapshot, mutableRootSnapshot, state.value, current.value];
`,
	);
	assert.deepEqual(aliasFindings(createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.ts'] }), true), []);
	assert.match(fixtureText(root, 'src/main.ts'), /const propertySnapshot = state\.value;/);
	assert.match(fixtureText(root, 'src/main.ts'), /const elementSnapshot = state\['value'\];/);
	assert.match(fixtureText(root, 'src/main.ts'), /const mutableRootSnapshot = current;/);
});

test('alias autofix skips bindings shadowed at any replacement reference', () => {
	const root = fixtureRoot('hygiene-alias-shadow-');
	fixtureFile(
		root,
		'src/main.ts',
		`const base = { source: 'outer' };
const alias = base;
function read(base: { source: string }) {
  return alias.source + base.source;
}
void read;
`,
	);
	assert.deepEqual(aliasFindings(createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.ts'] }), true), []);
	assert.match(fixtureText(root, 'src/main.ts'), /const alias = base;/);
	assert.match(fixtureText(root, 'src/main.ts'), /return alias\.source \+ base\.source;/);
});

test('alias analysis preserves transitive value chains and still removes independent aliases', () => {
	const root = fixtureRoot('hygiene-alias-chain-');
	fixtureFile(
		root,
		'src/main.ts',
		`const base = 7;
const first = base;
const second = first;
const third = second;
const independentBase = 11;
const independent = independentBase;
export const result = [third, independent];
`,
	);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	assert.deepEqual(
		aliasFindings(cfg).map(f => [f.name, f.replacement]),
		[['independent', 'independentBase']],
	);
	aliasFindings(cfg, true);
	assert.match(fixtureText(root, 'src/main.ts'), /const first = base;\nconst second = first;\nconst third = second;/);
	assert.doesNotMatch(fixtureText(root, 'src/main.ts'), /const independent =/);
	assert.deepEqual(aliasFindings(cfg), []);
});

test('alias analysis preserves chains whose target is shadowed, including type aliases', () => {
	const root = fixtureRoot('hygiene-alias-shadow-chain-');
	fixtureFile(
		root,
		'src/main.ts',
		`const base = 7;
const first = base;
const second = first;
function read(base: number, first: number) { return { second }; }
type Base = { value: number };
type First = Base;
type Second = First;
type IsolatedBase = { value: number };
type Isolated = IsolatedBase;
function readIsolated<IsolatedBase>(value: Isolated): number { return value.value; }
export const result = [read(2, 3).second, readIsolated<string>({ value: 7 })];
`,
	);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	assert.deepEqual(aliasFindings(cfg), []);
	assert.deepEqual(aliasFindings(cfg, true), []);
	assert.match(fixtureText(root, 'src/main.ts'), /const first = base;\nconst second = first;/);
	assert.match(fixtureText(root, 'src/main.ts'), /type First = Base;\ntype Second = First;/);
});

test('naming findings use shared analysis, report severity by replacement kind, and preserve protected declarations', () => {
	const root = fixtureRoot('hygiene-naming-');
	fixtureFile(
		root,
		'src/main.ts',
		'const category = true;\nconst activeValue = false;\nconst request = true;\nconst val = 0;\nfunction read(value: number) { return value; }\nfunction readOuter(value: number) { return val + value; }\nvoid [category, activeValue, request, read, readOuter];\n',
	);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
		protectedIdentifiers: ['request'],
	});
	assert.deepEqual(
		namingFindings(cfg, createHygieneAnalysis(cfg)).map(f => [f.name, f.suggestion, f.severity]),
		[
			['activeValue', 'activeVal', 'error'],
			['value', 'val', 'error'],
		],
	);
});

test('function-type callback parameters use their signature scope for replacement conflicts', () => {
	const root = fixtureRoot('hygiene-function-type-parameter-scope-');
	fixtureFile(root, 'src/main.ts', 'const val = 0;\ntype Change = (value: number) => number;\nvoid [val];\n');
	// hygiene-ignore single-use -- Keep config named across the analysis and rename assertions.
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	assert.deepEqual(
		namingFindings(cfg).map(({ name: n, suggestion: s }) => [n, s]),
		[['value', 'val']],
	);
});

test('exported repository declarations use replacements and update local references', () => {
	const root = fixtureRoot('hygiene-exported-replacement-');
	fixtureFile(root, 'src/main.ts', "export function evaluateFilterToken(value: string): string { return value; }\nconst result = evaluateFilterToken('ok');\nvoid result;\n");
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
		renameExports: true,
	});
	assert.deepEqual(
		namingFindings(cfg).map(({ name: n, suggestion: s }) => [n, s]),
		[
			['evaluateFilterToken', 'evalFilterToken'],
			['value', 'val'],
		],
	);
	assert.equal(fixNaming(cfg), 1);
	assert.equal(fixtureText(root, 'src/main.ts'), "export function evalFilterToken(val: string): string { return val; }\nconst result = evalFilterToken('ok');\nvoid result;\n");
});

test('safe naming fixes preserve serialized discriminator values and object keys', () => {
	const root = fixtureRoot('hygiene-serialized-naming-');
	// hygiene-ignore single-use -- Capture the original fixture text before the tested transformation changes or compares it.
	const orig = `const compareBrightness = (normalizesApiPitchers) => ({
	type: "terraBlock",
	terraBlock: "terraBlock",
	compareBrightness: normalizesApiPitchers,
	label: "compareBrightness normalizesApiPitchers",
});
// compareBrightness normalizesApiPitchers
void compareBrightness;
`;
	fixtureFile(root, 'src/main.ts', orig);
	assert.equal(fixNaming(createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.ts'] })), 1);
	assert.equal(
		fixtureText(root, 'src/main.ts'),
		`const compBrightness = (normApiPitchers) => ({
	type: "terraBlock",
	terraBlock: "terraBlock",
	compareBrightness: normApiPitchers,
	label: "compareBrightness normalizesApiPitchers",
});
// compareBrightness normalizesApiPitchers
void compBrightness;
`,
	);
});

test('safe naming fixes update TSDoc parameter names and preserve comment prose', () => {
	const root = fixtureRoot('hygiene-naming-tsdoc-');
	const documentation = `/**
 * Describes the normalized pitcher selection.
 * @param normalizesApiPitchers Pitcher data used to build the selection.
 * @returns The selected pitcher value.
 */`;
	// hygiene-ignore single-use -- Capture the original fixture text before the tested transformation changes or compares it.
	const orig = `${documentation}\nconst compareBrightness = (normalizesApiPitchers) => normalizesApiPitchers;\nvoid compareBrightness;\n`;
	fixtureFile(root, 'src/main.ts', orig);
	assert.equal(fixNaming(createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.ts'] })), 1);
	const updated = fixtureText(root, 'src/main.ts');
	const updatedDocumentation = documentation.replace('@param normalizesApiPitchers', '@param normApiPitchers');
	assert.ok(updated.startsWith(`${updatedDocumentation}\n`));
	assert.equal(updated.slice(0, updated.indexOf('\nconst ')), updatedDocumentation);
	assert.match(updated, /const compBrightness = \(normApiPitchers\) => normApiPitchers;/u);
	assert.ok(updated.endsWith('void compBrightness;\n'));
});

test('safe naming fixes destructured prop aliases and their TSDoc parameter names', () => {
	const root = fixtureRoot('hygiene-naming-destructured-tsdoc-');
	fixtureFile(root, 'src/main.tsx', '/** Displays the selected value.\n * @param value Selected option.\n */\nexport function Select({ value }: { value: string }) { return value; }\n');
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.tsx'],
	});
	assert.deepEqual(
		namingFindings(cfg).map(({ name: n, suggestion: s }) => [n, s]),
		[['value', 'val']],
	);
	assert.equal(fixNaming(cfg), 1);
	assert.equal(fixtureText(root, 'src/main.tsx'), '/** Displays the selected value.\n * @param val Selected option.\n */\nexport function Select({ value: val }: { value: string }) { return val; }\n');
	const staleRoot = fixtureRoot('hygiene-naming-stale-destructured-tsdoc-');
	fixtureFile(staleRoot, 'src/main.tsx', '/** Displays the selected value.\n * @param value Selected option.\n */\nexport function Select({ value: val }: { value: string }) { return val; }\n');
	const staleCfg = createHygieneCfg({
		root: staleRoot,
		sourceRoots: ['src'],
		extensions: ['.tsx'],
	});
	assert.deepEqual(namingFindings(staleCfg), []);
	assert.equal(fixNaming(staleCfg), 1);
	assert.equal(
		fixtureText(staleRoot, 'src/main.tsx'),
		'/** Displays the selected value.\n * @param val Selected option.\n */\nexport function Select({ value: val }: { value: string }) { return val; }\n',
	);
});

test('for-of event bindings use the concise loop alias', () => {
	const root = fixtureRoot('hygiene-naming-event-loop-');
	fixtureFile(root, 'src/main.ts', 'for (const event of events) console.log(event.type);\n');
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.ts'],
	});
	assert.deepEqual(
		namingFindings(cfg).map(({ name: n, suggestion: s }) => [n, s]),
		[['event', 'e']],
	);
	assert.equal(fixNaming(cfg), 1);
	assert.equal(fixtureText(root, 'src/main.ts'), 'for (const e of events) console.log(e.type);\n');
});

test('safe naming fixes rename only Astro frontmatter callbacks and preserve template bindings', () => {
	const root = fixtureRoot('hygiene-naming-astro-callbacks-');
	// hygiene-ignore single-use -- Capture the original fixture text before the tested transformation changes or compares it.
	const orig = `---\nconst page = 'outside';\nconst groups = [{ slug: 'overview' }];\nconst entries = groups.filter((organization) => organization.slug).map((organization) => ({ slug: organization.slug }));\n---\n<p>{page}</p>\n`;
	fixtureFile(root, 'src/index.astro', orig);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.astro'],
	});
	assert.deepEqual(
		namingFindings(cfg).map(({ name: n, suggestion: s }) => [n, s]),
		[
			['organization', 'org'],
			['organization', 'org'],
		],
	);
	assert.equal(fixNaming(cfg), 1);
	assert.equal(
		fixtureText(root, 'src/index.astro'),
		`---\nconst page = 'outside';\nconst groups = [{ slug: 'overview' }];\nconst entries = groups.filter((org) => org.slug).map((org) => ({ slug: org.slug }));\n---\n<p>{page}</p>\n`,
	);
	assert.deepEqual(namingFindings(cfg), []);
});

test('Astro naming findings inspect frontmatter only and keep offsets in the source file', () => {
	const root = fixtureRoot('hygiene-naming-astro-template-');
	const orig = `---\nconst records = [{ name: 'Terra' }];\nconst entries = records.filter((organization) => organization.name);\n---\n<a href="/organization">organization</a>\n`;
	fixtureFile(root, 'src/index.astro', orig);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.astro'],
	});
	const findings = namingFindings(cfg);
	assert.deepEqual(
		findings.map(({ name: n, suggestion: s }) => [n, s]),
		[['organization', 'org']],
	);
	assert.equal(findings[0]?.start, orig.indexOf('organization'));
	assert.equal(fixNaming(cfg), 1);
	assert.equal(fixtureText(root, 'src/index.astro'), `---\nconst records = [{ name: 'Terra' }];\nconst entries = records.filter((org) => org.name);\n---\n<a href="/organization">organization</a>\n`);
});

test('safe naming fixes leave Astro files with malformed frontmatter untouched', () => {
	const root = fixtureRoot('hygiene-naming-astro-malformed-');
	const orig = `---\nconst organizations = [{ slug: 'overview' }];\nconst entries = organizations.map((organization) => ({ slug: organization.slug }));\n`;
	fixtureFile(root, 'src/index.astro', orig);
	const cfg = createHygieneCfg({
		root,
		sourceRoots: ['src'],
		extensions: ['.astro'],
	});
	assert.deepEqual(namingFindings(cfg), []);
	assert.equal(fixNaming(cfg), 0);
	assert.equal(fixtureText(root, 'src/index.astro'), orig);
});
