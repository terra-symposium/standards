/**
 * packages/braces/lib/parse.js
 * Parses brace-expression text into the tree used by expansion and compilation.
 */

'use strict';
const stringify = require('./stringify');

/**
 * Constants
 */

const {
	MAX_DEPTH,
	MAX_LENGTH,
	CHAR_BACKSLASH /* \ */,
	CHAR_BACKTICK /* ` */,
	CHAR_COMMA /* , */,
	CHAR_DOT /* . */,
	CHAR_LEFT_PARENTHESES /* ( */,
	CHAR_RIGHT_PARENTHESES /* ) */,
	CHAR_LEFT_CURLY_BRACE /* { */,
	CHAR_RIGHT_CURLY_BRACE /* } */,
	CHAR_LEFT_SQUARE_BRACKET /* [ */,
	CHAR_RIGHT_SQUARE_BRACKET /* ] */,
	CHAR_DOUBLE_QUOTE /* " */,
	CHAR_SINGLE_QUOTE /* ' */,
	CHAR_NO_BREAK_SPACE,
	CHAR_ZERO_WIDTH_NOBREAK_SPACE,
} = require('./constants');

/**
 * Parses a brace pattern into the syntax tree used by the compile and expand steps.
 *
 * @param input - Brace pattern text to parse.
 * @param options - Parsing options, including maximum length, depth, and escaping behavior.
 *
 * @return The root syntax-tree node and its parsed children.
 */

