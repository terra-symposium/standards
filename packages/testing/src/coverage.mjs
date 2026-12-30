/**
 * packages/testing/src/coverage.mjs
 * Discovers source-function coverage markers and validates assertion-bearing test ownership plans.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { isAbsolute, resolve, relative, sep } from 'node:path';
import ts from 'typescript';
const TSX_U_REGEX = /\.tsx$/u;
const JSX_U_REGEX = /\.jsx?$/u;
const TS_MTS_CTS_U_REGEX = /\.(?:ts|mts|cts)$/u;
const A_Z0_9_A_Z0_9_U_REGEX = /^[a-z0-9][a-z0-9._/-]*$/u;

const srcExts = new Set(['.ts', '.tsx', '.js', '.jsx', '.mts', '.cts', '.mjs', '.cjs']);

// @terra-test-source testing.coverage.source-files
// hygiene-ignore single-use -- Keep the named recursive repository inventory and its explicit coverage marker distinct from per-file compiler analysis.
/**
 * Lists repository source files outside generated, dependency, and test trees.
 *
 * @param {string} root Absolute repository root.
 *
 * @return {string[]} Repository-relative source paths using forward slashes.
 */
function srcFiles(root) {
	const files = [];
	// @terra-test-source testing.coverage.source-files.visit
	const visit = dir => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			if (['.git', 'dist', 'node_modules', 'tests'].includes(entry.name)) continue;
			const absolute = resolve(dir, entry.name);
			if (entry.isDirectory()) visit(absolute);
			else if (entry.isFile() && srcExts.has(entry.name.slice(entry.name.lastIndexOf('.')))) files.push(relative(root, absolute).replaceAll('\\', '/'));
		}
	};
	visit(root);
	return files;
}

// @terra-test-source testing.coverage.glob-regex
/**
 * Compiles the package's supported source-glob syntax into a regular expression.
 *
 * @param {string} pattern Repository-relative glob.
 *
 * @return {RegExp} Matcher for normalized repository paths.
 */
function globRegex(pattern) {
	let src = '^';
	for (let index = 0; index < pattern.length; index++) {
		const char = pattern[index];
		if (char === '*') {
			if (pattern[index + 1] === '*') {
				index++;
				if (pattern[index + 1] === '/') {
					index++;
					src += '(?:.*/)?';
				} else src += '.*';
			} else src += '[^/]*';
		} else if (char === '?') src += '[^/]';
		else src += char.replace(/[|\\{}()[\]^$+?.]/gu, '\\$&');
	}
	return new RegExp(`${src}$`, 'u');
}

// @terra-test-source testing.coverage.discover-functions
/**
 * Finds runtime function-like declarations and their leading source markers.
 *
 * @param {string} file Repository-relative source path.
 * @param {string} src Source text.
 *
 * @return {{marker: string|undefined, name: string, line: number}[]} Function inventory.
 */
