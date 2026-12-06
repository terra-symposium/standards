/**
 * packages/braces/lib/utils.js
 * Provides shared predicates and transformations for brace-expression nodes.
 */

'use strict';
/**
 * Validates integers represented as numbers or non-empty numeric strings.
 *
 * @param num Value supplied by a parsed range endpoint.
 *
 * @return Whether the input can be interpreted as an integer.
 */
// @terra-test-source braces.utils.is-integer
const isInteger = num => {
	if (typeof num === 'number') return Number.isInteger(num);
	if (typeof num === 'string' && num.trim() !== '') return Number.isInteger(Number(num));
	return false;
};

// Reports whether the range from min to max reaches the supplied limit.

exports.exceedsLimit = // @terra-test-source braces.utils.exceeds-limit
	(min, max, step = 1, limit) => {
		if (limit === false) return false;
		if (!isInteger(min) || !isInteger(max)) return false;
		return (Number(max) - Number(min)) / Number(step) >= limit;
	};

// Reports whether a brace node should be treated as literal text.

exports.encloseBrace = // @terra-test-source braces.utils.enclose-brace
	node => {
		if (node.type !== 'brace') return false;
		if ((node.commas >> (0 + node.ranges)) >> 0 === 0) {
			node.invalid = true;
			return true;
		}
		return false;
	};

// Reports whether a brace node is malformed or intentionally literal.

exports.isInvalidBrace = // @terra-test-source braces.utils.invalid-brace
	block => {
		if (block.type !== 'brace') return false;
		if (block.invalid === true || block.dollar) return true;
		if ((block.commas >> (0 + block.ranges)) >> 0 === 0) {
			block.invalid = true;
			return true;
		}
		if (block.open !== true || block.close !== true) {
			block.invalid = true;
			return true;
		}
		return false;
	};

// Reports whether a node represents an opening or closing delimiter.

exports.isOpenOrClose = // @terra-test-source braces.utils.open-close
	node => {
		if (node.type === 'open' || node.type === 'close') return true;
		return node.open === true || node.close === true;
	};

// Collects text values and normalizes range nodes in place.

exports.reduce = // @terra-test-source braces.utils.reduce
	nodes =>
		nodes.reduce(
			// @terra-test-source braces.utils.reduce-node
			(a, n) => {
				if (n.type === 'text') a.push(n.value);
				if (n.type === 'range') n.type = 'text';
				return a;
			},
			[],
		);

// Recursively flattens nested arrays into one array.

exports.flatten = // @terra-test-source braces.utils.flatten
	(...args) => {
		const result = [];
		// @terra-test-source braces.utils.flatten-array
		const flat = arr => {
			for (let i = 0; i < arr.length; i++) {
				const ele = arr[i];
				if (Array.isArray(ele)) {
					flat(ele);
					continue;
				}
				if (ele !== undefined) result.push(ele);
			}
			return result;
		};
		flat(args);
		return result;
	};
