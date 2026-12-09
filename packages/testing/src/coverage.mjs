import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { isAbsolute, resolve, relative, sep } from 'node:path';
import ts from 'typescript';

const sourceExtensions = new Set(['.ts', '.tsx', '.js', '.jsx', '.mts', '.cts', '.mjs', '.cjs']);

/**
 * Lists repository source files outside generated, dependency, and test trees.
 *
 * @param {string} root Absolute repository root.
 * @return {string[]} Repository-relative source paths using forward slashes.
 */
// @terra-test-source testing.coverage.source-files
function sourceFiles(root) {
	const files = [];
	// @terra-test-source testing.coverage.source-files.visit
	const visit = directory => {
		for (const entry of readdirSync(directory, { withFileTypes: true })) {
			if (['.git', 'dist', 'node_modules', 'tests'].includes(entry.name)) continue;
			const absolute = resolve(directory, entry.name);
			if (entry.isDirectory()) visit(absolute);
			else if (entry.isFile() && sourceExtensions.has(entry.name.slice(entry.name.lastIndexOf('.')))) files.push(relative(root, absolute).replaceAll('\\', '/'));
		}
	};
	visit(root);
	return files;
}

/**
 * Compiles the package's supported source-glob syntax into a regular expression.
 *
 * @param {string} pattern Repository-relative glob.
 * @return {RegExp} Matcher for normalized repository paths.
 */
// @terra-test-source testing.coverage.glob-regex
function globRegex(pattern) {
	let source = '^';
	for (let index = 0; index < pattern.length; index++) {
		const char = pattern[index];
		if (char === '*') {
			if (pattern[index + 1] === '*') {
				index++;
				if (pattern[index + 1] === '/') {
					index++;
					source += '(?:.*/)?';
				} else source += '.*';
			} else source += '[^/]*';
		} else if (char === '?') source += '[^/]';
		else source += char.replace(/[|\\{}()[\]^$+?.]/gu, '\\$&');
	}
	return new RegExp(`${source}$`, 'u');
}

/**
 * Finds runtime function-like declarations and their leading source markers.
 *
 * @param {string} file Repository-relative source path.
 * @param {string} src Source text.
 * @return {{marker: string|undefined, name: string, line: number}[]} Function inventory.
 */
// @terra-test-source testing.coverage.discover-functions
function discoverFunctionMarkers(file, source) {
	const kind = /\.tsx$/u.test(file) ? ts.ScriptKind.TSX : /\.jsx?$/u.test(file) ? ts.ScriptKind.JSX : /\.(?:ts|mts|cts)$/u.test(file) ? ts.ScriptKind.TS : ts.ScriptKind.JS;
	const syntax = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind);
	const declarations = [];
	// @terra-test-source testing.coverage.discover-functions.visit
	const visit = node => {
		const functionLike =
			ts.isFunctionDeclaration(node) ||
			ts.isMethodDeclaration(node) ||
			ts.isConstructorDeclaration(node) ||
			ts.isGetAccessorDeclaration(node) ||
			ts.isSetAccessorDeclaration(node) ||
			ts.isArrowFunction(node) ||
			ts.isFunctionExpression(node);
		const runtimeDefinition = ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ('body' in node && Boolean(node.body));
		if (functionLike && runtimeDefinition) {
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
			const comments = ts.getLeadingCommentRanges(source, markerOwner.getFullStart()) ?? [];
			const leading =
				source.slice(markerOwner.getFullStart(), markerOwner.getStart()) +
				comments
					.map(
						// @terra-test-source testing.coverage.discover-functions.comments

						comment => source.slice(comment.pos, comment.end),
					)
					.join('\n');
			const marker = leading.match(/@terra-test-source\s+([a-z0-9][a-z0-9._/-]*)/u)?.[1];
			const name =
				node.name && ts.isIdentifier(node.name)
					? node.name.text
					: markerOwner !== node && 'name' in markerOwner && markerOwner.name && ts.isIdentifier(markerOwner.name)
						? markerOwner.name.text
						: '<anonymous>';
			declarations.push({
				marker,
				name,
				line: syntax.getLineAndCharacterOfPosition(node.getStart()).line + 1,
			});
		}
		ts.forEachChild(node, visit);
	};
	visit(syntax);
	return declarations;
}