function discoverFnMarkers(file, src) {
	const syntax = ts.createSourceFile(
		file,
		src,
		ts.ScriptTarget.Latest,
		true,
		TSX_U_REGEX.test(file) ? ts.ScriptKind.TSX : JSX_U_REGEX.test(file) ? ts.ScriptKind.JSX : TS_MTS_CTS_U_REGEX.test(file) ? ts.ScriptKind.TS : ts.ScriptKind.JS,
	);
	const decs = [];
	// @terra-test-source testing.coverage.discover-functions.visit
	const visit = node => {
		if (
			(ts.isFunctionDeclaration(node) ||
				ts.isMethodDeclaration(node) ||
				ts.isConstructorDeclaration(node) ||
				ts.isGetAccessorDeclaration(node) ||
				ts.isSetAccessorDeclaration(node) ||
				ts.isArrowFunction(node) ||
				ts.isFunctionExpression(node)) &&
			(ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ('body' in node && Boolean(node.body)))
		) {
			let markerOwner = node;
			if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
				// Only a function that is itself the initializer belongs to the
				// variable/property marker. Nested callbacks own their own leading
				// marker; climbing to the nearest declaration makes sibling callbacks
				// appear to share one source ID.
				const parent = node.parent;
				if ((ts.isVariableDeclaration(parent) || ts.isPropertyDeclaration(parent) || ts.isPropertyAssignment(parent)) && parent.initializer === node) {
					markerOwner = ts.isVariableDeclaration(parent) ? parent.parent.parent : parent;
				}
			}
			decs.push({
				marker: (
					src.slice(markerOwner.getFullStart(), markerOwner.getStart()) +
					(ts.getLeadingCommentRanges(src, markerOwner.getFullStart()) ?? [])
						.map(
							// @terra-test-source testing.coverage.discover-functions.comments

							c => src.slice(c.pos, c.end),
						)
						.join('\n')
				).match(/@terra-test-source\s+([a-z0-9][a-z0-9._/-]*)/u)?.[1],
				name:
					node.name && ts.isIdentifier(node.name)
						? node.name.text
						: markerOwner !== node && 'name' in markerOwner && markerOwner.name && ts.isIdentifier(markerOwner.name)
							? markerOwner.name.text
							: '<anonymous>',
				line: syntax.getLineAndCharacterOfPosition(node.getStart()).line + 1,
			});
		}
		ts.forEachChild(node, visit);
	};
	visit(syntax);
	return decs;
}

// @terra-test-source testing.coverage.assertion-test-ids
/**
 * Returns test IDs attached to registered test cases that contain an assertion.
 *
 * @param {string} file Repository-relative test path.
 * @param {string} src Test source text.
 *
 * @return {Set<string>} IDs declared on assertion-bearing `test` or `it` calls.
 */
