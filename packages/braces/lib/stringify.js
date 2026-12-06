/**
 * packages/braces/lib/stringify.js
 * Serializes a parsed brace-expression tree back to text.
 */

'use strict';
const { isInvalidBrace, isOpenOrClose } = require('./utils');
module.exports = // @terra-test-source braces.stringify
	(ast, opts = {}) => {
		// @terra-test-source braces.stringify.node
		const stringify = (node, parent = {}) => {
			let output = '';
			if (node.value) {
				if (((opts.escapeInvalid && isInvalidBrace(parent)) || (node.invalid === true && opts.escapeInvalid === true)) && isOpenOrClose(node)) {
					return '\\' + node.value;
				}
				return node.value;
			}
			if (node.value) return node.value;
			if (node.nodes) {
				for (const child of node.nodes) {
					output += stringify(child);
				}
			}
			return output;
		};
		return stringify(ast);
	};
