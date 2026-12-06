/**
 * packages/braces/lib/expand.js
 * Expands brace alternatives and ranges while enforcing parser limits.
 */

'use strict';
const fill = require('fill-range');
const stringify = require('./stringify');
const { encloseBrace, exceedsLimit, flatten, reduce } = require('./utils');
/**
 * Combines queued prefixes with brace alternatives while preserving nested arrays.
 *
 * @param queue Existing prefixes to combine with the next alternatives.
 * @param stash Alternatives to append to each prefix.
 * @param enclose Whether string alternatives need brace delimiters restored.
 *
 * @return Flattened combinations in source order.
 */
// @terra-test-source braces.expand.append
const append = (queue = '', stash = '', enclose = false) => {
	const result = [];
	queue = [].concat(queue);
	stash = [].concat(stash);
	if (!stash.length) return queue;
	if (!queue.length)
		return enclose
			? flatten(stash).map(
					// @terra-test-source braces.expand.append-enclose
					e => `{${e}}`,
				)
			: stash;
	for (const item of queue) {
		if (Array.isArray(item)) {
			for (const val of item) {
				result.push(append(val, stash, enclose));
			}
		} else {
			for (let ele of stash) {
				if (enclose === true && typeof ele === 'string') ele = `{${ele}}`;
				result.push(Array.isArray(ele) ? append(item, ele, enclose) : item + ele);
			}
		}
	}
	return flatten(result);
};
/**
 * Expands a parsed brace-expression tree into its concrete string alternatives.
 *
 * @param ast Root node produced by the braces parser.
 * @param opts Expansion options, including the maximum allowed range size.
 *
 * @return Every expanded alternative in source order.
 */
// @terra-test-source braces.expand
const expand = (ast, opts = {}) => {
	// @terra-test-source braces.expand.walk
	const walk = (node, parent = {}, rangeLimit = opts.rangeLimit === undefined ? 1000 : opts.rangeLimit) => {
		node.queue = [];
		let p = parent;
		let q = parent.queue;
		while (p.type !== 'brace' && p.type !== 'root' && p.parent) {
			p = p.parent;
			q = p.queue;
		}
		if (node.invalid || node.dollar) {
			q.push(append(q.pop(), stringify(node, opts)));
			return;
		}
		if (node.type === 'brace' && node.invalid !== true && node.nodes.length === 2) {
			q.push(append(q.pop(), ['{}']));
			return;
		}
		if (node.nodes && node.ranges > 0) {
			const args = reduce(node.nodes);
			if (exceedsLimit(...args, opts.step, rangeLimit)) {
				throw new RangeError('expanded array length exceeds range limit. Use options.rangeLimit to increase or disable the limit.');
			}
			let range = fill(...args, opts);
			if (range.length === 0) {
				range = stringify(node, opts);
			}
			q.push(append(q.pop(), range));
			node.nodes = [];
			return;
		}
		const enclose = encloseBrace(node);
		let queue = node.queue;
		let block = node;
		while (block.type !== 'brace' && block.type !== 'root' && block.parent) {
			block = block.parent;
			queue = block.queue;
		}
		for (let i = 0; i < node.nodes.length; i++) {
			const child = node.nodes[i];
			if (child.type === 'comma' && node.type === 'brace') {
				if (i === 1) queue.push('');
				queue.push('');
				continue;
			}
			if (child.type === 'close') {
				q.push(append(q.pop(), queue, enclose));
				continue;
			}
			if (child.value && child.type !== 'open') {
				queue.push(append(queue.pop(), child.value));
				continue;
			}
			if (child.nodes) walk(child, node, rangeLimit);
		}
		return queue;
	};
	return flatten(walk(ast));
};
module.exports = expand;