function assertionTestIds(file, src) {
	const syntax = ts.createSourceFile(
		file,
		src,
		ts.ScriptTarget.Latest,
		true,
		TSX_U_REGEX.test(file) ? ts.ScriptKind.TSX : JSX_U_REGEX.test(file) ? ts.ScriptKind.JSX : TS_MTS_CTS_U_REGEX.test(file) ? ts.ScriptKind.TS : ts.ScriptKind.JS,
	);
	const ids = new Set();
	// @terra-test-source testing.coverage.assertion-test-ids.root-name
	const rootName = expr => {
		if (ts.isIdentifier(expr)) return expr.text;
		if (ts.isPropertyAccessExpression(expr)) return rootName(expr.expression);
		if (ts.isCallExpression(expr)) return rootName(expr.expression);
		return '';
	};
	const nonCaseMembers = new Set(['describe', 'fails', 'fixme', 'only', 'skip', 'skipIf', 'step', 'todo']);
	const invokedCallbackIndexes = new Map();
	// Fixture helpers count only when their body actually invokes the callback argument.
	const findInvokedCallbacks = node => {
		if (ts.isFunctionDeclaration(node) && node.name && node.body) {
			const indexes = new Set();
			const callbackNames = new Map(node.parameters.map((p, i) => [p.name && ts.isIdentifier(p.name) ? p.name.text : '', i]));
			const inspect = child => {
				if (child !== node.body && (ts.isFunctionExpression(child) || ts.isArrowFunction(child) || ts.isFunctionDeclaration(child))) return;
				if (ts.isCallExpression(child) && ts.isIdentifier(child.expression) && callbackNames.has(child.expression.text)) indexes.add(callbackNames.get(child.expression.text));
				ts.forEachChild(child, inspect);
			};
			inspect(node.body);
			if (indexes.size) invokedCallbackIndexes.set(node.name.text, indexes);
		}
		ts.forEachChild(node, findInvokedCallbacks);
	};
	findInvokedCallbacks(syntax);
	// @terra-test-source testing.coverage.assertion-test-ids.non-case
	// hygiene-ignore single-use -- The traversal returns early for excluded wrapper members without aborting the enclosing AST visitor; retained skipped/group calls must not count as assertion-bearing cases.
	const isNonCaseCall = expr => {
		let curr = expr;
		while (curr) {
			if (ts.isPropertyAccessExpression(curr)) {
				if (nonCaseMembers.has(curr.name.text)) return true;
				curr = curr.expression;
			} else if (ts.isCallExpression(curr)) curr = curr.expression;
			else break;
		}
		return false;
	};
	// @terra-test-source testing.coverage.assertion-test-ids.has-assertion
	const hasAssertion = (node, callback) => {
		let found = false;
		// @terra-test-source testing.coverage.assertion-test-ids.has-assertion.visit
		const visit = child => {
			if (found) return;
			if (child !== callback && (ts.isArrowFunction(child) || ts.isFunctionExpression(child) || ts.isFunctionDeclaration(child))) return;
			if (ts.isCallExpression(child)) {
				const expr = child.expression;
				if (
					(ts.isIdentifier(expr) && expr.text === 'assert') ||
					(ts.isPropertyAccessExpression(expr) &&
						(rootName(expr.expression) === 'assert' || (rootName(expr.expression) === 'expect' && /^(?:to[A-Z]|equal$|deep$|match$|throw$)/u.test(expr.name.text))))
				) {
					found = true;
					return;
				}
				const callbackIndexes = invokedCallbackIndexes.get(rootName(expr));
				if (callbackIndexes) {
					for (const index of callbackIndexes) {
						const argument = child.arguments[index];
						if (argument && (ts.isArrowFunction(argument) || ts.isFunctionExpression(argument)) && hasAssertion(argument, argument)) {
							found = true;
							return;
						}
					}
				}
			}
			ts.forEachChild(child, visit);
		};
		visit(node);
		return found;
	};
	// @terra-test-source testing.coverage.assertion-test-ids.visit
	const visit = node => {
		if (ts.isCallExpression(node)) {
			const callee = node.expression;
			const testName = rootName(callee);
			if (
				(testName === 'test' || testName === 'it') &&
				!isNonCaseCall(callee) &&
				node.arguments
					.filter(
						// @terra-test-source testing.coverage.assertion-test-ids.callbacks
						a => ts.isArrowFunction(a) || ts.isFunctionExpression(a),
					)
					.some(
						// @terra-test-source testing.coverage.assertion-test-ids.callback-check
						c => hasAssertion(c, c),
					)
			) {
				const comments = ts.getLeadingCommentRanges(src, node.getFullStart()) ?? [];
				for (const comment of comments) {
					const text = src.slice(comment.pos, comment.end);
					for (const match of text.matchAll(/@terra-test-id\s+([a-z0-9][a-z0-9._/-]*)/gu)) ids.add(match[1]);
				}
			}
		}
		ts.forEachChild(node, visit);
	};
	visit(syntax);
	return ids;
}

// @terra-test-source testing.coverage.validate-plan
/**
 * Validates complete function accounting in source scopes and links behavioral cases.
 *
 * @param {unknown} val Parsed coverage manifest.
 * @param {string} root Repository root.
 *
 * @return {asserts value is {version: 1, sources: string[], items: Array<object>}} Nothing when the manifest is valid.
 */
