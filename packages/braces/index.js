/**
 * packages/braces/index.js
 * Expands brace patterns into alternatives or regular-expression fragments.
 */

'use strict';
const stringify = require('./lib/stringify');
const compile = require('./lib/compile');
const expand = require('./lib/expand');
const parse = require('./lib/parse');

/**
 * Expand the given pattern or create a regex-compatible string.
 *
 * ```js
 * const braces = require('braces');
 * console.log(braces('{a,b,c}', { compile: true })); //=> ['(a|b|c)']
 * console.log(braces('{a,b,c}')); //=> ['a', 'b', 'c']
 * ```
 *
 * @param input - Brace pattern or array of patterns to process.
 * @param opts - Options controlling expansion, compilation, and duplicate removal.
 *
 * @returns An array of expanded patterns or compiled pattern strings.
 *
 * @api public
 */

// @terra-test-source braces.api.main
const braces = (input, opts = {}) => {
	let output = [];
	if (Array.isArray(input)) {
		for (const pattern of input) {
			const result = braces.create(pattern, opts);
			if (Array.isArray(result)) {
				output.push(...result);
			} else {
				output.push(result);
			}
		}
	} else {
		output = [].concat(braces.create(input, opts));
	}
	if (opts && opts.expand === true && opts.nodupes === true) output = [...new Set(output)];
	return output;
};

/*
 * Parse the given `str` with the given `options`.
 *
 * ```js
 * // braces.parse(pattern, [, options]);
 * const ast = braces.parse('a/{b,c}/d');
 * console.log(ast);
 * ```
 * @param {String} pattern Brace pattern to parse
 * @param {Object} options
 * @return {Object} Returns an AST
 * @api public
 */

braces.parse = // @terra-test-source braces.api.parse
	(input, opts = {}) => parse(input, opts);

/*
 * Creates a braces string from an AST, or an AST node.
 *
 * ```js
 * const braces = require('braces');
 * let ast = braces.parse('foo/{a,b}/bar');
 * console.log(stringify(ast.nodes[2])); //=> '{a,b}'
 * ```
 * @param {String} `input` Brace pattern or AST.
 * @param {Object} `options`
 * @return {Array} Returns an array of expanded values.
 * @api public
 */

braces.stringify = // @terra-test-source braces.api.stringify
	(input, opts = {}) => {
		if (typeof input === 'string') return stringify(braces.parse(input, opts), opts);
		return stringify(input, opts);
	};

/*
 * Compiles a brace pattern into a regex-compatible, optimized string.
 * This method is called by the main [braces](#braces) function by default.
 *
 * ```js
 * const braces = require('braces');
 * console.log(braces.compile('a/{b,c}/d'));
 * //=> ['a/(b|c)/d']
 * ```
 * @param {String} `input` Brace pattern or AST.
 * @param {Object} `options`
 * @return {Array} Returns an array of expanded values.
 * @api public
 */

braces.compile = // @terra-test-source braces.api.compile
	(input, opts = {}) => {
		if (typeof input === 'string') input = braces.parse(input, opts);
		return compile(input, opts);
	};

/*
 * Expands a brace pattern into an array. This method is called by the
 * main [braces](#braces) function when `options.expand` is true. Before
 * using this method it's recommended that you read the [performance notes](#performance))
 * and advantages of using [.compile](#compile) instead.
 *
 * ```js
 * const braces = require('braces');
 * console.log(braces.expand('a/{b,c}/d'));
 * //=> ['a/b/d', 'a/c/d'];
 * ```
 * @param {String} `pattern` Brace pattern
 * @param {Object} `options`
 * @return {Array} Returns an array of expanded values.
 * @api public
 */

braces.expand = // @terra-test-source braces.api.expand
	(input, opts = {}) => {
		if (typeof input === 'string') input = braces.parse(input, opts);
		let result = expand(input, opts);

		// filter out empty strings if specified
		if (opts.noempty === true) result = result.filter(Boolean);

		// filter out duplicates if specified
		if (opts.nodupes === true) result = [...new Set(result)];
		return result;
	};

/*
 * Processes a brace pattern and returns either an expanded array
 * (if `options.expand` is true), a highly optimized regex-compatible string.
 * This method is called by the main [braces](#braces) function.
 *
 * ```js
 * const braces = require('braces');
 * console.log(braces.create('user-{200..300}/project-{a,b,c}-{1..10}'))
 * //=> 'user-(20[0-9]|2[1-9][0-9]|300)/project-(a|b|c)-([1-9]|10)'
 * ```
 * @param {String} `pattern` Brace pattern
 * @param {Object} `options`
 * @return {Array} Returns an array of expanded values.
 * @api public
 */

braces.create = // @terra-test-source braces.api.create
	(input, opts = {}) => {
		if (input === '' || input.length < 3) return [input];
		return opts.expand !== true ? braces.compile(input, opts) : braces.expand(input, opts);
	};

/*
 * Expose "braces"
 */

module.exports = braces;