// @terra-test-source braces.parse
const parse = (input, options = {}) => {
	if (typeof input !== 'string') throw new TypeError('Expected a string');
	const opts = options || {};
	const max = typeof opts.maxLength === 'number' ? Math.min(MAX_LENGTH, opts.maxLength) : MAX_LENGTH;
	const maxDepth = Number.isFinite(opts.maxDepth) ? Math.min(MAX_DEPTH, opts.maxDepth) : MAX_DEPTH;
	if (input.length > max) throw new SyntaxError(`Input length (${input.length}), exceeds max characters (${max})`);
	const ast = { type: 'root', input, nodes: [] };
	const stack = [ast];
	let block = ast;
	let prev = ast;
	let brackets = 0;
	const length = input.length;
	let index = 0;
	let depth = 0;
	let nesting = 0;
	let val;

	// HELPERS
	// @terra-test-source braces.parse.advance
	const advance = () => input[index++];
	// @terra-test-source braces.parse.push
	const push = node => {
		if (node.type === 'text' && prev.type === 'dot') prev.type = 'text';
		if (prev && prev.type === 'text' && node.type === 'text') {
			prev.value += node.value;
			return;
		}
		block.nodes.push(node);
		node.parent = block;
		node.prev = prev;
		prev = node;
		return node;
	};
	push({ type: 'bos' });
	while (index < length) {
		block = stack[stack.length - 1];
		val = advance();

		// INVALID CHARACTERS
		if (val === CHAR_ZERO_WIDTH_NOBREAK_SPACE || val === CHAR_NO_BREAK_SPACE) continue;

		// ESCAPED CHARACTERS
		if (val === CHAR_BACKSLASH) {
			push({
				type: 'text',
				value: (options.keepEscaping ? val : '') + advance(),
			});
			continue;
		}

		// RIGHT SQUARE BRACKET (LITERAL)

		if (val === CHAR_RIGHT_SQUARE_BRACKET) {
			push({ type: 'text', value: '\\' + val });
			continue;
		}

		// LEFT SQUARE BRACKET
		if (val === CHAR_LEFT_SQUARE_BRACKET) {
			brackets++;
			let next;
			while (index < length && (next = advance())) {
				val += next;
				if (next === CHAR_LEFT_SQUARE_BRACKET) {
					brackets++;
					continue;
				}
				if (next === CHAR_BACKSLASH) {
					val += advance();
					continue;
				}
				if (next === CHAR_RIGHT_SQUARE_BRACKET) {
					brackets--;
					if (brackets === 0) {
						break;
					}
				}
			}
			push({ type: 'text', value: val });
			continue;
		}

		// PARENTHESES
		if (val === CHAR_LEFT_PARENTHESES) {
			if (nesting + 1 > maxDepth) {
				throw new SyntaxError(`Input depth (${nesting + 1}), exceeds max depth (${maxDepth})`);
			}
			nesting++;
			block = push({ type: 'paren', nodes: [] });
			stack.push(block);
			push({ type: 'text', value: val });
			continue;
		}
		if (val === CHAR_RIGHT_PARENTHESES) {
			if (block.type !== 'paren') {
				push({ type: 'text', value: val });
				continue;
			}
			block = stack.pop();
			push({ type: 'text', value: val });
			nesting--;
			block = stack[stack.length - 1];
			continue;
		}

		// QUOTED TEXT
		if (val === CHAR_DOUBLE_QUOTE || val === CHAR_SINGLE_QUOTE || val === CHAR_BACKTICK) {
			const open = val;
			let next;
			if (options.keepQuotes !== true) {
				val = '';
			}
			while (index < length && (next = advance())) {
				if (next === CHAR_BACKSLASH) {
					val += next + advance();
					continue;
				}
				if (next === open) {
					if (options.keepQuotes === true) val += next;
					break;
				}
				val += next;
			}
			push({ type: 'text', value: val });
			continue;
		}

		// LEFT CURLY BRACE
		if (val === CHAR_LEFT_CURLY_BRACE) {
			if (nesting + 1 > maxDepth) {
				throw new SyntaxError(`Input depth (${nesting + 1}), exceeds max depth (${maxDepth})`);
			}
			nesting++;
			depth++;
			block = push({
				type: 'brace',
				open: true,
				close: false,
				dollar: (prev.value && prev.value.slice(-1) === '$') || block.dollar === true,
				depth,
				commas: 0,
				ranges: 0,
				nodes: [],
			});
			stack.push(block);
			push({ type: 'open', value: val });
			continue;
		}

		// RIGHT CURLY BRACE
		if (val === CHAR_RIGHT_CURLY_BRACE) {
			if (block.type !== 'brace') {
				push({ type: 'text', value: val });
				continue;
			}
			block = stack.pop();
			block.close = true;
			push({ type: 'close', value: val });
			nesting--;
			depth--;
			block = stack[stack.length - 1];
			continue;
		}

		// COMMA
		if (val === CHAR_COMMA && depth > 0) {
			if (block.ranges > 0) {
				block.ranges = 0;
				block.nodes = [block.nodes.shift(), { type: 'text', value: stringify(block) }];
			}
			push({ type: 'comma', value: val });
			block.commas++;
			continue;
		}

		// RANGE DOT
		if (val === CHAR_DOT && depth > 0 && block.commas === 0) {
			const siblings = block.nodes;
			if (depth === 0 || siblings.length === 0) {
				push({ type: 'text', value: val });
				continue;
			}
			if (prev.type === 'dot') {
				block.range = [];
				prev.value += val;
				prev.type = 'range';
				if (block.nodes.length !== 3 && block.nodes.length !== 5) {
					block.invalid = true;
					block.ranges = 0;
					prev.type = 'text';
					continue;
				}
				block.ranges++;
				block.args = [];
				continue;
			}
			if (prev.type === 'range') {
				siblings.pop();
				const before = siblings[siblings.length - 1];
				before.value += prev.value + val;
				prev = before;
				block.ranges--;
				continue;
			}
			push({ type: 'dot', value: val });
			continue;
		}

		// TEXT
		push({ type: 'text', value: val });
	}

	// Mark imbalanced braces and brackets as invalid
	do {
		block = stack.pop();
		if (block.type !== 'root') {
			block.nodes.forEach(
				// @terra-test-source braces.parse.invalid-node
				n => {
					if (!n.nodes) {
						if (n.type === 'open') n.isOpen = true;
						if (n.type === 'close') n.isClose = true;
						if (!n.nodes) n.type = 'text';
						n.invalid = true;
					}
				},
			);

			// get the location of the block on parent.nodes (block's siblings)
			const parent = stack[stack.length - 1];
			// replace the (invalid) block with it's nodes
			parent.nodes.splice(parent.nodes.indexOf(block), 1, ...block.nodes);
		}
	} while (stack.length > 0);
	push({ type: 'eos' });
	return ast;
};
module.exports = parse;