export function validCoveragePlan(val, root) {
	if (!val || typeof val !== 'object' || Array.isArray(val)) throw new Error('Coverage plan must be a JSON object.');
	const plan = /** @type {Record<string, unknown>} */ (val);
	if (plan.version !== 1 || !Array.isArray(plan.items) || !Array.isArray(plan.sources) || !plan.sources.length)
		throw new Error('Coverage plan must have version 1, a sources array, and an items array.');
	const rootPath = resolve(root);
	const patterns = plan.sources.map(
		// @terra-test-source testing.coverage.validate-plan.patterns
		p => {
			if (typeof p !== 'string' || !p.trim() || isAbsolute(p) || p.split('/').includes('..')) throw new Error(`Coverage source scope must be a repository-relative glob: ${p}`);
			if (/(^|\/)tests\//u.test(p)) throw new Error(`Coverage source scope cannot include tests/: ${p}`);
			return globRegex(p.replaceAll('\\', '/'));
		},
	);
	const scopedFiles = srcFiles(rootPath).filter(
		// @terra-test-source testing.coverage.validate-plan.match-scope
		f =>
			patterns.some(
				// @terra-test-source testing.coverage.validate-plan.scope-pattern
				p => p.test(f),
			),
	);
	if (!scopedFiles.length) throw new Error('Coverage source scopes did not match any source files.');
	const ids = new Set();
	const srcIds = new Set();
	const itemsById = new Map();
	const testIds = new Map();
	const assertionIdsByFile = new Map();
	// @terra-test-source testing.coverage.validate-plan.inside
	const inside = (path, basePath = rootPath) => {
		const rel = relative(basePath, path);
		return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
	};
	// @terra-test-source testing.coverage.validate-plan.read
	const read = (path, label) => {
		const absolute = resolve(rootPath, path);
		if (!inside(absolute) || !existsSync(absolute)) throw new Error(`${label} file does not exist inside the repository: ${path}`);
		return readFileSync(absolute, 'utf8');
	};
	// @terra-test-source testing.coverage.validate-plan.test-refs
	const validTestRefs = (item, refs) => {
		for (const [testIndex, testRaw] of refs.entries()) {
			if (!testRaw || typeof testRaw !== 'object' || Array.isArray(testRaw)) throw new Error(`Test reference ${item.id}[${testIndex}] must be an object.`);
			const ref = /** @type {Record<string, unknown>} */ (testRaw);
			if (typeof ref.id !== 'string' || !A_Z0_9_A_Z0_9_U_REGEX.test(ref.id) || typeof ref.file !== 'string' || !ref.file.trim())
				throw new Error(`Test reference ${item.id}[${testIndex}] needs a stable id and file.`);
			const testMarker = `@terra-test-id ${ref.id}`;
			const normTestPath = ref.file.replaceAll('\\', '/');
			const testPathParts = normTestPath.split('/');
			const testsDirIndex = testPathParts.indexOf('tests');
			if (testsDirIndex < 0 || testsDirIndex === testPathParts.length - 1 || testPathParts.includes('..')) throw new Error(`Behavior test ${ref.id} must reference a file under tests/: ${ref.file}.`);
			const absoluteTestPath = resolve(rootPath, normTestPath);
			if (!existsSync(absoluteTestPath)) throw new Error(`Behavior test ${ref.id} file does not exist inside the repository: ${ref.file}`);
			// hygiene-ignore single-use -- Resolve the repository root before the declared test directory and leaf to preserve filesystem validation order.
			const realRootPath = realpathSync(rootPath);
			const realTestsPath = realpathSync(resolve(rootPath, ...testPathParts.slice(0, testsDirIndex + 1)));
			// hygiene-ignore single-use -- Resolve the test leaf before the containment checks so a short-circuit cannot skip validation of the actual filesystem target.
			const realTestPath = realpathSync(absoluteTestPath);
			if (!inside(realTestsPath, realRootPath) || !inside(realTestPath, realTestsPath)) throw new Error(`Behavior test ${ref.id} must resolve to a file under tests/: ${ref.file}.`);
			if (!read(normTestPath, `Behavior test ${ref.id}`).includes(testMarker)) throw new Error(`Stale test reference ${ref.id}: expected marker "${testMarker}" in ${ref.file}.`);
			if (!assertionIdsByFile.has(normTestPath)) assertionIdsByFile.set(normTestPath, assertionTestIds(normTestPath, read(normTestPath, `Behavior test ${ref.id}`)));
			if (!assertionIdsByFile.get(normTestPath).has(ref.id)) throw new Error(`Test reference ${ref.id} must mark a test() or it() case with an assertion in ${ref.file}.`);
			const prev = testIds.get(testMarker);
			if (prev && prev !== normTestPath) throw new Error(`Test marker ${ref.id} is declared in multiple files: ${prev}, ${ref.file}.`);
			testIds.set(testMarker, normTestPath);
		}
	};
	for (const [index, raw] of plan.items.entries()) {
		if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`Coverage item ${index + 1} must be an object.`);
		const item = /** @type {Record<string, unknown>} */ (raw);
		if (typeof item.id !== 'string' || !A_Z0_9_A_Z0_9_U_REGEX.test(item.id)) throw new Error(`Coverage item ${index + 1} has an invalid id.`);
		if (ids.has(item.id)) throw new Error(`Duplicate coverage item id: ${item.id}`);
		ids.add(item.id);
		itemsById.set(item.id, item);
		if (typeof item.source !== 'string' || !item.source.trim()) throw new Error(`Coverage item ${item.id} needs a source path.`);
		const normSrcPath = item.source.replaceAll('\\', '/');
		if (!scopedFiles.includes(normSrcPath)) throw new Error(`Coverage item ${item.id} source is outside declared source scopes: ${item.source}`);
		const srcMarker = `@terra-test-source ${item.id}`;
		if (!read(normSrcPath, `Coverage source ${item.id}`).includes(srcMarker)) throw new Error(`Stale source reference ${item.id}: expected marker "${srcMarker}" in ${item.source}.`);
		if (srcIds.has(srcMarker)) throw new Error(`Duplicate source marker: ${srcMarker}`);
		srcIds.add(srcMarker);
		if (item.kind === 'behavior') {
			if (!Array.isArray(item.tests) || item.tests.length === 0) throw new Error(`Behavior ${item.id} must map to one or more test references.`);
			validTestRefs(item, item.tests);
		} else if (item.kind === 'excluded') {
			if (typeof item.category !== 'string' || !['generated', 'type-only', 'framework', 'callback', 'owner-covered', 'external', 'other'].includes(item.category))
				throw new Error(`Exclusion ${item.id} needs a supported category.`);
			if (typeof item.reason !== 'string' || item.reason.trim().length < 12) throw new Error(`Exclusion ${item.id} needs a specific reason.`);
			if (['callback', 'owner-covered'].includes(item.category) && (!Array.isArray(item.tests) || !item.tests.length)) throw new Error(`Exclusion ${item.id} needs one or more linked owner tests.`);
			if (item.tests !== undefined) {
				if (!Array.isArray(item.tests)) throw new Error(`Exclusion ${item.id} tests must be a list.`);
				validTestRefs(item, item.tests);
			}
		} else throw new Error(`Coverage item ${item.id} kind must be "behavior" or "excluded".`);
	}
	const inventoriedFns = new Map();
	for (const file of scopedFiles) {
		const src = read(file, `Coverage source scope`);
		for (const dec of discoverFnMarkers(file, src)) {
			if (!dec.marker) throw new Error(`Unaccounted function ${dec.name} at ${file}:${dec.line}; add a @terra-test-source marker and coverage item.`);
			if (!ids.has(dec.marker)) throw new Error(`Unaccounted source marker ${dec.marker} at ${file}:${dec.line}; add a coverage item.`);
			if (inventoriedFns.has(dec.marker)) throw new Error(`Source marker ${dec.marker} is attached to multiple functions: ${inventoriedFns.get(dec.marker)} and ${file}:${dec.line}.`);
			inventoriedFns.set(dec.marker, `${file}:${dec.line}`);
			const item = itemsById.get(dec.marker);
			if (item.kind === 'excluded' && (!Array.isArray(item.tests) || !item.tests.length)) throw new Error(`Runtime function ${dec.marker} needs a linked test even when excluded.`);
		}
	}
}

// @terra-test-source testing.coverage.read-plan
/**
 * Reads and validates a repository coverage manifest.
 *
 * @param {string} root Repository root.
 * @param {string} manifestPath Repository-relative manifest path.
 *
 * @return {{version: 1, sources: string[], items: object[]}} Validated coverage inventory.
 */
export function readCoveragePlan(root, manifestPath = 'config/test-coverage.json') {
	const absolute = resolve(root, manifestPath);
	const rel = relative(resolve(root), absolute);
	if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Error(`Coverage manifest must be inside the repository: ${manifestPath}`);
	if (!existsSync(absolute)) throw new Error(`Coverage manifest not found: ${manifestPath}`);
	const plan = JSON.parse(readFileSync(absolute, 'utf8'));
	validCoveragePlan(plan, root);
	return plan;
}
