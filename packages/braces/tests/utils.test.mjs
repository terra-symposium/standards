/**
 * packages/braces/tests/utils.test.mjs
 * Covers the package's internal range and AST helpers directly.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import test from 'node:test';
import utils from '../lib/utils.js';

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

// @terra-test-id braces.utils.exceeds-limit
test('range limit accepts integer strings and rejects invalid bounds', () => {
	assert.equal(utils.exceedsLimit('1', '5', 1, 4), true);
	assert.equal(utils.exceedsLimit(1, 3, 1, 4), false);
	assert.equal(utils.exceedsLimit(1.2, 5, 1, 4), false);
	assert.equal(utils.exceedsLimit(1, 5, 1, false), false);
});

// @terra-test-id braces.utils.enclose-brace
test('encloseBrace marks a non-expandable brace literal and leaves alternatives open', () => {
	const literal = { type: 'brace', commas: 0, ranges: 0 };
	assert.equal(utils.encloseBrace(literal), true);
	assert.equal(literal.invalid, true);
	assert.equal(utils.encloseBrace({ type: 'brace', commas: 1, ranges: 0 }), false);
	assert.equal(utils.encloseBrace({ type: 'text', commas: 0, ranges: 0 }), false);
});

// @terra-test-id braces.utils.invalid-brace
test('isInvalidBrace recognizes literal, malformed, and expandable nodes', () => {
	assert.equal(utils.isInvalidBrace({ type: 'text' }), false);
	assert.equal(utils.isInvalidBrace({ type: 'brace', invalid: true }), true);
	assert.equal(utils.isInvalidBrace({ type: 'brace', dollar: true }), true);
	const empty = {
		type: 'brace',
		commas: 0,
		ranges: 0,
		open: true,
		close: true,
	};
	assert.equal(utils.isInvalidBrace(empty), true);
	assert.equal(empty.invalid, true);
	assert.equal(
		utils.isInvalidBrace({
			type: 'brace',
			commas: 1,
			ranges: 0,
			open: true,
			close: true,
		}),
		false,
	);
	const unclosed = {
		type: 'brace',
		commas: 1,
		ranges: 0,
		open: true,
		close: false,
	};
	assert.equal(utils.isInvalidBrace(unclosed), true);
	assert.equal(unclosed.invalid, true);
});

// @terra-test-id braces.utils.open-close
test('isOpenOrClose recognizes delimiter nodes and brace endpoint flags', () => {
	assert.equal(utils.isOpenOrClose({ type: 'open' }), true);
	assert.equal(utils.isOpenOrClose({ type: 'close' }), true);
	assert.equal(utils.isOpenOrClose({ type: 'brace', open: true }), true);
	assert.equal(utils.isOpenOrClose({ type: 'brace', close: true }), true);
	assert.equal(utils.isOpenOrClose({ type: 'brace' }), false);
});

// @terra-test-id braces.utils.reduce
test('reduce gathers text and converts range nodes in place', () => {
	const nodes = [{ type: 'text', value: 'a' }, { type: 'range' }, { type: 'other' }, { type: 'text', value: 'b' }];
	assert.deepEqual(utils.reduce(nodes), ['a', 'b']);
	assert.equal(nodes[1].type, 'text');
});

// @terra-test-id braces.utils.flatten
test('flatten recursively joins arrays and omits undefined entries', () => {
	assert.deepEqual(utils.flatten('a', ['b', ['c', undefined]], undefined, ['d']), ['a', 'b', 'c', 'd']);
});