/**
 * Returns test IDs attached to registered test cases that contain an assertion.
 *
 * @param {string} file Repository-relative test path.
 * @param {string} src Test source text.
 * @return {Set<string>} IDs declared on assertion-bearing `test` or `it` calls.
 */
// @terra-test-source testing.coverage.assertion-test-ids
function assertionTestIds(file, source) {
	const kind = /\.tsx$/u.test(file) ? ts.ScriptKind.TSX : /\.jsx?$/u.test(file) ? ts.ScriptKind.JSX : /\.(?:ts|mts|cts)$/u.test(file) ? ts.ScriptKind.TS : ts.ScriptKind.JS;
	const syntax = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind);
	const ids = new Set();
	// @terra-test-source testing.coverage.assertion-test-ids.root-name
	const rootName = expression => {
		if (ts.isIdentifier(expression)) return expression.text;
		if (ts.isPropertyAccessExpression(expression)) return rootName(expression.expression);
		if (ts.isCallExpression(expression)) return rootName(expression.expression);
		return '';
	};
	const nonCaseMembers = new Set(['describe', 'fails', 'fixme', 'only', 'skip', 'skipIf', 'step', 'todo']);
	const invokedCallbackIndexes = new Map();
	// Fixture helpers count only when their body actually invokes the callback argument.
	const findInvokedCallbacks = node => {
		if (ts.isFunctionDeclaration(node) && node.name && node.body) {
			const indexes = new Set();
			const callbackNames = new Map(node.parameters.map((parameter, index) => [parameter.name && ts.isIdentifier(parameter.name) ? parameter.name.text : '', index]));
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
	const isNonCaseCall = expression => {
		let current = expression;
		while (current) {
			if (ts.isPropertyAccessExpression(current)) {
				if (nonCaseMembers.has(current.name.text)) return true;
				current = current.expression;
			} else if (ts.isCallExpression(current)) current = current.expression;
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
				const expression = child.expression;
				if (
					(ts.isIdentifier(expression) && expression.text === 'assert') ||
					(ts.isPropertyAccessExpression(expression) &&
						(rootName(expression.expression) === 'assert' || (rootName(expression.expression) === 'expect' && /^(?:to[A-Z]|equal$|deep$|match$|throw$)/u.test(expression.name.text))))
				) {
					found = true;
					return;
				}
				const callbackIndexes = invokedCallbackIndexes.get(rootName(expression));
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
			const isTestCall = (testName === 'test' || testName === 'it') && !isNonCaseCall(callee);
			const callbacks = node.arguments.filter(
				// @terra-test-source testing.coverage.assertion-test-ids.callbacks
				argument => ts.isArrowFunction(argument) || ts.isFunctionExpression(argument),
			);
			if (
				isTestCall &&
				callbacks.some(
					// @terra-test-source testing.coverage.assertion-test-ids.callback-check
					callback => hasAssertion(callback, callback),
				)
			) {
				const comments = ts.getLeadingCommentRanges(source, node.getFullStart()) ?? [];
				for (const comment of comments) {
					const text = source.slice(comment.pos, comment.end);
					for (const match of text.matchAll(/@terra-test-id\s+([a-z0-9][a-z0-9._/-]*)/gu)) ids.add(match[1]);
				}
			}
		}
		ts.forEachChild(node, visit);
	};
	visit(syntax);
	return ids;
}

/**
 * Validates complete function accounting in source scopes and links behavioral cases.
 *
 * @param {unknown} val Parsed coverage manifest.
 * @param {string} root Repository root.
 * @return {asserts value is {version: 1, sources: string[], items: Array<object>}} Nothing when the manifest is valid.
 */
// @terra-test-source testing.coverage.validate-plan
export function validateCoveragePlan(value, root) {
	if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Coverage plan must be a JSON object.');
	const plan = /** @type {Record<string, unknown>} */ (value);
	if (plan.version !== 1 || !Array.isArray(plan.items) || !Array.isArray(plan.sources) || !plan.sources.length)
		throw new Error('Coverage plan must have version 1, a sources array, and an items array.');
	const rootPath = resolve(root);
	const patterns = plan.sources.map(
		// @terra-test-source testing.coverage.validate-plan.patterns
		pattern => {
			if (typeof pattern !== 'string' || !pattern.trim() || isAbsolute(pattern) || pattern.split('/').includes('..'))
				throw new Error(`Coverage source scope must be a repository-relative glob: ${pattern}`);
			if (/(^|\/)tests\//u.test(pattern)) throw new Error(`Coverage source scope cannot include tests/: ${pattern}`);
			return globRegex(pattern.replaceAll('\\', '/'));
		},
	);
	const scopedFiles = sourceFiles(rootPath).filter(
		// @terra-test-source testing.coverage.validate-plan.match-scope
		file =>
			patterns.some(
				// @terra-test-source testing.coverage.validate-plan.scope-pattern
				pattern => pattern.test(file),
			),
	);
	if (!scopedFiles.length) throw new Error('Coverage source scopes did not match any source files.');
	const ids = new Set();
	const sourceIds = new Set();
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
	const validateTestRefs = (item, refs) => {
		for (const [testIndex, testRaw] of refs.entries()) {
			if (!testRaw || typeof testRaw !== 'object' || Array.isArray(testRaw)) throw new Error(`Test reference ${item.id}[${testIndex}] must be an object.`);
			const ref = /** @type {Record<string, unknown>} */ (testRaw);
			if (typeof ref.id !== 'string' || !/^[a-z0-9][a-z0-9._/-]*$/u.test(ref.id) || typeof ref.file !== 'string' || !ref.file.trim())
				throw new Error(`Test reference ${item.id}[${testIndex}] needs a stable id and file.`);
			const testMarker = `@terra-test-id ${ref.id}`;
			const normalizedTestPath = ref.file.replaceAll('\\', '/');
			const testPathParts = normalizedTestPath.split('/');
			const testsDirectoryIndex = testPathParts.indexOf('tests');
			if (testsDirectoryIndex < 0 || testsDirectoryIndex === testPathParts.length - 1 || testPathParts.includes('..'))
				throw new Error(`Behavior test ${ref.id} must reference a file under tests/: ${ref.file}.`);
			const absoluteTestPath = resolve(rootPath, normalizedTestPath);
			if (!existsSync(absoluteTestPath)) throw new Error(`Behavior test ${ref.id} file does not exist inside the repository: ${ref.file}`);
			const realRootPath = realpathSync(rootPath);
			const declaredTestsPath = resolve(rootPath, ...testPathParts.slice(0, testsDirectoryIndex + 1));
			const realTestsPath = realpathSync(declaredTestsPath);
			const realTestPath = realpathSync(absoluteTestPath);
			if (!inside(realTestsPath, realRootPath) || !inside(realTestPath, realTestsPath)) throw new Error(`Behavior test ${ref.id} must resolve to a file under tests/: ${ref.file}.`);
			if (!read(normalizedTestPath, `Behavior test ${ref.id}`).includes(testMarker)) throw new Error(`Stale test reference ${ref.id}: expected marker "${testMarker}" in ${ref.file}.`);
			if (!assertionIdsByFile.has(normalizedTestPath)) assertionIdsByFile.set(normalizedTestPath, assertionTestIds(normalizedTestPath, read(normalizedTestPath, `Behavior test ${ref.id}`)));
			if (!assertionIdsByFile.get(normalizedTestPath).has(ref.id)) throw new Error(`Test reference ${ref.id} must mark a test() or it() case with an assertion in ${ref.file}.`);
			const previous = testIds.get(testMarker);
			if (previous && previous !== normalizedTestPath) throw new Error(`Test marker ${ref.id} is declared in multiple files: ${previous}, ${ref.file}.`);
			testIds.set(testMarker, normalizedTestPath);
		}
	};
	for (const [index, raw] of plan.items.entries()) {
		if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`Coverage item ${index + 1} must be an object.`);
		const item = /** @type {Record<string, unknown>} */ (raw);
		if (typeof item.id !== 'string' || !/^[a-z0-9][a-z0-9._/-]*$/u.test(item.id)) throw new Error(`Coverage item ${index + 1} has an invalid id.`);
		if (ids.has(item.id)) throw new Error(`Duplicate coverage item id: ${item.id}`);
		ids.add(item.id);
		itemsById.set(item.id, item);
		if (typeof item.source !== 'string' || !item.source.trim()) throw new Error(`Coverage item ${item.id} needs a source path.`);
		const normalizedSourcePath = item.source.replaceAll('\\', '/');
		if (!scopedFiles.includes(normalizedSourcePath)) throw new Error(`Coverage item ${item.id} source is outside declared source scopes: ${item.source}`);
		const source = read(normalizedSourcePath, `Coverage source ${item.id}`);
		const sourceMarker = `@terra-test-source ${item.id}`;
		if (!source.includes(sourceMarker)) throw new Error(`Stale source reference ${item.id}: expected marker "${sourceMarker}" in ${item.source}.`);
		if (sourceIds.has(sourceMarker)) throw new Error(`Duplicate source marker: ${sourceMarker}`);
		sourceIds.add(sourceMarker);
		if (item.kind === 'behavior') {
			if (!Array.isArray(item.tests) || item.tests.length === 0) throw new Error(`Behavior ${item.id} must map to one or more test references.`);
			validateTestRefs(item, item.tests);
		} else if (item.kind === 'excluded') {
			if (typeof item.category !== 'string' || !['generated', 'type-only', 'framework', 'callback', 'owner-covered', 'external', 'other'].includes(item.category))
				throw new Error(`Exclusion ${item.id} needs a supported category.`);
			if (typeof item.reason !== 'string' || item.reason.trim().length < 12) throw new Error(`Exclusion ${item.id} needs a specific reason.`);
			if (['callback', 'owner-covered'].includes(item.category) && (!Array.isArray(item.tests) || !item.tests.length)) throw new Error(`Exclusion ${item.id} needs one or more linked owner tests.`);
			if (item.tests !== undefined) {
				if (!Array.isArray(item.tests)) throw new Error(`Exclusion ${item.id} tests must be a list.`);
				validateTestRefs(item, item.tests);
			}
		} else throw new Error(`Coverage item ${item.id} kind must be "behavior" or "excluded".`);
	}
	const inventoriedFunctions = new Map();
	for (const file of scopedFiles) {
		const source = read(file, `Coverage source scope`);
		for (const declaration of discoverFunctionMarkers(file, source)) {
			if (!declaration.marker) throw new Error(`Unaccounted function ${declaration.name} at ${file}:${declaration.line}; add a @terra-test-source marker and coverage item.`);
			if (!ids.has(declaration.marker)) throw new Error(`Unaccounted source marker ${declaration.marker} at ${file}:${declaration.line}; add a coverage item.`);
			if (inventoriedFunctions.has(declaration.marker))
				throw new Error(`Source marker ${declaration.marker} is attached to multiple functions: ${inventoriedFunctions.get(declaration.marker)} and ${file}:${declaration.line}.`);
			inventoriedFunctions.set(declaration.marker, `${file}:${declaration.line}`);
			const item = itemsById.get(declaration.marker);
			if (item.kind === 'excluded' && (!Array.isArray(item.tests) || !item.tests.length)) throw new Error(`Runtime function ${declaration.marker} needs a linked test even when excluded.`);
		}
	}
}

/**
 * Reads and validates a repository coverage manifest.
 *
 * @param {string} root Repository root.
 * @param {string} manifestPath Repository-relative manifest path.
 * @return {{version: 1, sources: string[], items: object[]}} Validated coverage inventory.
 */
// @terra-test-source testing.coverage.read-plan
export function readCoveragePlan(root, manifestPath = 'config/test-coverage.json') {
	const absolute = resolve(root, manifestPath);
	const rel = relative(resolve(root), absolute);
	if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Error(`Coverage manifest must be inside the repository: ${manifestPath}`);
	if (!existsSync(absolute)) throw new Error(`Coverage manifest not found: ${manifestPath}`);
	const plan = JSON.parse(readFileSync(absolute, 'utf8'));
	validateCoveragePlan(plan, root);
	return plan;
}
