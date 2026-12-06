/**
 * packages/braces/tests/public.test.mjs
 * Checks the Braces package entrypoint and its public runtime behavior.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

import assert from 'node:assert/strict';
import test from 'node:test';
import braces from '../index.js';
import constants from '../lib/constants.js';

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

// @terra-test-id braces.api.main-default
test("braces compiles alternatives through its utility functions", () => {
  assert.deepEqual(braces("{a,b}"), ["(a|b)"]);
});

test("braces expands numeric ranges and enforces the configured limit", () => {
  assert.deepEqual(braces("{1..3}", { expand: true }), ["1", "2", "3"]);
  assert.throws(
    () => braces("{1..3}", { expand: true, rangeLimit: 2 }),
    RangeError,
  );
});

test("braces preserves nested alternatives", () => {
  assert.deepEqual(braces("a/{b,{1..2}}", { expand: true }), [
    "a/b",
    "a/1",
    "a/2",
  ]);
});

// @terra-test-id braces.expand.nested-prefixes
test('braces expansion combines nested alternatives with prefixes and suffixes in source order', () => {
	assert.deepEqual(braces.expand('root/{a,{1..2}}/leaf'), ['root/a/leaf', 'root/1/leaf', 'root/2/leaf']);
});

// @terra-test-id braces.expand.empty-alternatives
test('braces expansion preserves empty alternatives unless noempty is requested', () => {
	assert.deepEqual(braces.expand('{,a}'), ['', 'a']);
	assert.deepEqual(braces.expand('{,a}', { noempty: true }), ['a']);
	assert.deepEqual(braces.expand('{a,a}', { nodupes: true }), ['a']);
});

// @terra-test-id braces.expand.range-limit
test('braces expansion enforces range limits and allows a deliberate override', () => {
	assert.throws(() => braces.expand('{1..3}', { rangeLimit: 2 }), {
		name: 'RangeError',
		message: /range limit/u,
	});
	assert.deepEqual(braces.expand('{1..3}', { rangeLimit: 3 }), ['1', '2', '3']);
});

// @terra-test-id braces.expand.invalid-pattern
test('braces expansion preserves malformed patterns', () => {
	assert.deepEqual(braces.expand('{a'), ['{a']);
});

// @terra-test-id braces.stringify.nested-ast
test('braces stringify preserves expression syntax from strings and parsed ASTs', () => {
	const pattern = 'root/{a,{1..2}}/leaf';
	assert.equal(braces.stringify(pattern), pattern);
	assert.equal(braces.stringify(braces.parse(pattern)), pattern);
});

// @terra-test-id braces.stringify.malformed-input
test('braces stringify preserves malformed patterns and rejects a null AST', () => {
	assert.equal(braces.stringify('{a'), '{a');
	assert.throws(() => braces.stringify(null), TypeError);
});

// @terra-test-id braces.compile.ranges-and-alternatives
test('braces compiler emits deterministic regex fragments for alternatives and padded ranges', () => {
	assert.equal(braces.compile('{a,{b,c}}'), '(a|(b|c))');
	assert.equal(braces.compile('{01..03}'), '(0[1-3])');
	assert.equal(braces.compile('{1..3}'), '([1-3])');
});

// @terra-test-id braces.compile.invalid-escape
test('braces compiler preserves malformed input and escapes its invalid opener on request', () => {
	assert.equal(braces.compile('{a'), '{a');
	assert.equal(braces.compile('{a', { escapeInvalid: true }), '\\{a');
});

// @terra-test-id braces.compile.escaped-delimiter
test('braces compiler keeps an escaped comma literal while compiling alternatives', () => {
	const expression = new RegExp(`^${braces.compile(String.raw`{a\,b,c}`)}$`, 'u');
	assert.equal(expression.test('a,b'), true);
	assert.equal(expression.test('c'), true);
	assert.equal(expression.test('a'), false);
});

// @terra-test-id braces.parse.max-depth-boundary
test('braces accepts the configured maximum nesting depth and rejects the next level', () => {
	for (const [name, open, close] of [
		['braces', '{', '}'],
		['parentheses', '(', ')'],
	]) {
		const pattern = depth => `${open.repeat(depth)}x${close.repeat(depth)}`;
		assert.doesNotThrow(() => braces.parse(pattern(100)), `${name} at the maximum depth`);
		assert.throws(() => braces.parse(pattern(101)), { name: 'SyntaxError', message: /max depth \(100\)/u }, `${name} above the maximum depth`);
	}
});

// @terra-test-id braces.parse.max-length-boundary
test('braces parser accepts its configured input length and rejects the next character', () => {
	assert.equal(braces.parse('abc', { maxLength: 3 }).input, 'abc');
	assert.throws(() => braces.parse('abc', { maxLength: 2 }), {
		name: 'SyntaxError',
		message: 'Input length (3), exceeds max characters (2)',
	});
	assert.throws(() => braces.parse(123), {
		name: 'TypeError',
		message: 'Expected a string',
	});
});

// @terra-test-id braces.constants.default-max-length-boundary
test('braces parser enforces the default maximum input length from its constant', () => {
	assert.equal(constants.MAX_LENGTH, 10000);
	const atLimit = 'x'.repeat(constants.MAX_LENGTH);
	assert.equal(braces.parse(atLimit).input, atLimit);
	assert.throws(() => braces.parse(`${atLimit}x`), {
		name: 'SyntaxError',
		message: `Input length (${constants.MAX_LENGTH + 1}), exceeds max characters (${constants.MAX_LENGTH})`,
	});
});

// @terra-test-id braces.constants.escaped-delimiters
test('braces expansion treats escaped commas, dots, and braces as literal text', () => {
	assert.equal(constants.CHAR_BACKSLASH, '\\');
	assert.equal(constants.CHAR_COMMA, ',');
	assert.equal(constants.CHAR_DOT, '.');
	assert.deepEqual(braces.expand(String.raw`{a\,b,c}`), ['a,b', 'c']);
	assert.deepEqual(braces.expand(String.raw`{a\.b,c}`), ['a.b', 'c']);
	assert.deepEqual(braces.expand(String.raw`a\{b}`), ['a{b}']);
});

// @terra-test-id braces.parse.unclosed-brace
test('braces parser preserves unclosed brace text and marks its nodes invalid', () => {
	const nodes = braces.parse('{a').nodes;
	assert.deepEqual(
		nodes.slice(1, -1).map(({ type, value, isOpen, invalid }) => ({
			type,
			value,
			isOpen,
			invalid,
		})),
		[
			{ type: 'text', value: '{', isOpen: true, invalid: true },
			{ type: 'text', value: 'a', isOpen: undefined, invalid: true },
		],
	);
});

// @terra-test-id braces.api.all-entrypoints
test('all string entrypoints apply the nesting limit before recursive processing', () => {
	const pattern = `{${'('.repeat(101)}x${')'.repeat(101)}}`;
	for (const [name, run] of [
		['default', input => braces(input)],
		['create', input => braces.create(input)],
		['parse', input => braces.parse(input)],
		['stringify', input => braces.stringify(input)],
		['compile', input => braces.compile(input)],
		['expand', input => braces.expand(input)],
		['expand option', input => braces(input, { expand: true })],
	]) {
		assert.throws(() => run(pattern), { name: 'SyntaxError', message: /max depth \(100\)/u }, name);
	}
});

test('custom nesting limits may narrow but cannot raise the parser safety cap', () => {
	const pattern = depth => `${'{'.repeat(depth)}x${'}'.repeat(depth)}`;
	assert.doesNotThrow(() => braces.parse(pattern(4), { maxDepth: 4 }));
	assert.throws(() => braces.parse(pattern(5), { maxDepth: 4 }), {
		name: 'SyntaxError',
	});
	assert.throws(() => braces.parse(pattern(101), { maxDepth: 1000 }), {
		name: 'SyntaxError',
		message: /max depth \(100\)/u,
	});
});

// @terra-test-id braces.parse.parent-prev-links
test('braces parser links inserted nodes to parents and previous siblings', () => {
	const ast = braces.parse('{a,b}');
	const brace = ast.nodes.find(({ type }) => type === 'brace');
	const comma = brace.nodes.find(({ type }) => type === 'comma');
	const afterComma = brace.nodes[brace.nodes.indexOf(comma) + 1];

	assert.equal(brace.parent, ast);
	assert.equal(comma.parent, brace);
	assert.equal(afterComma.prev, comma);
	assert.equal(afterComma.parent, brace);
});
