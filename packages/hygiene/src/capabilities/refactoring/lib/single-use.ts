/**
 * packages/hygiene/src/capabilities/refactoring/lib/single-use.ts
 * AST inventory and safe autofix for single-consumer declarations (types, and helpers).
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import ts from 'typescript';
import { createRequire } from 'node:module';
import { basename, dirname, join, normalize, relative, resolve, sep } from 'node:path';
import { hasGenSrcHeader, hygieneProgress, srcFiles } from '@terra-symposium/hygiene/core';
import { readFileSync, statSync, writeFileSync } from 'node:fs';

// TYPES
import type { HygieneCfg } from '@terra-symposium/hygiene/core';
const WHITESPACE_REGEX = /\s+/u;

/*//////////////////////////////////////////////////
TYPES
//////////////////////////////////////////////////*/

/**
 * A single-consumer source issue and the safety recommendation for handling it.
 */
export type SingleUseFinding = {
	file: string;
	line: number;
	name: string;
	decision: 'INLINE' | 'REVIEW';
	autofixable: boolean;
	reason: string;
	agentAction: string;
};

/**
 * A declaration eligible for consumer counting and possible inlining.
 */
type Candidate = {
	file: string;
	source: ts.SourceFile;
	statement: ts.Statement;
	name: ts.Identifier;
	symbol: ts.Symbol;
	kind: 'type' | 'interface' | 'variable' | 'function';
};

/**
 * One resolved use of a candidate declaration.
 */
type Ref = { file: string; source: ts.SourceFile; node: ts.Identifier };

/**
 * A single-use exception, valid only when it names a declaration and explains its boundary.
 */
type SingleUseIgnoreDirective = {
	source: ts.SourceFile;
	start: number;
	line: number;
	reason?: string;
	candidateKey?: string;
};

const ASTRO_JSX_TSX_U_REGEX = /\.(?:astro|jsx|tsx)$/u;

const S_U_REGEX = /^\s*$/u;

const S_S_W_CM_JT_SX_B_REGEX = /^\/\*\*\s*(?:\*\s*)?[\w./-]+\.[cm]?[jt]sx?\b/;
const PLAYWRIGHT_QUERY_METHODS = new Set([
	'first',
	'frameLocator',
	'getByAltText',
	'getByDisplayValue',
	'getByLabel',
	'getByPlaceholder',
	'getByRole',
	'getByTestId',
	'getByText',
	'getByTitle',
	'last',
	'locator',
	'nth',
	'filter',
]);
const REPEATED_CALLBACK_METHODS = new Set(['every', 'filter', 'find', 'findIndex', 'findLast', 'findLastIndex', 'flatMap', 'forEach', 'map', 'reduce', 'reduceRight', 'some', 'sort']);

/*//////////////////////////////////////////////////
REGEX
//////////////////////////////////////////////////*/

const ABSOLUTE_URI_SCHEME_REGEX = /^[a-z][a-z\d+.-]*:/iu;
const PLAYWRIGHT_CORE_DEC_REGEX = /(?:^|\/)node_modules\/playwright-core\/types\/types\.d\.ts$/u;
const S_REGEX = /^\s*$/;
const C_M_JS_JSX_TS_TSX_REGEX = /\.(?:c|m)?(?:js|jsx|ts|tsx)$/;

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

/**
 * Reports progress at the start, end, and roughly twenty evenly spaced points of an analysis pass.
 *
 * @param label Name of the analysis phase shown to the user.
 * @param idx Number of completed items in the current phase.
 * @param total Total items scheduled for the current phase.
 */
const reportProgress = (label: string, idx: number, total: number): void => {
	if (idx === 0 || idx === total || idx % Math.max(1, Math.ceil(total / 20)) === 0) hygieneProgress(label, idx, total);
};
/**
 * Detects authored TSDoc that the single-use fixer must preserve for agent review.
 *
 * @param candidate Declaration whose leading comments are inspected.
 *
 * @return Whether the candidate has authored TSDoc rather than a generated path comment.
 */
const hasMeaningfulLeadingTSDoc = (candidate: Candidate): boolean =>
	(ts.getLeadingCommentRanges(candidate.source.text, candidate.statement.getFullStart()) ?? []).some(r => {
		const comment = candidate.source.text.slice(r.pos, r.end);
		return comment.startsWith('/**') && !S_S_W_CM_JT_SX_B_REGEX.test(comment);
	});
const SINGLE_USE_IGNORE_PREFIX_REGEX = /^\/\/\s*hygiene-ignore\s+single-use\b/;
const SINGLE_USE_IGNORE_DOC_GAP_REGEX = /^[ \t]*\r?\n[ \t]*\/\*\*[\s\S]*?\*\/[ \t]*\r?\n[ \t]*$/;
const singleUseDirectiveFindingStarts = new WeakMap<SingleUseFinding, number>();
const rejectedInlineCandidates = new Map<string, string>();
const astroConsumerCache = new WeakMap<HygieneCfg, { signature: string; consumers: Set<string> }>();
const repeatedCallbackOwnerCache = new WeakMap<ts.SourceFile, Set<ts.Symbol>>();
const dynamicScopeCache = new WeakMap<ts.SourceFile, boolean>();
/**
 * Resolves alias symbols before candidate/reference identity comparisons.
 *
 * @param c Type checker that can follow symbol aliases.
 * @param s Symbol to canonicalize, when one was found.
 *
 * @return Target symbol for aliases, the original symbol, or `undefined`.
 */
const canonical = (c: ts.TypeChecker, s: ts.Symbol | undefined): ts.Symbol | undefined => (s && s.flags & ts.SymbolFlags.Alias ? c.getAliasedSymbol(s) : s);
/**
 * Checks whether a syntax node is part of an import declaration.
 *
 * @param n Node whose containing source is inspected.
 *
 * @return Whether the node appears within an import statement.
 */
const isImportNode = (n: ts.Node): boolean => {
	const src = n.getSourceFile();
	if (src.statements.some(s => ts.isImportDeclaration(s) && n.getStart(src) >= s.getStart(src) && n.getEnd() <= s.getEnd())) return true;
	for (let parent: ts.Node | undefined = n.parent; parent && !ts.isSourceFile(parent); parent = parent.parent) if (ts.isImportDeclaration(parent)) return true;
	return false;
};

/**
 * Resolves reasoned single-use exceptions beside one declaration.
 *
 * @param cfg hygiene configuration defining the in-scope source roots.
 * @param srcs TypeScript source files from the current analysis program.
 * @param candidates Eligible declarations which may receive a directive.
 *
 * @return Every marker and the declaration it protects, when present.
 */
function singleUseIgnoreDirectives(
	cfg: HygieneCfg,
	srcs: readonly ts.SourceFile[],
	candidates: readonly Candidate[],
): {
	directives: SingleUseIgnoreDirective[];
	byCandidate: Map<string, SingleUseIgnoreDirective>;
} {
	const directives: SingleUseIgnoreDirective[] = [];
	const byCandidate = new Map<string, SingleUseIgnoreDirective>();
	for (const src of srcs) {
		if (src.isDeclarationFile || !inSingleUseScope(cfg, src.fileName)) continue;
		const comments = new Map<number, ts.CommentRange>();
		const nodes: ts.Node[] = [src];
		while (nodes.length) {
			const node = nodes.pop()!;
			for (const range of [...(ts.getLeadingCommentRanges(src.text, node.getFullStart()) ?? []), ...(ts.getTrailingCommentRanges(src.text, node.getEnd()) ?? [])])
				if (range.kind === ts.SyntaxKind.SingleLineCommentTrivia) comments.set(range.pos, range);
			node.forEachChild(child => {
				nodes.push(child);
			});
		}
		for (const range of [...comments.values()].sort((l, r) => l.pos - r.pos)) {
			if (!SINGLE_USE_IGNORE_PREFIX_REGEX.test(src.text.slice(range.pos, range.end))) continue;
			const start = range.pos;
			const line = src.getLineAndCharacterOfPosition(start).line + 1;
			const attached = candidates.find(c => {
				if (c.source !== src) return false;
				return (
					(range.end <= c.statement.getStart(src) &&
						((src.getLineAndCharacterOfPosition(c.statement.getStart(src)).line + 1 === line + 1 && S_REGEX.test(src.text.slice(range.end, c.statement.getStart(src)))) ||
							SINGLE_USE_IGNORE_DOC_GAP_REGEX.test(src.text.slice(range.end, c.statement.getStart(src))))) ||
					(src.getLineAndCharacterOfPosition(c.statement.getEnd()).line + 1 === line && c.statement.getEnd() <= start && S_REGEX.test(src.text.slice(c.statement.getEnd(), start)))
				);
			});
			const candidateKey = attached ? `${attached.file}:${attached.name.getStart(attached.source)}` : undefined;
			const directive = {
				source: src,
				start,
				line,
				reason: /^\/\/\s*hygiene-ignore\s+single-use\s+--\s*(\S.*)$/.exec(src.text.slice(range.pos, range.end))?.[1]?.trim(),
				candidateKey,
			};
			directives.push(directive);
			if (candidateKey && !byCandidate.has(candidateKey)) byCandidate.set(candidateKey, directive);
		}
	}
	return { directives, byCandidate };
}

/**
 * Reports an invalid, detached, duplicate, or stale single-use exception.
 *
 * @param cfg hygiene configuration defining repository-relative paths.
 * @param directive Inline single-use marker to report.
 *
 * @return A blocking finding that requires the marker to be corrected or removed.
 */
function singleUseDirectiveFinding(cfg: HygieneCfg, directive: SingleUseIgnoreDirective): SingleUseFinding {
	const finding: SingleUseFinding = {
		file: relative(cfg.root, directive.source.fileName),
		line: directive.line,
		name: 'single-use-ignore',
		decision: 'REVIEW',
		autofixable: Boolean(directive.reason && directive.candidateKey),
		reason: !directive.reason
			? 'single-use ignore markers require a concrete reason after --'
			: !directive.candidateKey
				? 'single-use ignore marker must be immediately before or after one declaration'
				: 'single-use ignore marker is stale or duplicated; its declaration has no matching single-use finding',
		agentAction: 'Attach the marker to one declaration with a concrete reason, or remove it when the declaration no longer has one in-scope consumer.',
	};
	singleUseDirectiveFindingStarts.set(finding, directive.start);
	return finding;
}

/**
 * Creates the TypeScript program used to identify declarations and their consumers.
 *
 * @param cfg hygiene configuration defining the source files to include.
 *
 * @return TypeScript program configured for repository JavaScript and TypeScript sources.
 */
function programFor(cfg: HygieneCfg): ts.Program {
	return ts.createProgram({
		rootNames: srcFiles(cfg).filter(f => C_M_JS_JSX_TS_TSX_REGEX.test(f)),
		options: {
			allowJs: true,
			baseUrl: cfg.root,
			checkJs: false,
			jsx: ts.JsxEmit.Preserve,
			module: ts.ModuleKind.ESNext,
			moduleResolution: ts.ModuleResolutionKind.Bundler,
			paths: Object.fromEntries(Object.entries(cfg.aliases ?? {}).map(([p, t]) => [p.endsWith('*') ? p : `${p}*`, [t.endsWith('*') ? t : `${t}*`]])),
			skipLibCheck: true,
			target: ts.ScriptTarget.ESNext,
		},
	});
}

/**
 * Creates the shared TypeScript program used to validate a complete dead-code edit batch.
 *
 * @param cfg hygiene configuration defining the source roots and compiler settings.
 *
 * @return TypeScript program used to inspect and validate the configured source files.
 */
export function deadCodeTypeProgram(cfg: HygieneCfg): ts.Program {
	return programFor(cfg);
}

/**
 * Checks the single-use-specific scope without changing other hygiene checks.
 *
 * @param cfg hygiene configuration containing source roots.
 * @param file Absolute source path being considered.
 *
 * @return `true` when the file is in scope for the single-use rule.
 */
function inSingleUseScope(cfg: HygieneCfg, file: string): boolean {
	if (file.split(sep).some(p => p === 'node_modules' || p === '.pnpm')) return false;
	return [...cfg.sourceRoots, ...(cfg.includeRoots ?? [])].some(r => file === r || file.startsWith(`${r}${sep}`));
}

// hygiene-ignore single-use -- Resolve complete authored/declaration symbol provenance in its own map before reference collection; keep map-read failures and ambiguous null mappings confined to this pass.
/**
 * Maps external declaration symbols to their exact authored runtime exports.
 * TypeScript resolves imports of JavaScript to adjacent declaration files and
 * emitted modules to declarations in the build directory. Their symbols are
 * distinct from the authored implementation even when the consumers are real.
 * An adjacent JavaScript module or an existing single-source declaration map
 * must identify the authored module. Names alone never establish a match.
 *
 * @param program TypeScript program containing the authored and resolved modules.
 * @param checker TypeScript checker used to resolve exports and aliases.
 * @param symbols Symbols from eligible authored source declarations.
 *
 * @return Resolved declaration symbols keyed to unambiguous authored exports.
 */
function decExportAliases(program: ts.Program, checker: ts.TypeChecker, symbols: Set<ts.Symbol>): Map<ts.Symbol, ts.Symbol | null> {
	const aliases = new Map<ts.Symbol, ts.Symbol | null>();
	for (const dec of program.getSourceFiles()) {
		if (!dec.isDeclarationFile || dec.fileName.split(sep).some(p => p === 'node_modules' || p === '.pnpm')) continue;
		const sibling = dec.fileName.replace(/\.d\.(mts|cts|ts)$/u, (_, ext: string) => (ext === 'mts' ? '.mjs' : ext === 'cts' ? '.cjs' : '.js'));
		if (sibling === dec.fileName) continue;
		let src = program.getSourceFile(sibling);
		try {
			if (!statSync(sibling, { throwIfNoEntry: false })?.isFile()) continue;
			const map = JSON.parse(readFileSync(`${dec.fileName}.map`, 'utf8')) as { version?: number; file?: string; sourceRoot?: string; sources?: string[]; mappings?: string };
			if (
				map.version === 3 &&
				map.file === basename(dec.fileName) &&
				typeof map.mappings === 'string' &&
				Boolean(map.mappings) &&
				Array.isArray(map.sources) &&
				map.sources.length === 1 &&
				typeof map.sources[0] === 'string' &&
				(typeof map.sourceRoot === 'undefined' || typeof map.sourceRoot === 'string') &&
				!(ABSOLUTE_URI_SCHEME_REGEX.test(map.sourceRoot ?? '') || ABSOLUTE_URI_SCHEME_REGEX.test(map.sources[0]))
			)
				src = program.getSourceFile(resolve(dirname(dec.fileName), map.sourceRoot ?? '', map.sources[0])) ?? src;
		} catch {
			// Hand-authored declarations need no source map; keep only the exact adjacent runtime module.
		}
		if (!src || src.isDeclarationFile || src === dec) continue;
		const runtimeModule = checker.getSymbolAtLocation(src);
		const decModule = checker.getSymbolAtLocation(dec);
		if (!runtimeModule || !decModule) continue;
		const runtimeExports = new Map(checker.getExportsOfModule(runtimeModule).map(e => [e.name, canonical(checker, e)]));
		for (const contract of checker.getExportsOfModule(decModule)) {
			const implementation = runtimeExports.get(contract.name);
			const contractSymbol = canonical(checker, contract);
			if (!implementation || !symbols.has(implementation) || !contractSymbol || symbols.has(contractSymbol)) continue;
			if (aliases.has(contractSymbol) && aliases.get(contractSymbol) !== implementation) aliases.set(contractSymbol, null);
			else aliases.set(contractSymbol, implementation);
		}
	}
	return aliases;
}

/**
 * Collects eligible declarations and all non-import references to their symbols.
 *
 * @param cfg hygiene configuration defining which source roots are in scope.
 * @param program TypeScript program containing the source files to inspect.
 * @param checker TypeScript type checker used to canonicalize aliases and references.
 *
 * @return Candidate declarations and references grouped by canonical symbol.
 */
function collect(cfg: HygieneCfg, program: ts.Program, checker: ts.TypeChecker): { candidates: Candidate[]; references: Map<ts.Symbol, Ref[]> } {
	const candidates: Candidate[] = [];
	const decByLocation = new Map<string, Candidate>();
	const refs = new Map<ts.Symbol, Ref[]>();
	const scopedSrcs = program.getSourceFiles().filter(s => {
		if (s.isDeclarationFile || !C_M_JS_JSX_TS_TSX_REGEX.test(s.fileName) || !inSingleUseScope(cfg, s.fileName)) return false;
		return !(cfg.singleUse?.skippedDirectories ?? []).some(k => {
			const norm = normalize(k.replaceAll('\\', '/'));
			if (!norm || norm === '.') return false;
			if (!norm.includes(sep)) return basename(s.fileName) === norm || s.fileName.split(sep).includes(norm);
			const skippedPath = resolve(cfg.root, norm);
			return s.fileName === skippedPath || s.fileName.startsWith(`${skippedPath}${sep}`);
		});
	});
	reportProgress('Single-use declaration scan:', 0, scopedSrcs.length);
	for (const [sourceIndex, source] of scopedSrcs.entries()) {
		reportProgress('Single-use declaration scan:', sourceIndex + 1, scopedSrcs.length);

		const visitCandidates = (node: ts.Node): void => {
			const statement = node as ts.Statement;
			if (
				(ts.canHaveModifiers(statement) && ts.getModifiers(statement)?.some(m => m.kind === ts.SyntaxKind.DeclareKeyword)) ||
				!(
					ts.isTypeAliasDeclaration(statement) ||
					ts.isInterfaceDeclaration(statement) ||
					(ts.isFunctionDeclaration(statement) && Boolean(statement.body)) ||
					(ts.isVariableStatement(statement) && statement.declarationList.declarations.length === 1 && ts.isIdentifier(statement.declarationList.declarations[0]?.name))
				)
			) {
				ts.forEachChild(node, visitCandidates);
				return;
			}
			const name =
				ts.isTypeAliasDeclaration(statement) || ts.isInterfaceDeclaration(statement) || ts.isFunctionDeclaration(statement)
					? statement.name
					: ts.isVariableStatement(statement)
						? statement.declarationList.declarations[0]?.name
						: undefined;
			if (!name || !ts.isIdentifier(name)) {
				ts.forEachChild(node, visitCandidates);
				return;
			}
			const symbol = canonical(checker, checker.getSymbolAtLocation(name));
			if (!symbol) {
				ts.forEachChild(node, visitCandidates);
				return;
			}
			const candidate = {
				file: source.fileName,
				source,
				statement,
				name,
				symbol,
				kind: ts.isTypeAliasDeclaration(statement) ? 'type' : ts.isInterfaceDeclaration(statement) ? 'interface' : ts.isFunctionDeclaration(statement) ? 'function' : 'variable',
			} satisfies Candidate;
			candidates.push(candidate);
			decByLocation.set(`${source.fileName}:${name.getStart(source)}`, candidate);
			ts.forEachChild(node, visitCandidates);
		};
		visitCandidates(source);
	}
	const candidateSymbols = new Set(candidates.map(c => c.symbol));
	const decAliases = decExportAliases(program, checker, candidateSymbols);
	const refSrcs = program.getSourceFiles().filter(s => !s.isDeclarationFile && inSingleUseScope(cfg, s.fileName) && C_M_JS_JSX_TS_TSX_REGEX.test(s.fileName));
	const requiredExports = new Map<ts.Symbol, ts.Symbol>();
	for (const src of refSrcs) {
		const visitRequires = (node: ts.Node): void => {
			if (
				ts.isVariableDeclaration(node) &&
				ts.isObjectBindingPattern(node.name) &&
				node.initializer &&
				ts.isCallExpression(node.initializer) &&
				ts.isIdentifier(node.initializer.expression) &&
				node.initializer.expression.text === 'require' &&
				node.initializer.arguments.length === 1 &&
				ts.isStringLiteral(node.initializer.arguments[0]!)
			) {
				const moduleSrc = program.getSourceFile(ts.resolveModuleName(node.initializer.arguments[0]!.text, src.fileName, program.getCompilerOptions(), ts.sys).resolvedModule?.resolvedFileName ?? '');
				const moduleSymbol = moduleSrc && checker.getSymbolAtLocation(moduleSrc);
				if (moduleSymbol) {
					for (const el of node.name.elements) {
						if (!ts.isIdentifier(el.name) || el.dotDotDotToken) continue;
						const localSymbol = canonical(checker, checker.getSymbolAtLocation(el.name));
						const exportSymbol = canonical(
							checker,
							checker
								.getExportsOfModule(moduleSymbol)
								.find(i => i.name === (el.propertyName && ts.isIdentifier(el.propertyName) ? el.propertyName.text : ts.isIdentifier(el.name) ? el.name.text : '')),
						);
						if (localSymbol && exportSymbol) {
							const implementation = candidateSymbols.has(exportSymbol) ? exportSymbol : decAliases.get(exportSymbol);
							if (implementation) requiredExports.set(localSymbol, implementation);
						}
					}
				}
			}
			ts.forEachChild(node, visitRequires);
		};
		visitRequires(src);
	}
	reportProgress('Single-use reference scan:', 0, refSrcs.length);
	for (const [sourceIndex, src] of refSrcs.entries()) {
		reportProgress('Single-use reference scan:', sourceIndex + 1, refSrcs.length);

		const visit = (node: ts.Node): void => {
			if (ts.isIdentifier(node)) {
				if (ts.isBindingElement(node.parent)) {
					ts.forEachChild(node, visit);
					return;
				}
				let importUse = false;
				for (let parent: ts.Node | undefined = node.parent; parent && !ts.isSourceFile(parent); parent = parent.parent) {
					if (ts.isImportDeclaration(parent)) {
						importUse = true;
						break;
					}
				}
				const symbol = canonical(
					checker,
					(ts.isShorthandPropertyAssignment(node.parent) ? checker.getShorthandAssignmentValueSymbol(node.parent) : undefined) ??
						checker.getSymbolAtLocation(node) ??
						(ts.isTypeQueryNode(node.parent) ? checker.getSymbolAtLocation(node.parent) : undefined),
				);
				const candidateSymbol = symbol && (candidateSymbols.has(symbol) ? symbol : (decAliases.get(symbol) ?? requiredExports.get(symbol)));
				if (!importUse && candidateSymbol) {
					if (!decByLocation.has(`${src.fileName}:${node.getStart(src)}`)) refs.set(candidateSymbol, [...(refs.get(candidateSymbol) ?? []), { file: src.fileName, source: src, node }]);
				}
			}
			ts.forEachChild(node, visit);
		};
		visit(src);
	}
	return { candidates, references: refs };
}

/**
 * Finds type-position references to a candidate declaration across the configured source scope.
 *
 * @param candidate Declaration whose references are being filtered.
 * @param refs Resolved references grouped by declaration symbol.
 *
 * @return Type references excluding the declaration and import syntax itself.
 */
function typeRefs(candidate: Candidate, refs: Map<ts.Symbol, Ref[]>): Ref[] {
	return (refs.get(candidate.symbol) ?? []).filter(r => {
		const tgt = refTgt(r.node);
		return !isExportSpecifierRef(r) && (ts.isTypeReferenceNode(tgt) || ts.isExpressionWithTypeArguments(tgt));
	});
}

/**
 * Collects Astro frontmatter and markup consumers once for an analysis run.
 *
 * @param cfg hygiene configuration defining the files to inspect.
 * @param program TypeScript program used to map declarations and imports.
 *
 * @return Source-and-name keys for declarations referenced from Astro files.
 */
function astroConsumersFor(cfg: HygieneCfg, program: ts.Program): Set<string> {
	const checker = program.getTypeChecker();
	const astroFiles = srcFiles({
		...cfg,
		extensions: [...new Set([...cfg.extensions, '.astro'])],
	}).filter(p => p.endsWith('.astro'));
	const signature = astroFiles
		.map(f => {
			const stats = statSync(f);
			return `${f}:${stats.mtimeMs}:${stats.size}`;
		})
		.join('\n');
	let cached = astroConsumerCache.get(cfg);
	if (!cached || cached.signature !== signature) {
		const consumers = new Set<string>();
		for (const f of astroFiles) {
			const raw = readFileSync(f, 'utf8');
			const match = /^---\s*\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(raw);
			if (!match) continue;
			const src = ts.createSourceFile(f, match[1]!, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
			for (const statement of src.statements) {
				if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
				const clause = statement.importClause;
				if (!clause) continue;
				const resolved = ts.resolveModuleName(statement.moduleSpecifier.text, f, program.getCompilerOptions(), ts.sys).resolvedModule?.resolvedFileName;
				if (!resolved) continue;
				const isUsed = (local: ts.Identifier): boolean => {
					if (raw.slice(match[0].length).includes(local.text)) return true;
					let used = false;
					const inspect = (node: ts.Node): void => {
						if (node === statement || used) return;
						if (ts.isIdentifier(node) && node.text === local.text && !isImportNode(node)) used = true;
						ts.forEachChild(node, inspect);
					};
					for (const bodyStatement of src.statements) inspect(bodyStatement);
					return used;
				};
				if (clause.name && isUsed(clause.name)) consumers.add(`${resolved}\u0000default`);
				const bindings = clause.namedBindings;
				if (!bindings) continue;
				if (ts.isNamedImports(bindings)) {
					for (const imported of bindings.elements) if (isUsed(imported.name)) consumers.add(`${resolved}\u0000${(imported.propertyName ?? imported.name).text}`);
				} else if (isUsed(bindings.name)) {
					const moduleSrc = program.getSourceFile(resolved);
					const moduleSymbol = moduleSrc && checker.getSymbolAtLocation(moduleSrc);
					for (const exported of moduleSymbol ? checker.getExportsOfModule(moduleSymbol) : []) consumers.add(`${resolved}\u0000${exported.name}`);
				}
			}
		}
		cached = { signature, consumers };
		astroConsumerCache.set(cfg, cached);
	}
	return cached.consumers;
}

/**
 * Keeps exported bindings that are imported from Astro frontmatter outside the TypeScript program.
 *
 * @param candidate Candidate declaration whose Astro use should be checked.
 * @param consumers Source-and-name keys collected from Astro frontmatter and markup.
 * @param checker Type checker used to resolve a default export to its declaration.
 *
 * @return Whether an Astro file references this declaration.
 */
function hasAstroConsumer(candidate: Candidate, consumers: Set<string>, checker: ts.TypeChecker): boolean {
	if (consumers.has(`${candidate.file}\u0000${candidate.name.text}`)) return true;
	if (!consumers.has(`${candidate.file}\u0000default`)) return false;
	const moduleSymbol = checker.getSymbolAtLocation(candidate.source);
	return Boolean(moduleSymbol && checker.getExportsOfModule(moduleSymbol).some(e => e.name === 'default' && canonical(checker, e) === candidate.symbol));
}

/**
 * Checks whether a named function declaration is specifically the default export consumed from Astro.
 *
 * @param candidate Function declaration whose default export is inspected.
 * @param consumers Source-and-export keys collected from Astro frontmatter.
 * @param checker Type checker used to resolve the module's default export.
 *
 * @return Whether Astro consumes this declaration through a default import, regardless of its local alias.
 */
function hasAstroDefaultConsumer(candidate: Candidate, consumers: Set<string>, checker: ts.TypeChecker): boolean {
	if (!consumers.has(`${candidate.file}\u0000default`)) return false;
	const moduleSymbol = checker.getSymbolAtLocation(candidate.source);
	return Boolean(moduleSymbol && checker.getExportsOfModule(moduleSymbol).some(e => e.name === 'default' && canonical(checker, e) === candidate.symbol));
}

/**
 * Keeps explicitly configured module contracts out of single-consumer cleanup.
 *
 * @param cfg hygiene configuration containing explicit framework export contracts.
 * @param candidate Candidate declaration to match against the configured contract.
 * @param checker TypeScript checker used to confirm the binding is exported.
 *
 * @return Whether this named export is protected by configuration.
 */
function isCfgdPublicContract(cfg: HygieneCfg, candidate: Candidate, checker: ts.TypeChecker): boolean {
	if (!cfg.frameworkEntryExports?.[relative(cfg.root, candidate.file).split(sep).join('/')]?.includes(candidate.name.text)) return false;
	const moduleSymbol = checker.getSymbolAtLocation(candidate.source);
	const exported = moduleSymbol && checker.getExportsOfModule(moduleSymbol).find(s => s.name === candidate.name.text);
	return Boolean(exported && canonical(checker, exported) === candidate.symbol);
}

/**
 * Keeps module-exported declarations intact because consumers may exist outside the scanned source roots.
 *
 * @param candidate Declaration whose source module is inspected.
 * @param checker TypeScript checker used to resolve the source module's exports.
 *
 * @return Whether the declaration is reachable through any module export.
 */
function isModuleExport(candidate: Candidate, checker: ts.TypeChecker): boolean {
	const moduleSymbol = checker.getSymbolAtLocation(candidate.source);
	return Boolean(moduleSymbol && checker.getExportsOfModule(moduleSymbol).some(e => canonical(checker, e) === candidate.symbol));
}

/**
 * Keeps declarations exported by a package entrypoint out of local single-use advice.
 *
 * @param cfg hygiene configuration defining the repository package root.
 * @param candidate Candidate declaration to match against the package entry points.
 * @param checker TypeScript checker used to resolve module exports.
 * @param program Program used to inspect package entry modules.
 *
 * @return Whether the declaration is reachable from a package entry point.
 */
function isPackageEntryExport(cfg: HygieneCfg, candidate: Candidate, checker: ts.TypeChecker, program: ts.Program): boolean {
	const moduleSymbol = checker.getSymbolAtLocation(candidate.source);
	const exported = moduleSymbol && checker.getExportsOfModule(moduleSymbol).find(s => s.name === candidate.name.text);
	if (!exported || canonical(checker, exported) !== candidate.symbol) return false;
	for (let dir = dirname(candidate.file); dir.startsWith(cfg.root); dir = dirname(dir)) {
		const manifestPath = join(dir, 'package.json');
		if (!statSync(manifestPath, { throwIfNoEntry: false })?.isFile()) continue;
		try {
			const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
				exports?: unknown;
				main?: string;
				module?: string;
				types?: string;
				typings?: string;
			};
			const tgts: string[] = [];
			const pending: unknown[] = [manifest.exports];
			while (pending.length) {
				const val = pending.pop();
				if (typeof val === 'string') tgts.push(val);
				else if (Array.isArray(val)) pending.push(...val);
				else if (val && typeof val === 'object') pending.push(...Object.values(val));
			}
			if (tgts.length === 0) tgts.push(...[manifest.main, manifest.module, manifest.types, manifest.typings].filter((v): v is string => Boolean(v)));
			for (const tgt of tgts) {
				const norm = tgt.replace(/^\.\//, '').replace(/\.(?:m|c)?(?:js|jsx|ts|tsx|d\.ts)$/, '');
				if (norm === relative(dir, candidate.file).split(sep).join('/').replace(C_M_JS_JSX_TS_TSX_REGEX, '')) return true;
				const tsconfigPath = [join(dir, 'tsconfig.json'), join(dir, 'config/tsconfig.json'), join(cfg.configRoot ?? join(cfg.root, 'config'), 'tsconfig.json')].find(p =>
					statSync(p, { throwIfNoEntry: false })?.isFile(),
				);
				if (!tsconfigPath) continue;
				const parsed = ts.readConfigFile(tsconfigPath, ts.sys.readFile);
				if (parsed.error) continue;
				const { rootDir, outDir } = ts.parseJsonConfigFileContent(parsed.config, ts.sys, dirname(tsconfigPath)).options;
				if (!rootDir || !outDir) continue;
				if (
					norm ===
					relative(dir, join(outDir, `${relative(rootDir, candidate.file).replace(C_M_JS_JSX_TS_TSX_REGEX, '')}.js`))
						.split(sep)
						.join('/')
						.replace(C_M_JS_JSX_TS_TSX_REGEX, '')
				)
					return true;
				const entryOutput = relative(outDir, resolve(dir, norm)).split(sep).join('/');
				if (entryOutput === '..' || entryOutput.startsWith('../')) continue;
				const entrySrc = program.getSourceFiles().find(s => {
					const entryPath = relative(rootDir, s.fileName).replace(C_M_JS_JSX_TS_TSX_REGEX, '').split(sep).join('/');
					return entryPath === entryOutput || entryPath === `${entryOutput === '.' ? '' : entryOutput}/index`;
				});
				const entrySymbol = entrySrc && checker.getSymbolAtLocation(entrySrc);
				if (entrySymbol && checker.getExportsOfModule(entrySymbol).some(e => canonical(checker, e) === candidate.symbol)) return true;
			}
			return false;
		} catch {
			return false;
		}
	}
	return false;
}

/**
 * Preserves a React identity hook or interval handle whose one use is required by lifecycle semantics.
 *
 * @param candidate Candidate value declaration whose lifecycle behavior is checked.
 * @param use The candidate's single reference.
 *
 * @return Whether retaining the binding protects hook or interval lifecycle semantics.
 */
function isRequiredLifecycleVal(candidate: Candidate, use: Ref): boolean {
	if (candidate.kind !== 'variable' || !ts.isVariableStatement(candidate.statement)) return false;
	const init = candidate.statement.declarationList.declarations[0]?.initializer;
	if (!init || !ts.isCallExpression(init)) return false;
	if (ts.isIdentifier(init.expression) && init.expression.text === 'useId') return true;
	if (
		!(ts.isPropertyAccessExpression(init.expression) && ts.isIdentifier(init.expression.expression) && init.expression.expression.text === 'window' && init.expression.name.text === 'setInterval') ||
		!ts.isCallExpression(use.node.parent)
	)
		return false;
	return (
		ts.isPropertyAccessExpression(use.node.parent.expression) &&
		ts.isIdentifier(use.node.parent.expression.expression) &&
		use.node.parent.expression.expression.text === 'window' &&
		use.node.parent.expression.name.text === 'clearInterval'
	);
}

/**
 * Keeps Vite eager glob registries at module scope.
 *
 * @param candidate Candidate value declaration whose initializer is checked.
 *
 * @return Whether Vite statically imports the glob and the named binding retains its module registry.
 */
function isEagerGlobBinding(candidate: Candidate): boolean {
	if (candidate.kind !== 'variable' || !ts.isVariableStatement(candidate.statement)) return false;
	const dec = candidate.statement.declarationList.declarations.find(i => ts.isIdentifier(i.name) && i.name.getStart(candidate.source) === candidate.name.getStart(candidate.source));
	if (!dec?.initializer) return false;
	const init = unwrapExpr(dec.initializer);
	if (!ts.isCallExpression(init) || !ts.isPropertyAccessExpression(init.expression) || init.expression.name.text !== 'glob') return false;
	const meta = init.expression.expression;
	if (!ts.isMetaProperty(meta) || meta.keywordToken !== ts.SyntaxKind.ImportKeyword || meta.name.text !== 'meta') return false;
	const opts = init.arguments[1];
	return Boolean(
		opts &&
		ts.isObjectLiteralExpression(opts) &&
		opts.properties.some(p => ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) && p.name.text === 'eager' && p.initializer.kind === ts.SyntaxKind.TrueKeyword),
	);
}

/**
 * Keeps imported type names in scope when an inline would discard their annotation.
 *
 * @param candidate Variable candidate whose explicit annotation might be discarded.
 * @param checker TypeScript checker used to identify whether annotation names are imported.
 *
 * @return Whether inlining would remove a required imported type annotation.
 */
function hasImportedTypeAnnotation(candidate: Candidate, checker: ts.TypeChecker): boolean {
	if (candidate.kind !== 'variable' || !ts.isVariableStatement(candidate.statement)) return false;
	return candidate.statement.declarationList.declarations.some(d => {
		if (!d.type) return false;
		let imported = false;

		const inspect = (node: ts.Node): void => {
			const symbol = ts.isIdentifier(node) ? checker.getSymbolAtLocation(node) : undefined;
			if (symbol?.flags && symbol.flags & ts.SymbolFlags.Alias) imported = true;
			ts.forEachChild(node, inspect);
		};
		inspect(d.type);
		return imported;
	});
}

/**
 * Detects explicit annotations that can change overload or generic call resolution.
 *
 * @param candidate Variable candidate whose annotation may affect its consumer.
 * @param checker TypeScript checker used to inspect call signatures.
 * @param ref Sole consumer that would receive the initializer.
 *
 * @return Whether replacing the annotated reference could select a different signature.
 */
function hasCallSensitiveTypeAnnotation(candidate: Candidate, checker: ts.TypeChecker, ref: Ref): boolean {
	if (candidate.kind !== 'variable' || !ts.isVariableDeclaration(candidate.name.parent) || !candidate.name.parent.type) return false;
	let val: ts.Expression = ref.node;
	while (
		ts.isParenthesizedExpression(val.parent) ||
		ts.isAsExpression(val.parent) ||
		ts.isTypeAssertionExpression(val.parent) ||
		ts.isNonNullExpression(val.parent) ||
		ts.isSatisfiesExpression(val.parent)
	) {
		val = val.parent;
	}
	const parent = val.parent;
	const call = (ts.isCallExpression(parent) && parent.arguments.includes(val)) || (ts.isNewExpression(parent) && parent.arguments?.includes(val)) ? parent : undefined;
	if (!call) return false;
	const signatures = checker.getSignaturesOfType(checker.getTypeAtLocation(call.expression), ts.SignatureKind.Call);
	return signatures.length > 1 || signatures.some(s => Boolean(s.typeParameters?.length));
}

/**
 * Checks whether a cross-file type body depends on names unavailable to the consumer.
 *
 * @param candidate Type declaration proposed for inlining.
 * @param ref Its consumer reference.
 * @param checker Type checker used to resolve names in the declaration body.
 *
 * @return `true` when copied type syntax remains resolvable in the consumer file.
 */
function crossFileTypeSafe(candidate: Candidate, ref: Ref, checker: ts.TypeChecker): boolean {
	if (candidate.file === ref.file) return true;
	let s = true;

	const visit = (node: ts.Node): void => {
		if (ts.isTypeReferenceNode(node)) {
			const dec = checker.getSymbolAtLocation(node.typeName)?.declarations?.[0];
			if (dec && !ts.isTypeParameterDeclaration(dec) && dec.getSourceFile().fileName !== ref.file && dec.getSourceFile().isDeclarationFile === false) s = false;
		}
		ts.forEachChild(node, visit);
	};
	if (ts.isTypeAliasDeclaration(candidate.statement)) visit(candidate.statement.type);
	if (ts.isInterfaceDeclaration(candidate.statement)) {
		for (const mem of candidate.statement.members) visit(mem);
		for (const clause of candidate.statement.heritageClauses ?? []) visit(clause);
	}
	return s;
}

/**
 * Rejects type aliases whose expansion would introduce explicit `any` at their use site.
 *
 * @param candidate Type alias or interface proposed for inlining.
 *
 * @return `true` when the declaration body contains an explicit `any` type node.
 */
function containsExplicitAny(candidate: Candidate): boolean {
	let found = false;

	const visit = (node: ts.Node): void => {
		if (node.kind === ts.SyntaxKind.AnyKeyword) found = true;
		ts.forEachChild(node, visit);
	};
	if (ts.isTypeAliasDeclaration(candidate.statement)) visit(candidate.statement.type);
	if (ts.isInterfaceDeclaration(candidate.statement)) visit(candidate.statement);
	return found;
}

/**
 * Rejects initializers whose await would be moved into an unrelated callback.
 *
 * @param candidate Candidate declaration whose initializer is inspected.
 *
 * @return Whether the initializer contains an await expression.
 */
function containsAwait(candidate: Candidate): boolean {
	if (!ts.isVariableStatement(candidate.statement)) return false;
	let found = false;

	const visit = (node: ts.Node): void => {
		if (ts.isAwaitExpression(node)) found = true;
		ts.forEachChild(node, visit);
	};
	const init = candidate.statement.declarationList.declarations[0]?.initializer;
	if (init) visit(init);
	return found;
}

/**
 * Determines whether an expression contains only literal values and static arrays or objects.
 *
 * @param expr Expression proposed for inlining.
 *
 * @return Whether evaluation avoids variable reads, spreads, computed keys, and executable properties.
 */
function isStaticLiteralExpr(expr: ts.Expression): boolean {
	const node = ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr) || ts.isTypeAssertionExpression(expr) || ts.isNonNullExpression(expr) ? expr.expression : expr;
	if (
		ts.isStringLiteral(node) ||
		ts.isNumericLiteral(node) ||
		ts.isBigIntLiteral(node) ||
		ts.isNoSubstitutionTemplateLiteral(node) ||
		ts.isRegularExpressionLiteral(node) ||
		node.kind === ts.SyntaxKind.TrueKeyword ||
		node.kind === ts.SyntaxKind.FalseKeyword ||
		node.kind === ts.SyntaxKind.NullKeyword
	)
		return true;
	if (ts.isPrefixUnaryExpression(node))
		return (node.operator === ts.SyntaxKind.PlusToken || node.operator === ts.SyntaxKind.MinusToken) && (ts.isNumericLiteral(node.operand) || ts.isBigIntLiteral(node.operand));
	if (ts.isArrayLiteralExpression(node)) return node.elements.every(e => !ts.isSpreadElement(e) && isStaticLiteralExpr(e));
	if (ts.isObjectLiteralExpression(node)) return node.properties.every(p => ts.isPropertyAssignment(p) && !ts.isComputedPropertyName(p.name) && isStaticLiteralExpr(p.initializer));
	return false;
}

/**
 * Checks whether a type is declared by Playwright as a lazy page or locator query receiver.
 *
 * @param type Type of the receiver for a query call.
 * @param checker Type checker for the current source program.
 *
 * @return Whether every receiver type is a Playwright `Page`, `Locator`, or `FrameLocator`.
 */
function isPlaywrightQueryReceiver(type: ts.Type, checker: ts.TypeChecker): boolean {
	const types = checker.getApparentType(type);
	return (types.isUnionOrIntersection() ? types.types : [types]).every(m => {
		const symbol = m.aliasSymbol ?? m.getSymbol();
		return (
			Boolean(symbol && ['Page', 'Locator', 'FrameLocator'].includes(symbol.name)) &&
			(symbol?.declarations ?? []).some(d => {
				return /\/node_modules\/(?:playwright-core|playwright|@playwright\/test)\//u.test(d.getSourceFile().fileName.replaceAll('\\', '/'));
			})
		);
	});
}

/**
 * Recognizes a lazy Playwright locator query whose call and arguments have no execution effects.
 *
 * @param init Variable initializer proposed for inlining.
 * @param checker Type checker used to confirm the receiver belongs to Playwright.
 *
 * @return Whether a static Playwright query can be recreated without moving application work.
 */
function isStaticPlaywrightLocator(init: ts.Expression, checker: ts.TypeChecker): boolean {
	if (!ts.isCallExpression(init) || init.questionDotToken || !ts.isPropertyAccessExpression(init.expression)) return false;
	const call = init.expression;
	if (call.questionDotToken || !PLAYWRIGHT_QUERY_METHODS.has(call.name.text)) return false;
	const receiver = call.expression;
	if (!isPlaywrightQueryReceiver(checker.getTypeAtLocation(receiver), checker)) return false;
	if (ts.isIdentifier(receiver)) {
		const symbol = checker.getSymbolAtLocation(receiver);
		if (!symbol) return false;
		let reassigned = false;
		const visit = (node: ts.Node): void => {
			if (ts.isIdentifier(node) && checker.getSymbolAtLocation(node) === symbol) {
				const parent = node.parent;
				if (
					(ts.isBinaryExpression(parent) && parent.left === node && parent.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && parent.operatorToken.kind <= ts.SyntaxKind.LastAssignment) ||
					((ts.isPrefixUnaryExpression(parent) || ts.isPostfixUnaryExpression(parent)) && [ts.SyntaxKind.PlusPlusToken, ts.SyntaxKind.MinusMinusToken].includes(parent.operator))
				)
					reassigned = true;
			}
			if (!reassigned) ts.forEachChild(node, visit);
		};
		visit(init.getSourceFile());
		if (reassigned) return false;
	} else if (!ts.isCallExpression(receiver) || !isStaticPlaywrightLocator(receiver, checker)) return false;
	return init.arguments.every(isStaticLiteralExpr);
}

// hygiene-ignore single-use -- Keep the documented isModuleCallArgument declaration so its parameter and return contract remains attached.
/**
 * Checks whether a declaration and its reference share a single module-level call boundary.
 *
 * @param candidate Const declaration proposed for inlining.
 * @param ref Sole reference that would receive the initializer.
 *
 * @return Whether the initializer and its call execute once at module evaluation.
 */
function isModuleCallArg(candidate: Candidate, ref: Ref): boolean {
	const call = ref.node.parent;
	return (
		candidate.statement.parent === candidate.source &&
		ts.isCallExpression(call) &&
		call.arguments.some(a => a === ref.node) &&
		ts.isExpressionStatement(call.parent) &&
		call.parent.parent === candidate.source
	);
}

/**
 * Recognizes inert configuration data containing literals and binding reads only.
 *
 * @param expr Expression proposed for a directly adjacent default export.
 *
 * @return Whether the value can be constructed without calls, accessors, spreads, or computed keys.
 */
function isStaticModuleDataExpr(expr: ts.Expression): boolean {
	const node = ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr) || ts.isTypeAssertionExpression(expr) || ts.isNonNullExpression(expr) ? expr.expression : expr;
	if (ts.isIdentifier(node) || isStaticLiteralExpr(node)) return true;
	if (ts.isArrayLiteralExpression(node)) return node.elements.every(e => !ts.isSpreadElement(e) && isStaticModuleDataExpr(e));
	if (ts.isObjectLiteralExpression(node)) return node.properties.every(p => ts.isPropertyAssignment(p) && !ts.isComputedPropertyName(p.name) && isStaticModuleDataExpr(p.initializer));
	return false;
}

/**
 * Checks whether a static value is read by the immediately following module default export.
 *
 * @param candidate Const declaration proposed for inlining.
 * @param ref Sole reference that would become the default export expression.
 *
 * @return Whether declaration and export are adjacent top-level statements in the same module.
 */
function isAdjacentModuleDefaultExport(candidate: Candidate, ref: Ref): boolean {
	const exported = ref.node.parent;
	if (candidate.statement.parent !== candidate.source || !ts.isExportAssignment(exported) || exported.isExportEquals || exported.expression !== ref.node || exported.parent !== candidate.source)
		return false;
	const statements = candidate.source.statements;
	return statements[statements.indexOf(candidate.statement) + 1] === exported;
}

/**
 * Allows inlining only when the local value supplies the module's default export and no named export.
 *
 * @param candidate Candidate value whose module exports are inspected.
 * @param checker Type checker used to resolve the module's export symbols.
 * @param ref Sole reference proposed as the default export expression.
 *
 * @return Whether the adjacent default export is the candidate's only public module binding.
 */
function isExclusiveDefaultExport(candidate: Candidate, checker: ts.TypeChecker, ref: Ref): boolean {
	if (!isAdjacentModuleDefaultExport(candidate, ref)) return false;
	const moduleSymbol = checker.getSymbolAtLocation(candidate.source);
	const exports = moduleSymbol && checker.getExportsOfModule(moduleSymbol);
	return Boolean(exports?.some(e => e.name === 'default' && canonical(checker, e) === candidate.symbol) && !exports.some(e => e.name !== 'default' && canonical(checker, e) === candidate.symbol));
}

/**
 * Detects comment trivia inside an expression or between adjacent statements.
 *
 * @param src Source file containing the inspected span.
 * @param start First source offset in the span.
 * @param end Exclusive source offset at the end of the span.
 *
 * @return Whether moving the expression would also move or rewrite an authored comment.
 */
function containsCommentTrivia(src: ts.SourceFile, start: number, end: number): boolean {
	const scanner = ts.createScanner(src.languageVersion, false, src.languageVariant, src.text.slice(start, end));
	for (let token = scanner.scan(); token !== ts.SyntaxKind.EndOfFileToken; token = scanner.scan())
		if (token === ts.SyntaxKind.SingleLineCommentTrivia || token === ts.SyntaxKind.MultiLineCommentTrivia) return true;
	return false;
}

/**
 * Checks whether a single-use reference is evaluated before any other consumer expression.
 *
 * @param ref Identifier being considered for inlining.
 * @param init Initializer whose evaluation would move to the reference.
 * @param consumerStatement Immediate statement containing the only reference.
 *
 * @return Whether the reference is an unconditional first operand in the next statement, including
 * the first argument to a direct identifier call.
 */
function isFirstConsumerEvaluation(ref: ts.Identifier, init: ts.Expression, consumerStatement: ts.Statement): boolean {
	let expr: ts.Expression = ref;
	const initBase = unwrapExpr(init);
	let argExpr: ts.Expression = ref;
	while (
		ts.isParenthesizedExpression(argExpr.parent) ||
		ts.isAsExpression(argExpr.parent) ||
		ts.isTypeAssertionExpression(argExpr.parent) ||
		ts.isNonNullExpression(argExpr.parent) ||
		ts.isSatisfiesExpression(argExpr.parent)
	)
		argExpr = argExpr.parent;
	const argCall = argExpr.parent;
	if (
		(ts.isArrayLiteralExpression(initBase) || ts.isObjectLiteralExpression(initBase)) &&
		!(isStaticLiteralExpr(init) && ts.isCallExpression(argCall) && argCall.arguments[0] === argExpr && ts.isIdentifier(argCall.expression) && !argCall.questionDotToken)
	)
		return false;
	const initPreservesReceiver = ts.isPropertyAccessExpression(initBase) || ts.isElementAccessExpression(initBase);
	while (true) {
		const parent = expr.parent;
		if (
			(ts.isParenthesizedExpression(parent) || ts.isAsExpression(parent) || ts.isTypeAssertionExpression(parent) || ts.isNonNullExpression(parent) || ts.isSatisfiesExpression(parent)) &&
			parent.expression === expr
		) {
			expr = parent;
			continue;
		}
		if (ts.isPropertyAccessExpression(parent) && parent.expression === expr) {
			expr = parent;
			continue;
		}
		if (ts.isElementAccessExpression(parent) && parent.expression === expr) {
			expr = parent;
			continue;
		}
		if (ts.isBinaryExpression(parent) && parent.left === expr && parent.operatorToken.kind !== ts.SyntaxKind.EqualsToken) {
			expr = parent;
			continue;
		}
		if (ts.isConditionalExpression(parent) && parent.condition === expr) {
			expr = parent;
			continue;
		}
		if (ts.isCallExpression(parent) && parent.arguments[0] === expr && ts.isIdentifier(parent.expression) && !parent.questionDotToken && isStaticLiteralExpr(init)) {
			expr = parent;
			continue;
		}
		if (ts.isPrefixUnaryExpression(parent) && parent.operand === expr) {
			expr = parent;
			continue;
		}
		if (ts.isCallExpression(parent) && parent.expression === expr && !initPreservesReceiver) {
			expr = parent;
			continue;
		}
		if (ts.isNewExpression(parent) && parent.expression === expr && !initPreservesReceiver) {
			expr = parent;
			continue;
		}
		if (ts.isArrayLiteralExpression(parent) && parent.elements[0] === expr) {
			expr = parent;
			continue;
		}
		if (ts.isSpreadElement(parent) && ts.isArrayLiteralExpression(parent.parent) && parent.parent.elements[0] === parent) {
			expr = parent.parent;
			continue;
		}
		if (
			ts.isPropertyAssignment(parent) &&
			parent.initializer === expr &&
			ts.isObjectLiteralExpression(parent.parent) &&
			parent.parent.properties[0] === parent &&
			(ts.isIdentifier(parent.name) || ts.isStringLiteral(parent.name) || ts.isNumericLiteral(parent.name))
		) {
			expr = parent.parent;
			continue;
		}
		if (
			ts.isVariableDeclaration(parent) &&
			parent.initializer === expr &&
			ts.isVariableDeclarationList(parent.parent) &&
			parent.parent.declarations.length === 1 &&
			parent.parent.parent === consumerStatement
		)
			return true;
		if ((ts.isReturnStatement(parent) || ts.isThrowStatement(parent) || ts.isExpressionStatement(parent)) && parent.expression === expr && parent === consumerStatement) return true;
		if ((ts.isIfStatement(parent) || ts.isSwitchStatement(parent)) && parent.expression === expr && parent === consumerStatement) return true;
		return false;
	}
}

/**
 * Removes syntax-only wrappers around an initializer before checking its receiver behavior.
 *
 * @param expr Initializer being inspected.
 *
 * @return The first non-wrapper expression node.
 */
function unwrapExpr(expr: ts.Expression): ts.Expression {
	while (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr) || ts.isTypeAssertionExpression(expr) || ts.isNonNullExpression(expr) || ts.isSatisfiesExpression(expr)) expr = expr.expression;
	return expr;
}

/**
 * Rejects initializers whose movement could change evaluation, identity, or side effects.
 *
 * @param candidate Candidate declaration whose initializer is checked.
 * @param checker Type checker used to recognize lazy Playwright locator queries.
 * @param ref Sole reference that would receive the initializer after inlining.
 *
 * @return Whether inlining preserves initialization order, async context, receiver behavior, and authored boundaries.
 */
function initSafeToInline(candidate: Candidate, checker: ts.TypeChecker, ref?: Ref): boolean {
	if (candidate.kind !== 'variable' || !ts.isVariableStatement(candidate.statement)) return true;
	const init = candidate.statement.declarationList.declarations[0]?.initializer;
	if (!init || !(candidate.statement.declarationList.flags & ts.NodeFlags.Const)) return false;
	if (ref && candidate.file === ref.file) {
		let expr: ts.Expression = ref.node;
		while (
			ts.isParenthesizedExpression(expr.parent) ||
			ts.isAsExpression(expr.parent) ||
			ts.isTypeAssertionExpression(expr.parent) ||
			ts.isNonNullExpression(expr.parent) ||
			ts.isSatisfiesExpression(expr.parent)
		) {
			expr = expr.parent;
		}
		const parent = expr.parent;
		const statements = (() => {
			const list = candidate.statement.parent;
			return ts.isSourceFile(list) || ts.isBlock(list) || ts.isModuleBlock(list) || ts.isCaseClause(list) || ts.isDefaultClause(list) ? list.statements : undefined;
		})();
		let useStatement: ts.Statement | undefined;
		for (let node: ts.Node | undefined = expr; node; node = node.parent) {
			if (ts.isStatement(node) && node.parent === candidate.statement.parent) {
				useStatement = node;
				break;
			}
			if (node.parent === candidate.statement.parent) break;
		}
		const candidateIndex = statements?.indexOf(candidate.statement) ?? -1;
		let hasDynamicScope = dynamicScopeCache.get(candidate.source);
		if (hasDynamicScope === undefined) {
			hasDynamicScope = false;
			const inspect = (node: ts.Node): void => {
				if (ts.isWithStatement(node)) hasDynamicScope = true;
				if (ts.isCallExpression(node)) {
					let callee: ts.Expression = node.expression;
					while (ts.isParenthesizedExpression(callee)) callee = callee.expression;
					if (ts.isIdentifier(callee) && callee.text === 'eval') hasDynamicScope = true;
				}
				if (!hasDynamicScope) ts.forEachChild(node, inspect);
			};
			inspect(candidate.source);
			dynamicScopeCache.set(candidate.source, hasDynamicScope);
		}
		let boundarySensitive = false;
		const inspectInit = (node: ts.Node): void => {
			if (ts.isYieldExpression(node) || ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isClassExpression(node)) boundarySensitive = true;
			if (!boundarySensitive) ts.forEachChild(node, inspectInit);
		};
		inspectInit(init);
		if (candidate.kind === 'variable' && ts.isVariableStatement(candidate.statement) && ts.isAwaitExpression(init) && checker.getTypeAtLocation(init).flags & ts.TypeFlags.BooleanLike) {
			const fallback = init.expression;
			if (ts.isCallExpression(fallback) && ts.isPropertyAccessExpression(fallback.expression) && fallback.expression.name.text === 'catch' && fallback.arguments.length === 1) {
				const catchBody = fallback.arguments[0];
				const primary = fallback.expression.expression;
				if (
					catchBody &&
					ts.isArrowFunction(catchBody) &&
					catchBody.parameters.length === 0 &&
					catchBody.body.kind === ts.SyntaxKind.FalseKeyword &&
					ts.isCallExpression(primary) &&
					ts.isPropertyAccessExpression(primary.expression) &&
					primary.expression.name.text === 'then' &&
					primary.arguments.length === 1
				) {
					const thenBody = primary.arguments[0];
					let condition: ts.Expression = ref.node;
					while (ts.isParenthesizedExpression(condition.parent) || ts.isAsExpression(condition.parent) || ts.isNonNullExpression(condition.parent)) condition = condition.parent;
					const negation = condition.parent;
					if (
						thenBody &&
						ts.isArrowFunction(thenBody) &&
						thenBody.parameters.length === 0 &&
						thenBody.body.kind === ts.SyntaxKind.TrueKeyword &&
						ts.isPrefixUnaryExpression(negation) &&
						negation.operator === ts.SyntaxKind.ExclamationToken &&
						negation.operand === condition &&
						ts.isIfStatement(negation.parent) &&
						negation.parent.expression === negation &&
						useStatement &&
						candidateIndex >= 0 &&
						statements?.[candidateIndex + 1] === useStatement &&
						isFirstConsumerEvaluation(ref.node, init, useStatement) &&
						!hasDynamicScope &&
						!(ts.getLeadingCommentRanges(candidate.source.text, candidate.statement.getFullStart()) ?? []).length &&
						!containsCommentTrivia(candidate.source, candidate.statement.getStart(candidate.source), candidate.statement.getEnd()) &&
						!containsCommentTrivia(candidate.source, candidate.statement.getEnd(), useStatement.getStart(candidate.source))
					)
						return true;
				}
			}
		}
		if (
			candidate.kind === 'variable' &&
			ts.isVariableStatement(candidate.statement) &&
			ts.isCallExpression(init) &&
			!init.questionDotToken &&
			ts.isPropertyAccessExpression(init.expression) &&
			init.expression.name.text === 'closest'
		) {
			const prop = ref.node.parent;
			if (
				ts.isIdentifier(init.expression.expression) &&
				init.arguments.length === 1 &&
				ts.isStringLiteral(init.arguments[0]!) &&
				checker.getResolvedSignature(init)?.declaration?.getSourceFile().fileName.endsWith('/lib.dom.d.ts') &&
				((ts.isPropertyAssignment(prop) && prop.initializer === ref.node) || (ts.isShorthandPropertyAssignment(prop) && prop.name === ref.node)) &&
				ts.isObjectLiteralExpression(prop.parent) &&
				prop.parent.properties[prop.parent.properties.length - 1] === prop &&
				ts.isReturnStatement(prop.parent.parent) &&
				prop.parent.parent.expression === prop.parent &&
				prop.parent.properties.slice(0, -1).every(p => ts.isPropertyAssignment(p) && !ts.isComputedPropertyName(p.name) && isStaticLiteralExpr(p.initializer)) &&
				useStatement &&
				candidateIndex >= 0 &&
				statements?.[candidateIndex + 1] === useStatement &&
				!hasDynamicScope &&
				!boundarySensitive &&
				!(ts.getLeadingCommentRanges(candidate.source.text, candidate.statement.getFullStart()) ?? []).length &&
				!containsCommentTrivia(candidate.source, candidate.statement.getStart(candidate.source), candidate.statement.getEnd()) &&
				!containsCommentTrivia(candidate.source, candidate.statement.getEnd(), useStatement.getStart(candidate.source))
			)
				return true;
		}
		if (
			useStatement &&
			candidateIndex >= 0 &&
			statements?.[candidateIndex + 1] === useStatement &&
			((((ts.isReturnStatement(parent) && parent.expression === expr) ||
				(ts.isThrowStatement(parent) && parent.expression === expr) ||
				(ts.isIfStatement(parent) && parent.expression === expr) ||
				(ts.isSwitchStatement(parent) && parent.expression === expr) ||
				(ts.isExpressionStatement(parent) && parent.expression === expr) ||
				(ts.isVariableDeclaration(parent) && parent.initializer === expr && ts.isVariableDeclarationList(parent.parent) && parent.parent.declarations.length === 1)) &&
				(ts.isVariableDeclaration(parent) ? parent.parent.parent : parent) === useStatement) ||
				isFirstConsumerEvaluation(ref.node, init, useStatement)) &&
			!(
				(ts.getLeadingCommentRanges(candidate.source.text, candidate.statement.getFullStart()) ?? []).length ||
				containsCommentTrivia(candidate.source, candidate.statement.getStart(candidate.source), candidate.statement.getEnd()) ||
				(useStatement && containsCommentTrivia(candidate.source, candidate.statement.getEnd(), useStatement.getStart(candidate.source)))
			) &&
			!hasDynamicScope &&
			!boundarySensitive
		)
			return true;
		const srcSymbol = ts.isIdentifier(init) ? checker.getSymbolAtLocation(init) : undefined;
		const srcDec = srcSymbol?.valueDeclaration;
		if (
			!hasDynamicScope &&
			ts.isIdentifier(init) &&
			candidate.file === ref.file &&
			ts.isVariableDeclaration(candidate.name.parent) &&
			!candidate.name.parent.type &&
			srcSymbol &&
			srcSymbol !== candidate.symbol &&
			checker.getSymbolsInScope(ref.node, ts.SymbolFlags.Value).find(s => s.name === init.text) === srcSymbol &&
			srcDec &&
			ts.isVariableDeclaration(srcDec) &&
			srcDec.getSourceFile() === candidate.source &&
			ts.isIdentifier(srcDec.name) &&
			ts.isVariableDeclarationList(srcDec.parent) &&
			Boolean(srcDec.parent.flags & ts.NodeFlags.Const) &&
			srcDec.getStart(candidate.source) < candidate.statement.getStart(candidate.source) &&
			!(ts.getLeadingCommentRanges(candidate.source.text, candidate.statement.getFullStart()) ?? []).length &&
			!containsCommentTrivia(candidate.source, candidate.statement.getStart(candidate.source), candidate.statement.getEnd()) &&
			checker.typeToString(checker.getTypeAtLocation(candidate.name)) === checker.typeToString(checker.getTypeAtLocation(init))
		)
			return true;
	}
	const dec = candidate.name.parent;
	if (ref && ts.isVariableDeclaration(dec) && !dec.type && isModuleCallArg(candidate, ref) && isStaticLiteralExpr(init)) return true;
	if (
		ref &&
		ts.isVariableDeclaration(dec) &&
		!dec.type &&
		isAdjacentModuleDefaultExport(candidate, ref) &&
		isStaticModuleDataExpr(init) &&
		!containsCommentTrivia(candidate.source, init.getFullStart(), init.getEnd()) &&
		!containsCommentTrivia(candidate.source, candidate.statement.getEnd(), ref.node.parent.getStart(candidate.source))
	)
		return true;
	if (init.getText(candidate.source).length > 120) return false;
	return (
		ts.isStringLiteral(init) ||
		ts.isNumericLiteral(init) ||
		ts.isNoSubstitutionTemplateLiteral(init) ||
		init.kind === ts.SyntaxKind.TrueKeyword ||
		init.kind === ts.SyntaxKind.FalseKeyword ||
		init.kind === ts.SyntaxKind.NullKeyword ||
		isStaticPlaywrightLocator(init, checker)
	);
}

/**
 * Checks whether a cross-file variable initializer is a self-contained literal value.
 *
 * @param candidate Variable declaration proposed for inlining.
 *
 * @return `true` when the initializer has no references to module-local bindings.
 */
function crossFileVariableSafe(candidate: Candidate): boolean {
	if (candidate.kind !== 'variable' || !ts.isVariableStatement(candidate.statement)) return false;
	const init = candidate.statement.declarationList.declarations[0]?.initializer;
	if (!init) return false;
	let s = true;

	const visit = (node: ts.Node): void => {
		if (ts.isIdentifier(node) && !((ts.isPropertyAssignment(node.parent) && node.parent.name === node) || (ts.isMethodDeclaration(node.parent) && node.parent.name === node))) s = false;
		ts.forEachChild(node, visit);
	};
	visit(init);
	return s;
}

/**
 * Checks whether replacing a variable reference would make it an invalid or mutating target.
 *
 * @param ref Reference to a variable candidate.
 *
 * @return `true` when the reference is used as a write target.
 */
function isWriteRef(ref: Ref): boolean {
	let tgt: ts.Node = ref.node;
	while (tgt.parent && ((ts.isPropertyAccessExpression(tgt.parent) && tgt.parent.expression === tgt) || (ts.isElementAccessExpression(tgt.parent) && tgt.parent.expression === tgt))) tgt = tgt.parent;
	return (
		((ts.isPrefixUnaryExpression(tgt.parent) || ts.isPostfixUnaryExpression(tgt.parent)) && [ts.SyntaxKind.PlusPlusToken, ts.SyntaxKind.MinusMinusToken].includes(tgt.parent.operator)) ||
		(ts.isBinaryExpression(tgt.parent) && tgt.parent.left === tgt && tgt.parent.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && tgt.parent.operatorToken.kind <= ts.SyntaxKind.LastAssignment) ||
		ts.isDeleteExpression(tgt.parent)
	);
}

/**
 * Preserves saved values used to restore mutable object or property state.
 *
 * @param ref Candidate reference whose assignment target is inspected.
 *
 * @return Whether the reference is a saved value used to restore mutable state.
 */
function isStateRestorationRef(ref: Ref): boolean {
	return (
		ts.isBinaryExpression(ref.node.parent) &&
		ref.node.parent.right === ref.node &&
		ref.node.parent.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
		ref.node.parent.operatorToken.kind <= ts.SyntaxKind.LastAssignment &&
		(ts.isPropertyAccessExpression(ref.node.parent.left) || ts.isElementAccessExpression(ref.node.parent.left))
	);
}

/**
 * Checks whether a reference can execute repeatedly through an enclosing function or loop.
 *
 * A declaration outside a callback or loop can have one syntactic reference but many runtime reads.
 * A declaration and its reference inside the same execution body remain eligible because both are
 * evaluated once per invocation or iteration. Named functions passed to common repeated array
 * callbacks are treated the same way even when their identifier appears only at the call site.
 *
 * @param candidate Declaration whose consumer count is being evaluated.
 * @param ref Resolved source reference to the candidate.
 * @param checker Type checker used to recognize recursive function calls.
 *
 * @return Whether the reference may execute more than once for one declaration value.
 */
function isRuntimeRepeatedRef(candidate: Candidate, ref: Ref, checker: ts.TypeChecker): boolean {
	if (candidate.kind === 'type' || candidate.kind === 'interface') return false;
	const init = candidate.kind === 'variable' && ts.isVariableStatement(candidate.statement) ? candidate.statement.declarationList.declarations[0]?.initializer : undefined;
	if (candidate.kind === 'function' || Boolean(init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init)))) {
		const call = ref.node.parent;
		if (ts.isCallExpression(call) && ts.isPropertyAccessExpression(call.expression) && REPEATED_CALLBACK_METHODS.has(call.expression.name.text) && call.arguments.includes(ref.node)) return true;
	}
	for (let node: ts.Node | undefined = ref.node.parent; node && !ts.isSourceFile(node); node = node.parent) {
		const fnName =
			ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isMethodDeclaration(node)
				? node.name && ts.isIdentifier(node.name)
					? node.name
					: undefined
				: ts.isArrowFunction(node) && ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name)
					? node.parent.name
					: undefined;
		const fnSymbol = fnName ? checker.getSymbolAtLocation(fnName) : undefined;
		let recursive = false;
		const body = ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node) || ts.isMethodDeclaration(node) ? node.body : undefined;
		if (fnSymbol && body) {
			const pending: ts.Node[] = [body];
			while (pending.length && !recursive) {
				const current = pending.pop()!;
				if (current !== body && ts.isFunctionLike(current)) continue;
				if (ts.isCallExpression(current) && ts.isIdentifier(current.expression) && checker.getSymbolAtLocation(current.expression) === fnSymbol) {
					recursive = true;
					break;
				}
				current.forEachChild(child => {
					pending.push(child);
				});
			}
		}
		let callbackOwner = false;
		if ((ts.isArrowFunction(node) || ts.isFunctionExpression(node)) && fnName?.parent && ts.isVariableDeclaration(fnName.parent)) {
			const ownerSymbol = checker.getSymbolAtLocation(fnName);
			if (ownerSymbol) {
				let repeatedOwners = repeatedCallbackOwnerCache.get(ref.source);
				if (!repeatedOwners) {
					repeatedOwners = new Set<ts.Symbol>();
					const pending: ts.Node[] = [ref.source];
					while (pending.length) {
						const current = pending.pop()!;
						if (ts.isCallExpression(current) && ts.isPropertyAccessExpression(current.expression) && REPEATED_CALLBACK_METHODS.has(current.expression.name.text))
							for (const arg of current.arguments)
								if (ts.isIdentifier(arg)) {
									const symbol = checker.getSymbolAtLocation(arg);
									if (symbol) repeatedOwners.add(symbol);
								}
						current.forEachChild(child => {
							pending.push(child);
						});
					}
					repeatedCallbackOwnerCache.set(ref.source, repeatedOwners);
				}
				callbackOwner = repeatedOwners.has(ownerSymbol);
			}
		}
		if (!(
			((ts.isArrowFunction(node) || ts.isFunctionExpression(node)) &&
				ts.isCallExpression(node.parent) &&
				ts.isPropertyAccessExpression(node.parent.expression) &&
				REPEATED_CALLBACK_METHODS.has(node.parent.expression.name.text) &&
				node.parent.arguments.includes(node)) ||
			callbackOwner ||
			recursive ||
			ts.isForStatement(node) ||
			ts.isForInStatement(node) ||
			ts.isForOfStatement(node) ||
			ts.isWhileStatement(node) ||
			ts.isDoStatement(node)
		))
			continue;
		let containsCandidate = false;
		for (let ancestor: ts.Node | undefined = candidate.statement; ancestor; ancestor = ancestor.parent)
			if (ancestor === node) {
				containsCandidate = true;
				break;
			}
		if (!containsCandidate) return true;
	}
	return false;
}

/**
 * Identifies a reference that only re-exports an imported binding.
 *
 * @param ref Symbol reference being classified.
 *
 * @return `true` when the reference is part of an export list, not an inline consumer.
 */
function isExportSpecifierRef(ref: Ref): boolean {
	return ts.isExportSpecifier(ref.node.parent);
}

/**
 * Proves that an immutable fixture binding is the real Playwright registration API.
 * Trace only named imports, relative module aliases, immutable const initializers,
 * conditional alternatives with the same provenance, and the framework's own extend method.
 *
 * @param checker Type checker resolving the actual imported and local bindings.
 * @param expr Expression supplying the registration API.
 * @param depth Bounded recursive import and initializer traversal.
 *
 * @return Whether the expression is a known Playwright registration binding.
 */
function hasPlaywrightTestOrigin(checker: ts.TypeChecker, expr: ts.Expression, depth = 0): boolean {
	if (depth > 12) return false;
	if (ts.isParenthesizedExpression(expr)) return hasPlaywrightTestOrigin(checker, expr.expression, depth + 1);
	if (ts.isConditionalExpression(expr)) return hasPlaywrightTestOrigin(checker, expr.whenTrue, depth + 1) && hasPlaywrightTestOrigin(checker, expr.whenFalse, depth + 1);
	if (ts.isCallExpression(expr) && ts.isPropertyAccessExpression(expr.expression) && expr.expression.name.text === 'extend' && expr.arguments.length === 1)
		return hasPlaywrightTestOrigin(checker, expr.expression.expression, depth + 1);
	if (!ts.isIdentifier(expr)) return false;
	const symbol = checker.getSymbolAtLocation(expr);
	let dec = symbol?.declarations?.[0];
	if (dec && ts.isImportSpecifier(dec)) {
		const clause = dec.parent.parent;
		const src = clause.parent.moduleSpecifier;
		if (dec.isTypeOnly || clause.isTypeOnly || !ts.isStringLiteral(src)) return false;
		const imported = dec.propertyName?.text ?? dec.name.text;
		if (src.text === '@playwright/test' || src.text === 'playwright/test') return imported === 'test';
		// The companion reporting package exports these exact fixture extensions
		// of Playwright's TestType (packages/reporting/src/lib/playwright.ts).
		if (src.text === '@terra-symposium/reporting/playwright') return imported === 'diagnosticsTest' || imported === 'loadTest' || imported === 'visualTest';
		if (!src.text.startsWith('.') || !symbol) return false;
		dec = checker.getAliasedSymbol(symbol).declarations?.[0];
	}
	return Boolean(dec && ts.isVariableDeclaration(dec) && dec.parent.flags & ts.NodeFlags.Const && dec.initializer && hasPlaywrightTestOrigin(checker, dec.initializer, depth + 1));
}

/**
 * Recognizes namespace objects consumed through Astro's configured native action registry.
 * Each boundary must be statically proven; ordinary exported values remain eligible for review.
 */
const astroActionNamespaceContract = {
	projectPrograms: new WeakMap<ts.TypeChecker, Map<string, ts.Program | null>>(),
	/**
	 * Returns unique static own property assignments, never spread, computed, accessor or prototype keys.
	 *
	 * @param node Object literal whose own keys must be unambiguous.
	 * @return Static property assignments, or undefined if any key cannot be proven.
	 */
	staticProperties(node: ts.ObjectLiteralExpression): ts.PropertyAssignment[] | undefined {
		const props: ts.PropertyAssignment[] = [];
		const keys = new Set<string>();
		for (const prop of node.properties) {
			if (!ts.isPropertyAssignment(prop)) return undefined;
			const name = prop.name;
			if (!ts.isIdentifier(name) && !ts.isStringLiteral(name) && !ts.isNumericLiteral(name)) return undefined;
			const key = ts.isNumericLiteral(name) ? String(Number(name.text)) : name.text;
			if (keys.has(key) || ['__proto__', 'prototype', 'constructor'].includes(key)) return undefined;
			keys.add(key);
			props.push(prop);
		}
		return props;
	},
	/**
	 * Verifies the named, top-level immutable binding is the actual export of its source module.
	 *
	 * @param checker Type checker resolving the module's actual export symbol.
	 * @param dec Candidate variable declaration.
	 * @param name Exact expected module export name.
	 * @return Canonical exported symbol, or undefined if the binding is not proven.
	 */
	topLevelExport(checker: ts.TypeChecker, dec: ts.VariableDeclaration, name: string): ts.Symbol | undefined {
		const list = dec.parent;
		if (
			!ts.isIdentifier(dec.name) ||
			dec.name.text !== name ||
			!ts.isVariableDeclarationList(list) ||
			!(list.flags & ts.NodeFlags.Const) ||
			list.declarations.length !== 1 ||
			!ts.isVariableStatement(list.parent) ||
			list.parent.parent !== dec.getSourceFile()
		)
			return undefined;
		const symbol = canonical(checker, checker.getSymbolAtLocation(dec.name));
		const module = checker.getSymbolAtLocation(dec.getSourceFile());
		const exported = module && checker.getExportsOfModule(module).find(e => e.name === name);
		return symbol && exported && canonical(checker, exported) === symbol ? symbol : undefined;
	},
	/**
	 * Requires the configured conventional entry actually selected by Astro's actions-file search order.
	 *
	 * @param cfg Existing explicit framework export configuration.
	 * @param file Absolute path of the candidate registration consumer.
	 * @return Whether Astro selects this configured server entry.
	 */
	isServerEntry(cfg: HygieneCfg, file: string): boolean {
		const path = relative(cfg.root, file).split(sep).join('/');
		if (!/(?:^|\/)src\/actions(?:\/index)?\.(?:ts|mts|js|mjs)$/u.test(path) || !cfg.frameworkEntryExports?.[path]?.includes('server')) return false;
		const dir = basename(file).startsWith('index.') ? dirname(dirname(file)) : dirname(file);
		try {
			for (const e of ['actions.mjs', 'actions.js', 'actions.mts', 'actions.ts', 'actions/index.mjs', 'actions/index.js', 'actions/index.mts', 'actions/index.ts']) {
				const candidate = resolve(dir, e);
				if (statSync(candidate, { throwIfNoEntry: false })) return candidate === resolve(file);
			}
		} catch {
			// An inaccessible competing entry is not proven absent.
			return false;
		}
		return false;
	},
	/**
	 * Identifies an actual runtime import binding, excluding type-only imports and arbitrary member expressions.
	 *
	 * @param checker Type checker resolving the local binding identity.
	 * @param expr Identifier or namespace-member expression.
	 * @return Runtime import declaration when the binding is directly imported.
	 */
	importOf(checker: ts.TypeChecker, expr: ts.Expression): ts.ImportDeclaration | undefined {
		const member = ts.isPropertyAccessExpression(expr);
		const binding = member ? expr.expression : expr;
		if (!ts.isIdentifier(binding)) return undefined;
		const dec = checker.getSymbolAtLocation(binding)?.declarations?.[0];
		if (dec && member && ts.isNamespaceImport(dec) && !dec.parent.isTypeOnly && ts.isImportDeclaration(dec.parent.parent)) return dec.parent.parent;
		if (dec && !member && ts.isImportSpecifier(dec) && !dec.isTypeOnly && !dec.parent.parent.isTypeOnly && ts.isImportDeclaration(dec.parent.parent.parent)) return dec.parent.parent.parent;
		return undefined;
	},
	/**
	 * Confirms that an imported binding directly reaches its authored source module.
	 *
	 * @param checker Type checker resolving the import module symbol.
	 * @param imported Proven runtime import declaration.
	 * @param src Exact authored source file exporting the binding.
	 * @return Whether the module resolves directly to that source.
	 */
	importsSource(checker: ts.TypeChecker, imported: ts.ImportDeclaration, src: ts.SourceFile): boolean {
		return Boolean(checker.getSymbolAtLocation(imported.moduleSpecifier)?.declarations?.includes(src));
	},
	/**
	 * Requires the same installed Astro package's public virtual-module declaration in a project provenance check.
	 * Other ambient declarations may contribute static named properties, but must not replace or re-export the factory.
	 *
	 * @param checker Project-local type checker resolving the actual virtual module.
	 * @param imported Actual non-type import of the native virtual module.
	 * @param decs Proven installed runtime factory declarations.
	 * @return Whether the installed public module, without an alternate factory declaration, is present.
	 */
	hasInstalledAmbient(checker: ts.TypeChecker, imported: ts.ImportDeclaration, decs: readonly ts.Declaration[]): boolean {
		const packageRoots = new Set(
			decs.map(dec =>
				dec
					.getSourceFile()
					.fileName.replaceAll('\\', '/')
					.replace(/\/dist\/actions\/runtime\/server\.d\.ts$/u, ''),
			),
		);
		let installed = false;
		for (const dec of checker.getSymbolAtLocation(imported.moduleSpecifier)?.declarations ?? []) {
			const file = dec.getSourceFile().fileName.replaceAll('\\', '/');
			if (file.endsWith('/types/actions.d.ts') && packageRoots.has(file.slice(0, -'/types/actions.d.ts'.length))) {
				installed = true;
				continue;
			}
			if (!ts.isModuleDeclaration(dec) || !dec.body || !ts.isModuleBlock(dec.body)) return false;
			for (const s of dec.body.statements) {
				if (ts.isVariableStatement(s)) {
					if (s.declarationList.declarations.some(d => !ts.isIdentifier(d.name) || d.name.text === 'defineAction')) return false;
				} else if (ts.isExportDeclaration(s)) {
					if (!s.exportClause || !ts.isNamedExports(s.exportClause) || s.exportClause.elements.some(e => e.name.text === 'defineAction')) return false;
				} else return false;
			}
		}
		return installed;
	},
	/**
	 * Proves an action factory resolves to Astro's installed runtime declaration or a narrow synchronous wrapper.
	 * A wrapper can declare nested handlers, but must directly return another proven factory with no alternative statements.
	 *
	 * @param checker Type checker resolving native and wrapper factory symbols.
	 * @param node Potential action factory call.
	 * @param visited Previously resolved factory symbols to bound traversal and reject cycles.
	 * @param requireInstalledAmbient Require installed virtual-module provenance when recovering a production project binding.
	 * @param originalProgram Full analysis program used to confirm local wrapper source bytes during recovery.
	 * @return Whether this call is proven to return a native Astro action.
	 */
	isNativeFactory(checker: ts.TypeChecker, node: ts.Expression, visited = new Set<ts.Symbol>(), requireInstalledAmbient = false, originalProgram?: ts.Program): boolean {
		if (!ts.isCallExpression(node) || visited.size >= 6) return false;
		const expr = node.expression;
		if (!ts.isIdentifier(expr) && !ts.isPropertyAccessExpression(expr)) return false;
		const imported = astroActionNamespaceContract.importOf(checker, expr);
		if (ts.isPropertyAccessExpression(expr) && !imported) return false;
		const binding = checker.getSymbolAtLocation(ts.isPropertyAccessExpression(expr) ? expr.name : expr);
		const symbol = canonical(checker, binding);
		if (!symbol || visited.has(symbol)) return false;
		const decs = symbol.declarations ?? [];
		if (
			symbol.name === 'defineAction' &&
			decs.length > 0 &&
			imported &&
			ts.isStringLiteral(imported.moduleSpecifier) &&
			imported.moduleSpecifier.text === 'astro:actions' &&
			decs.every(
				dec =>
					ts.isFunctionDeclaration(dec) &&
					dec.getSourceFile().isDeclarationFile &&
					/(?:^|\/)node_modules\/astro\/dist\/actions\/runtime\/server\.d\.ts$/u.test(dec.getSourceFile().fileName.replaceAll('\\', '/')),
			)
		)
			return !requireInstalledAmbient || astroActionNamespaceContract.hasInstalledAmbient(checker, imported, decs);
		if (decs.length !== 1) return false;
		const dec = decs[0];
		if (!dec || !ts.isFunctionDeclaration(dec) || !dec.body || dec.asteriskToken || ts.getModifiers(dec)?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword)) return false;
		if (imported ? !astroActionNamespaceContract.importsSource(checker, imported, dec.getSourceFile()) : binding !== symbol) return false;
		if (originalProgram && originalProgram.getSourceFile(dec.getSourceFile().fileName)?.text !== dec.getSourceFile().text) return false;
		const statements = dec.body.statements;
		const last = statements.at(-1);
		if (!last || !ts.isReturnStatement(last) || !last.expression || !ts.isCallExpression(last.expression) || statements.slice(0, -1).some(s => !ts.isFunctionDeclaration(s))) return false;
		const next = new Set(visited);
		next.add(symbol);
		return astroActionNamespaceContract.isNativeFactory(checker, last.expression, next, requireInstalledAmbient, originalProgram);
	},
	/**
	 * Requires a nonempty tree of static unique own keys and exclusively native action leaves.
	 *
	 * @param checker Type checker resolving native action factory provenance.
	 * @param node Potential namespace expression.
	 * @param requireInstalledAmbient Require the installed public virtual module for project recovery.
	 * @param originalProgram Full analyzer program used to verify mirrored local wrapper source.
	 * @return Whether every leaf belongs to a proven native action factory.
	 */
	isNamespace(checker: ts.TypeChecker, node: ts.Expression, requireInstalledAmbient = false, originalProgram?: ts.Program): boolean {
		if (!ts.isObjectLiteralExpression(node)) return false;
		const props = astroActionNamespaceContract.staticProperties(node);
		if (!props?.length) return false;
		for (const prop of props) {
			if (ts.isObjectLiteralExpression(prop.initializer)) {
				if (!astroActionNamespaceContract.isNamespace(checker, prop.initializer, requireInstalledAmbient, originalProgram)) return false;
			} else if (!astroActionNamespaceContract.isNativeFactory(checker, prop.initializer, new Set<ts.Symbol>(), requireInstalledAmbient, originalProgram)) return false;
		}
		return true;
	},
	/**
	 * Identifies only statically shaped, nonempty action trees before any secondary project analysis.
	 *
	 * @param node Potential namespace expression.
	 * @return Whether every leaf is a call under an unambiguous own key.
	 */
	hasActionShape(node: ts.Expression): boolean {
		if (!ts.isObjectLiteralExpression(node)) return false;
		const props = astroActionNamespaceContract.staticProperties(node);
		if (!props?.length) return false;
		return props.every(prop => (ts.isObjectLiteralExpression(prop.initializer) ? astroActionNamespaceContract.hasActionShape(prop.initializer) : ts.isCallExpression(prop.initializer)));
	},
	/**
	 * Resolves the static registered server ancestor of a direct consumer.
	 *
	 * @param checker Type checker belonging to the relevant source graph.
	 * @param use Identifier consumed by the registry.
	 * @return Canonical exported server symbol, or undefined when the ancestor is ambiguous.
	 */
	serverFor(checker: ts.TypeChecker, use: ts.Identifier): ts.Symbol | undefined {
		let node: ts.Expression = use;
		while (ts.isPropertyAssignment(node.parent) && node.parent.initializer === node) {
			const object = node.parent.parent;
			if (!ts.isObjectLiteralExpression(object) || !astroActionNamespaceContract.staticProperties(object)) return undefined;
			node = object;
		}
		const root = node.parent;
		return ts.isVariableDeclaration(root) && root.initializer === node ? astroActionNamespaceContract.topLevelExport(checker, root, 'server') : undefined;
	},
	/**
	 * Opens the shared nearest authored TypeScript project only for additional runtime provenance.
	 * Never substitutes its roots, options or reference inventory for the repository-wide scanner.
	 * The analyzer's own compiler is used for symbol identity; this is not a project typecheck.
	 *
	 * @param cfg Existing scanner repository boundary.
	 * @param checker Full scanner checker, used to scope the secondary-program cache.
	 * @param file Exact namespace declaration source.
	 * @param consumer Exact configured registration source.
	 * @return A parsed project containing both authored roots, or undefined if not proven.
	 */
	projectFor(cfg: HygieneCfg, checker: ts.TypeChecker, file: string, consumer: string): ts.Program | undefined {
		const config = ts.findConfigFile(dirname(file), ts.sys.fileExists, 'tsconfig.json');
		if (!config || !resolve(config).startsWith(resolve(cfg.root) + sep) || config !== ts.findConfigFile(dirname(consumer), ts.sys.fileExists, 'tsconfig.json')) return undefined;
		let programs = astroActionNamespaceContract.projectPrograms.get(checker);
		if (!programs) {
			programs = new Map<string, ts.Program | null>();
			astroActionNamespaceContract.projectPrograms.set(checker, programs);
		}
		if (!programs.has(config)) {
			try {
				const raw = ts.readConfigFile(config, ts.sys.readFile);
				const parsed = raw.error ? undefined : ts.parseJsonConfigFileContent(raw.config, ts.sys, dirname(config), {}, config);
				programs.set(config, parsed && !parsed.errors.length ? ts.createProgram({ rootNames: parsed.fileNames, options: parsed.options, projectReferences: parsed.projectReferences }) : null);
			} catch {
				programs.set(config, null);
			}
		}
		const program = programs.get(config);
		if (!program) return undefined;
		const roots = program.getRootFileNames();
		return roots.includes(file) && roots.includes(consumer) ? program : undefined;
	},
	/**
	 * Locates the same identifier at the exact offsets in a byte-identical source file.
	 *
	 * @param node Current project AST subtree.
	 * @param src Byte-identical project source.
	 * @param start Original identifier start offset.
	 * @param end Original identifier end offset.
	 * @return Identifier at that exact source span, never one guessed by name.
	 */
	identifierAt(node: ts.Node, src: ts.SourceFile, start: number, end: number): ts.Identifier | undefined {
		if (ts.isIdentifier(node) && node.getStart(src) === start && node.getEnd() === end) return node;
		if (node.getFullStart() > start || node.getEnd() < end) return undefined;
		return ts.forEachChild(node, child => astroActionNamespaceContract.identifierAt(child, src, start, end));
	},
	/**
	 * Recovers native factory provenance when the broad scanner merges an unrelated ambient test declaration.
	 * Both mirrored authored sources and the imported registration symbol must be identical before this proof applies.
	 *
	 * @param cfg Existing scanner repository boundary and framework configuration.
	 * @param analyzer Full scanner checker, whose reference analysis remains authoritative.
	 * @param originalProgram Full scanner program containing the identical authored wrapper sources.
	 * @param candidate Exact exported candidate from that analysis.
	 * @param use Exact unique registered consumer from that analysis.
	 * @return Whether the genuine installed Astro factory is independently proven in its authored project.
	 */
	isProjectNamespace(cfg: HygieneCfg, analyzer: ts.TypeChecker, originalProgram: ts.Program, candidate: Candidate, use: Ref): boolean {
		const program = astroActionNamespaceContract.projectFor(cfg, analyzer, candidate.file, use.file);
		if (!program) return false;
		const src = program.getSourceFile(candidate.file);
		const consumer = program.getSourceFile(use.file);
		if (!src || !consumer || src.text !== candidate.source.text || consumer.text !== use.source.text) return false;
		const checker = program.getTypeChecker();
		const binding = astroActionNamespaceContract.identifierAt(src, src, candidate.name.getStart(candidate.source), candidate.name.getEnd());
		const ref = astroActionNamespaceContract.identifierAt(consumer, consumer, use.node.getStart(use.source), use.node.getEnd());
		if (!binding || !ref || !ts.isVariableDeclaration(binding.parent) || binding.parent.name !== binding || !binding.parent.initializer) return false;
		const symbol = astroActionNamespaceContract.topLevelExport(checker, binding.parent, candidate.name.text);
		const imported = astroActionNamespaceContract.importOf(checker, ref);
		return Boolean(
			symbol &&
			imported &&
			astroActionNamespaceContract.importsSource(checker, imported, src) &&
			canonical(checker, checker.getSymbolAtLocation(ref)) === symbol &&
			astroActionNamespaceContract.serverFor(checker, ref) &&
			astroActionNamespaceContract.isNamespace(checker, binding.parent.initializer, true, originalProgram),
		);
	},
	/**
	 * Confirms one genuine cross-module direct value registration beneath the selected server export.
	 * No arbitrary exported data, member use, mutable registry, spread or dynamic overwrite receives protection.
	 *
	 * @param cfg Existing explicit framework entry configuration.
	 * @param candidate Candidate exported namespace declaration.
	 * @param checker Type checker resolving the canonical binding identities.
	 * @param uses Resolved non-import consumer references of the candidate.
	 * @param refs All collected references used to reject ordinary runtime use of the server export.
	 * @param program Full analyzed program, unchanged by optional native provenance recovery.
	 * @return Whether the native framework registration boundary is statically proven.
	 */
	isRegistered(cfg: HygieneCfg, candidate: Candidate, checker: ts.TypeChecker, uses: Ref[], refs: Map<ts.Symbol, Ref[]>, program: ts.Program): boolean {
		if (candidate.kind !== 'variable' || uses.length !== 1 || !ts.isVariableStatement(candidate.statement)) return false;
		const dec = candidate.statement.declarationList.declarations[0];
		const use = uses[0];
		if (
			!dec?.initializer ||
			!use ||
			use.file === candidate.file ||
			astroActionNamespaceContract.topLevelExport(checker, dec, candidate.name.text) !== candidate.symbol ||
			!astroActionNamespaceContract.isServerEntry(cfg, use.file)
		)
			return false;
		const imported = astroActionNamespaceContract.importOf(checker, use.node);
		if (!imported || !astroActionNamespaceContract.importsSource(checker, imported, candidate.source) || canonical(checker, checker.getSymbolAtLocation(use.node)) !== candidate.symbol) return false;
		const server = astroActionNamespaceContract.serverFor(checker, use.node);
		if (!server || (refs.get(server) ?? []).some(r => !isImportNode(r.node) && !isExportSpecifierRef(r))) return false;
		return (
			astroActionNamespaceContract.isNamespace(checker, dec.initializer) ||
			(astroActionNamespaceContract.hasActionShape(dec.initializer) && astroActionNamespaceContract.isProjectNamespace(cfg, checker, program, candidate, use))
		);
	},
};

/**
 * Restricts registrations to typed parameters and native context creation.
 *
 * @param checker Checker resolving the receiver and factory.
 * @param node Direct registration receiver.
 * @param lib Verified Playwright Core declaration file.
 * @param allowFactory Permit one direct Browser.newContext call.
 * @return Whether the receiver has a supported origin and no observed writes.
 */
function isPlaywrightRegistrationReceiver(checker: ts.TypeChecker, node: ts.Identifier, lib: ts.SourceFile, allowFactory = true): boolean {
	const binding = checker.getSymbolAtLocation(node);
	if (!binding || binding.declarations?.length !== 1) return false;
	const dec = binding.valueDeclaration;
	if (!dec) return false;
	const src = node.getSourceFile();
	/**
	 * Detects writes to the binding or its members throughout this source.
	 *
	 * @param part Subtree to inspect.
	 * @return Whether a matching write exists.
	 */
	function written(part: ts.Node): boolean {
		if (ts.isIdentifier(part) && part.text === node.text && checker.getSymbolAtLocation(part) === binding && isWriteRef({ node: part, file: src.fileName, source: src })) return true;
		return ts.forEachChild(part, written) === true;
	}
	if (written(src)) return false;
	if (ts.isParameter(dec)) return !!dec.type && !dec.initializer;
	if (ts.isBindingElement(dec)) return !dec.initializer && ts.isObjectBindingPattern(dec.parent) && ts.isParameter(dec.parent.parent) && !!dec.parent.parent.type && !dec.parent.parent.initializer;
	if (
		!allowFactory ||
		!ts.isVariableDeclaration(dec) ||
		!ts.isVariableDeclarationList(dec.parent) ||
		!(dec.parent.flags & ts.NodeFlags.Const) ||
		!dec.initializer ||
		!ts.isAwaitExpression(dec.initializer)
	)
		return false;
	const factory = dec.initializer.expression;
	if (
		!ts.isCallExpression(factory) ||
		factory.questionDotToken ||
		!ts.isPropertyAccessExpression(factory.expression) ||
		factory.expression.questionDotToken ||
		factory.expression.name.text !== 'newContext' ||
		!ts.isIdentifier(factory.expression.expression)
	)
		return false;
	const signature = checker.getResolvedSignature(factory)?.declaration;
	return (
		!!signature &&
		ts.isMethodSignature(signature) &&
		signature.getSourceFile() === lib &&
		ts.isInterfaceDeclaration(signature.parent) &&
		signature.parent.name.text === 'Browser' &&
		checker.getTypeAtLocation(factory.expression.expression).getSymbol()?.declarations?.[0] === signature.parent &&
		isPlaywrightRegistrationReceiver(checker, factory.expression.expression, lib, false)
	);
}

/**
 * Checks direct callback slots against the native binding and its selected overload.
 *
 * @param program Program owning the default libraries.
 * @param checker Checker for the registration site.
 * @param use Sole reference to the documented function.
 * @return Whether a native API owns this callback.
 */
function isNativeRegistration(program: ts.Program, checker: ts.TypeChecker, use: Ref): boolean {
	const call = use.node.parent;
	if (!ts.isNewExpression(call) && !ts.isCallExpression(call)) return false;
	if ((ts.isCallExpression(call) && call.questionDotToken) || !call.arguments || call.arguments.some(ts.isSpreadElement)) return false;
	const tgt = call.expression;
	if (ts.isCallExpression(call) && ts.isIdentifier(tgt) && tgt.text === 'createServer') {
		if (call.typeArguments || call.arguments.length !== 1 || call.arguments[0] !== use.node) return false;
		const alias = checker.getSymbolAtLocation(tgt);
		const spec = alias?.declarations?.[0];
		if (!alias || !(alias.flags & ts.SymbolFlags.Alias) || alias.declarations?.length !== 1 || !spec || !ts.isImportSpecifier(spec) || spec.propertyName || spec.isTypeOnly) return false;
		const clause = spec.parent.parent;
		const imp = clause.parent;
		if (clause.isTypeOnly || !ts.isImportDeclaration(imp) || !ts.isStringLiteral(imp.moduleSpecifier) || imp.moduleSpecifier.text !== 'node:http' || imp.attributes) return false;
		const mod = checker.getSymbolAtLocation(imp.moduleSpecifier);
		const selected = checker.getResolvedSignature(call)?.declaration;
		if (!selected || !ts.isFunctionDeclaration(selected) || !ts.isModuleBlock(selected.parent) || mod?.declarations?.length !== 1 || mod.declarations[0] !== selected.parent.parent) return false;
		const binding = checker.getAliasedSymbol(alias);
		const lib = selected.getSourceFile();
		if (!binding.declarations?.includes(selected) || binding.declarations.some(d => d.getSourceFile() !== lib) || !program.isSourceFileFromExternalLibrary(lib)) return false;
		// Trust only the analyzer's installed Node declarations. A consumer's ambient module can reuse the genuine overload.
		try {
			if (lib.fileName !== join(dirname(createRequire(import.meta.url).resolve('@types/node/package.json')), 'http.d.ts')) return false;
		} catch {
			return false;
		}
		const slot = selected.parameters[0]?.type;
		if (selected.parameters.length !== 1 || !slot || !ts.isTypeReferenceNode(slot) || !ts.isIdentifier(slot.typeName) || slot.typeName.text !== 'RequestListener') return false;
		const listener = checker.getSymbolAtLocation(slot.typeName);
		if (listener?.declarations?.length !== 1 || listener.declarations[0]?.getSourceFile() !== lib) return false;
		const callback = checker.getTypeAtLocation(use.node);
		const expected = checker.getContextualType(use.node);
		const signatures = callback.getCallSignatures();
		if (!expected || expected.aliasSymbol !== listener || signatures.length !== 1 || !checker.isTypeAssignableTo(callback, expected)) return false;
		if (
			signatures[0]!.parameters.some(p => {
				const pt = checker.getTypeOfSymbolAtLocation(p, use.node);
				return Boolean(pt.flags & ts.TypeFlags.Any) || (checker.isArrayType(pt) && checker.getTypeArguments(pt as ts.TypeReference).some(t => Boolean(t.flags & ts.TypeFlags.Any)));
			})
		) {
			const decl = checker.getSymbolAtLocation(use.node)?.valueDeclaration;
			if (!decl || !ts.isFunctionDeclaration(decl)) return false;
			const src = decl.getSourceFile();
			if (!['.js', '.mjs', '.cjs'].includes(src.fileName.slice(src.fileName.lastIndexOf('.')))) return false;
			if (
				decl.parameters.length !== 2 ||
				decl.parameters.some(p => !ts.isIdentifier(p.name) || p.type || p.questionToken || p.dotDotDotToken || p.initializer || ts.getJSDocParameterTags(p).some(t => Boolean(t.typeExpression))) ||
				ts.getJSDocType(decl)
			)
				return false;
		}
		const src = call.getSourceFile();
		return !program.getSyntacticDiagnostics(src).length && !program.getSemanticDiagnostics(src).length;
	}
	if (ts.isCallExpression(call) && ts.isPropertyAccessExpression(tgt) && tgt.name.text === 'finally') {
		if (tgt.questionDotToken || call.typeArguments || call.arguments.length !== 1 || call.arguments[0] !== use.node) return false;
		const resolved = tgt.expression;
		if (!ts.isCallExpression(resolved) || resolved.questionDotToken || resolved.typeArguments || resolved.arguments.length !== 1 || resolved.arguments.some(ts.isSpreadElement)) return false;
		const member = resolved.expression;
		if (!ts.isPropertyAccessExpression(member) || member.questionDotToken || member.name.text !== 'resolve' || !ts.isIdentifier(member.expression) || member.expression.text !== 'Promise')
			return false;
		const promise = checker.getSymbolAtLocation(member.expression);
		const binding = promise?.valueDeclaration;
		if (!binding || !ts.isVariableDeclaration(binding) || promise?.declarations?.filter(ts.isVariableDeclaration).length !== 1) return false;
		const lib = binding.getSourceFile();
		if (!program.isSourceFileDefaultLibrary(lib) || basename(lib.fileName) !== 'lib.es2015.promise.d.ts' || !ts.isSourceFile(binding.parent.parent.parent)) return false;
		const resolver = checker.getResolvedSignature(resolved)?.declaration;
		if (!resolver || !ts.isMethodSignature(resolver) || resolver.getSourceFile() !== lib || !ts.isInterfaceDeclaration(resolver.parent) || resolver.parent.name.text !== 'PromiseConstructor')
			return false;
		const finalizer = checker.getResolvedSignature(call)?.declaration;
		if (!finalizer || !ts.isMethodSignature(finalizer) || !ts.isInterfaceDeclaration(finalizer.parent) || finalizer.parent.name.text !== 'Promise') return false;
		const finalizerLib = finalizer.getSourceFile();
		if (!program.isSourceFileDefaultLibrary(finalizerLib) || basename(finalizerLib.fileName) !== 'lib.es2018.promise.d.ts' || finalizer.parameters.length !== 1) return false;
		return checker.isTypeAssignableTo(checker.getTypeAtLocation(use.node), checker.getTypeAtLocation(finalizer.parameters[0]!));
	}
	const receiver = ts.isPropertyAccessExpression(tgt) ? tgt.expression : tgt;
	if (!ts.isIdentifier(receiver) || !['MutationObserver', 'ResizeObserver', 'window', 'document'].includes(receiver.text)) return false;
	const symbol = checker.getSymbolAtLocation(receiver);
	if (!symbol || symbol.flags & ts.SymbolFlags.Alias) return false;
	const globals = symbol.declarations?.filter(ts.isVariableDeclaration);
	if (globals?.length !== 1 || globals[0] !== symbol.valueDeclaration) return false;
	const binding = globals[0]!;
	const lib = binding.getSourceFile();
	if (!program.isSourceFileDefaultLibrary(lib) || basename(lib.fileName) !== 'lib.dom.d.ts' || !ts.isSourceFile(binding.parent.parent.parent)) return false;
	const signature = checker.getResolvedSignature(call)?.declaration;
	if (!signature || signature.getSourceFile() !== lib) return false;
	if (ts.isNewExpression(call))
		return (
			(receiver.text === 'MutationObserver' ||
				(receiver.text === 'ResizeObserver' &&
					!call.typeArguments &&
					signature.parameters.length === 1 &&
					checker.isTypeAssignableTo(checker.getTypeAtLocation(use.node), checker.getTypeAtLocation(signature.parameters[0]!)))) &&
			tgt === receiver &&
			call.arguments.length === 1 &&
			call.arguments[0] === use.node &&
			ts.isConstructSignatureDeclaration(signature) &&
			signature.parent === binding.type
		);
	if (
		!ts.isPropertyAccessExpression(tgt) ||
		tgt.questionDotToken ||
		!ts.isMethodSignature(signature) ||
		!ts.isInterfaceDeclaration(signature.parent) ||
		!ts.isIdentifier(signature.name) ||
		signature.name.text !== tgt.name.text
	)
		return false;
	const owner = signature.parent.name.text;
	if (receiver.text === 'window') return owner === 'WindowOrWorkerGlobalScope' && tgt.name.text === 'setTimeout' && call.arguments[0] === use.node;
	return receiver.text === 'document' && (owner === 'Document' || owner === 'EventTarget') && tgt.name.text === 'addEventListener' && call.arguments.length <= 3 && call.arguments[1] === use.node;
}

/**
 * Classifies single-use declarations using an existing TypeScript analysis.
 *
 * @param cfg hygiene configuration defining the source scope.
 * @param checker TypeScript checker belonging to the program.
 * @param candidates Declarations eligible for single-use classification.
 * @param refs Resolved references for each declaration symbol.
 * @param astroConsumers Framework references discovered from Astro files.
 * @param program TypeScript program used for declaration and reference analysis.
 *
 * @return Single-use recommendations with their locations and safety decisions.
 */
function findingsFromAnalysis(cfg: HygieneCfg, checker: ts.TypeChecker, candidates: Candidate[], refs: Map<ts.Symbol, Ref[]>, astroConsumers: Set<string>, program: ts.Program): SingleUseFinding[] {
	const findings: SingleUseFinding[] = [];
	const { directives, byCandidate } = singleUseIgnoreDirectives(cfg, program.getSourceFiles(), candidates);
	const usedDirectives = new Set<SingleUseIgnoreDirective>();
	reportProgress('Single-use classification:', 0, candidates.length);
	candidateLoop: for (const [candidateIdx, c] of candidates.entries()) {
		reportProgress('Single-use classification:', candidateIdx + 1, candidates.length);
		const directive = byCandidate.get(`${c.file}:${c.name.getStart(c.source)}`);
		const uses = c.kind === 'type' || c.kind === 'interface' ? typeRefs(c, refs) : (refs.get(c.symbol) ?? []).filter(r => !isImportNode(r.node) && !isExportSpecifierRef(r));
		const publicContract = isCfgdPublicContract(cfg, c, checker) || isPackageEntryExport(cfg, c, checker, program) || astroActionNamespaceContract.isRegistered(cfg, c, checker, uses, refs, program);
		if (uses.length === 0 && c.kind === 'function' && !publicContract && hasAstroDefaultConsumer(c, astroConsumers, checker)) {
			if (directive?.reason) {
				usedDirectives.add(directive);
				continue;
			}
			findings.push({
				file: relative(cfg.root, c.file),
				line: c.source.getLineAndCharacterOfPosition(c.name.getStart(c.source)).line + 1,
				name: c.name.text,
				decision: 'REVIEW',
				autofixable: false,
				reason: 'function has one Astro framework consumer through its module export; preserve the component declaration and identity',
				agentAction: 'Keep the function component named in its module because Astro renders it as a component boundary; verify any unused surrounding declarations separately.',
			});
			continue;
		}
		// A package-local scan can have one consumer while the repository scan sees more.
		// Keep that declaration's specific, reasoned marker valid when another source file consumes its exported boundary.
		if (directive?.reason && uses.some(u => u.file !== c.file) && (uses.length > 1 || publicContract)) usedDirectives.add(directive);
		// A package-only scan also misses consumers outside its sole source root. The
		// repository scan validates the same exported declaration against those consumers.
		if (
			directive?.reason &&
			uses.length === 0 &&
			cfg.sourceRoots.length === 1 &&
			(cfg.includeRoots?.length ?? 0) === 0 &&
			resolve(cfg.root, cfg.sourceRoots[0]!) !== cfg.root &&
			isModuleExport(c, checker)
		)
			usedDirectives.add(directive);
		if (publicContract || isEagerGlobBinding(c)) continue;
		if (uses.length !== 1) continue;
		const use = uses[0]!;
		if (isRuntimeRepeatedRef(c, use, checker)) continue;
		if (!inSingleUseScope(cfg, use.file)) continue;
		if (isRequiredLifecycleVal(c, use)) continue;
		// The documentation rule explicitly forbids inline callbacks. Preserve a direct
		// named registration body only when the runner binding resolves to its import.
		if (cfg.documentation?.required?.noInlineFunctions === true && c.kind === 'function' && c.file === use.file) {
			const call = use.node.parent;
			if (c.symbol.declarations?.length === 1 && checker.getSymbolAtLocation(use.node) === c.symbol && hasMeaningfulLeadingTSDoc(c) && isNativeRegistration(program, checker, use)) continue;
			// Playwright owns listener and route lifetimes. Require the actual exported
			// interface, its selected overload and the exact second argument.
			if (
				ts.isCallExpression(call) &&
				!call.questionDotToken &&
				call.arguments.length === 2 &&
				call.arguments[1] === use.node &&
				ts.isPropertyAccessExpression(call.expression) &&
				!call.expression.questionDotToken &&
				ts.isIdentifier(call.expression.expression) &&
				(call.expression.name.text === 'on' || call.expression.name.text === 'route') &&
				c.symbol.declarations?.length === 1 &&
				checker.getSymbolAtLocation(use.node) === c.symbol &&
				hasMeaningfulLeadingTSDoc(c)
			) {
				const signature = checker.getResolvedSignature(call)?.declaration;
				const receiver = checker.getTypeAtLocation(call.expression.expression).getSymbol();
				if (
					signature &&
					ts.isMethodSignature(signature) &&
					ts.isIdentifier(signature.name) &&
					signature.name.text === call.expression.name.text &&
					ts.isInterfaceDeclaration(signature.parent) &&
					receiver?.declarations?.length === 1 &&
					receiver.declarations[0] === signature.parent &&
					(receiver.name === 'Page' || receiver.name === 'BrowserContext') &&
					signature.parameters.length >= 2
				) {
					const lib = signature.getSourceFile();
					const first = call.arguments[0]!;
					const eventType = signature.parameters[0]?.type;
					const callbackType = signature.parameters[1]?.type;
					if (
						program.isSourceFileFromExternalLibrary(lib) &&
						PLAYWRIGHT_CORE_DEC_REGEX.test(lib.fileName.replaceAll('\\', '/')) &&
						!ts.isSpreadElement(first) &&
						callbackType &&
						checker.isTypeAssignableTo(checker.getTypeAtLocation(use.node), checker.getTypeFromTypeNode(callbackType)) &&
						(signature.name.text === 'route'
							? ts.isStringLiteral(first)
							: eventType && ts.isLiteralTypeNode(eventType) && ts.isStringLiteral(eventType.literal) && ts.isStringLiteral(first) && first.text === eventType.literal.text)
					) {
						const pkg = dirname(dirname(lib.fileName));
						const entry = program.getSourceFile(join(pkg, 'index.d.ts'));
						const api = entry && checker.getSymbolAtLocation(entry);
						if (
							api &&
							checker.getExportsOfModule(api).includes(receiver) &&
							isPlaywrightRegistrationReceiver(checker, call.expression.expression, lib) &&
							statSync(join(pkg, 'index.js'), { throwIfNoEntry: false })?.isFile()
						) {
							try {
								const meta = JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8'));
								if (meta.name === 'playwright-core' && meta.exports?.['.']?.types === './index.d.ts') continue;
							} catch {
								// Missing or invalid package metadata cannot establish ownership.
							}
						}
					}
				}
			}
			// Browser serialization callbacks are an explicit execution boundary.
			// Require the actual Playwright Core receiver AND method declarations,
			// not a local evaluate-like method, a wrapper, or an unresolved callable.
			if (ts.isCallExpression(call) && call.arguments[0] === use.node && ts.isPropertyAccessExpression(call.expression)) {
				const method = call.expression.name.text;
				if (method === 'evaluate' || method === 'evaluateAll' || method === 'waitForFunction') {
					const signature = checker.getResolvedSignature(call)?.declaration;
					const receiver = checker.getTypeAtLocation(call.expression.expression).getSymbol()?.declarations?.[0];
					if (
						signature &&
						ts.isMethodSignature(signature) &&
						ts.isIdentifier(signature.name) &&
						signature.name.text === method &&
						ts.isInterfaceDeclaration(signature.parent) &&
						receiver &&
						ts.isInterfaceDeclaration(receiver) &&
						receiver === signature.parent &&
						['Page', 'Locator', 'Frame', 'ElementHandle'].includes(receiver.name.text) &&
						PLAYWRIGHT_CORE_DEC_REGEX.test(signature.getSourceFile().fileName.replaceAll('\\', '/'))
					)
						continue;
				}
			}
			// Effect bodies are framework lifecycle registrations, not ordinary
			// function calls. Keep only the first argument of an actual React effect.
			if (ts.isCallExpression(call) && call.arguments.length >= 1 && call.arguments.length <= 2 && call.arguments[0] === use.node) {
				const effectMember = ts.isPropertyAccessExpression(call.expression) ? call.expression.name.text : undefined;
				const effectBinding = ts.isPropertyAccessExpression(call.expression) ? call.expression.expression : call.expression;
				if (ts.isIdentifier(effectBinding)) {
					const effectImport = checker.getSymbolAtLocation(effectBinding)?.declarations?.[0];
					if (effectImport && (ts.isImportSpecifier(effectImport) || ts.isNamespaceImport(effectImport) || ts.isImportClause(effectImport))) {
						const clause = ts.isImportSpecifier(effectImport) ? effectImport.parent.parent : ts.isNamespaceImport(effectImport) ? effectImport.parent : effectImport;
						const src = clause.parent.moduleSpecifier;
						const effectName =
							ts.isImportSpecifier(effectImport) && !effectImport.isTypeOnly && effectMember === undefined ? (effectImport.propertyName?.text ?? effectImport.name.text) : effectMember;
						if (
							!clause.isTypeOnly &&
							ts.isStringLiteral(src) &&
							src.text === 'react' &&
							(effectName === 'useEffect' || effectName === 'useLayoutEffect' || effectName === 'useInsertionEffect') &&
							(ts.isImportSpecifier(effectImport) ? !effectImport.isTypeOnly && effectMember === undefined : effectMember !== undefined)
						)
							continue;
					}
				}
			}
			if (ts.isCallExpression(call) && call.arguments.length >= 2 && call.arguments.length <= 3 && call.arguments[call.arguments.length - 1] === use.node) {
				const member = ts.isPropertyAccessExpression(call.expression) ? call.expression.name.text : undefined;
				const binding = ts.isPropertyAccessExpression(call.expression) ? call.expression.expression : call.expression;
				if ((member === undefined || member === 'describe') && hasPlaywrightTestOrigin(checker, binding)) continue;
				if (ts.isIdentifier(binding)) {
					const importBinding = checker.getSymbolAtLocation(binding)?.declarations?.[0];
					if (importBinding && (ts.isImportSpecifier(importBinding) || ts.isNamespaceImport(importBinding) || ts.isImportClause(importBinding))) {
						const clause = ts.isImportSpecifier(importBinding) ? importBinding.parent.parent : ts.isNamespaceImport(importBinding) ? importBinding.parent : importBinding;
						const src = clause.parent.moduleSpecifier;
						if (!clause.isTypeOnly && ts.isStringLiteral(src) && (src.text === 'node:test' || src.text === '@playwright/test' || src.text === 'playwright/test')) {
							const imported = ts.isImportSpecifier(importBinding) ? (importBinding.propertyName?.text ?? importBinding.name.text) : undefined;
							if (
								(ts.isNamespaceImport(importBinding) && (member === 'test' || (member === 'describe' && src.text === 'node:test'))) ||
								(ts.isImportClause(importBinding) && src.text === 'node:test' && (member === undefined || member === 'describe')) ||
								(ts.isImportSpecifier(importBinding) &&
									!importBinding.isTypeOnly &&
									(imported === 'test' ? member === undefined || member === 'describe' : imported === 'describe' && src.text === 'node:test' && member === undefined))
							)
								continue;
						}
					}
				}
			}
		}
		if (c.kind === 'variable' && ts.isVariableStatement(c.statement)) {
			const init = c.statement.declarationList.declarations[0]?.initializer;
			if (init && ts.isPropertyAccessExpression(init) && init.name.text === 'value' && ts.isPropertyAccessExpression(init.expression) && init.expression.name.text === 'currentTarget') {
				for (let node: ts.Node | undefined = use.node; node && node !== c.statement; node = node.parent) {
					if (ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node)) continue candidateLoop;
				}
			}
		}
		if (directive?.reason) {
			usedDirectives.add(directive);
			continue;
		}
		let reason = '';
		let canInline = true;
		if (c.kind === 'function') {
			canInline = false;
			reason = 'inlining a function can change its identity, closure, stack, or component behavior';
		} else if (c.kind === 'variable') {
			canInline = initSafeToInline(c, checker, use);
			reason = canInline
				? 'single-use initializer can move to its first in-scope consumer without changing evaluation order or receiver behavior'
				: 'inlining is not proven to preserve evaluation order, async context, receiver behavior, or declaration boundaries';
		} else reason = `${c.kind} declaration has one in-scope consumer`;
		if (hasAstroConsumer(c, astroConsumers, checker)) continue;
		if (c.kind === 'function') [canInline, reason] = [false, 'inlining a function can change its identity, closure, stack, or component behavior'];
		else if (c.kind === 'variable' && c.file !== use.file && !crossFileVariableSafe(c)) [canInline, reason] = [false, 'cross-file initializer depends on module-local values'];
		else if ((c.kind === 'type' || c.kind === 'interface') && !crossFileTypeSafe(c, use, checker)) [canInline, reason] = [false, 'type depends on declarations that are not available at the consumer'];
		else if ((c.kind === 'type' || c.kind === 'interface') && containsExplicitAny(c)) [canInline, reason] = [false, 'inlining would introduce explicit any'];
		else if (c.kind === 'variable' && containsAwait(c) && !initSafeToInline(c, checker, use)) [canInline, reason] = [false, 'inlining would move await into another evaluation context'];
		else if (c.kind === 'variable' && !initSafeToInline(c, checker, use)) [canInline, reason] = [false, 'inlining could change evaluation timing, hook order, or side effects'];
		else if (c.kind === 'variable' && isStateRestorationRef(use)) [canInline, reason] = [false, 'inlining would discard a saved value needed to restore mutable state'];
		else if (c.kind === 'variable' && isWriteRef(use)) [canInline, reason] = [false, 'the sole reference is a write target'];
		else if (c.kind === 'variable' && (ts.isJsxOpeningElement(use.node.parent) || ts.isJsxSelfClosingElement(use.node.parent)))
			[canInline, reason] = [false, 'this is a standalone JSX component; keep its component identity and declaration boundary, or export it from its definition if it is a module-level component'];
		else if (hasImportedTypeAnnotation(c, checker)) [canInline, reason] = [false, 'inlining would remove a required imported type annotation'];
		else if (hasCallSensitiveTypeAnnotation(c, checker, use)) [canInline, reason] = [false, 'inlining could change overload or generic call resolution'];
		if (hasMeaningfulLeadingTSDoc(c)) {
			canInline = false;
			reason = 'attached TSDoc is authored documentation and requires agent review before changing its declaration boundary';
		}
		if (hasGenSrcHeader(c.source.text) || hasGenSrcHeader(use.source.text)) {
			canInline = false;
			reason = 'declaration or consumer is in generated source and must be corrected in its generator';
		} else if (isModuleExport(c, checker) && !isExclusiveDefaultExport(c, checker, use)) {
			canInline = false;
			reason = 'declaration is exported from its module and may be part of an external contract';
		}
		const decision: SingleUseFinding['decision'] = canInline ? 'INLINE' : 'REVIEW';
		const rejectedReason = rejectedInlineCandidates.get(`${c.file}:${c.name.text}`);
		findings.push({
			file: relative(cfg.root, c.file),
			line: c.source.getLineAndCharacterOfPosition(c.name.getStart(c.source)).line + 1,
			name: c.name.text,
			decision: rejectedReason ? 'REVIEW' : decision,
			autofixable: !rejectedReason && decision === 'INLINE',
			reason: rejectedReason ?? reason,
			agentAction: (() => {
				const actionReason = rejectedReason ?? reason;
				if (!rejectedReason && canInline) return 'Run the canonical dead-code autofix, then verify the inlined type/value remains equivalent and rerun the affected test or typecheck.';
				if (actionReason.includes('generated source')) return 'Update the schema, query, or generator that owns this declaration; do not edit generated output directly.';
				if (actionReason.includes('external contract'))
					return 'Keep this exported declaration in its declaring module while it has external consumers; if you change that API boundary, preserve module-local dependencies and package documentation.';
				if (c.kind === 'function') {
					if (c.file !== use.file)
						return 'Keep the helper in its declaring module unless its module-local dependencies move with it; if you restructure that boundary, preserve closure capture, recursion, async behavior, and the caller contract.';
					return ts.isJsxOpeningElement(use.node.parent) || ts.isJsxSelfClosingElement(use.node.parent)
						? 'Inline this component at its only JSX use only if React component identity, local state, hooks, effects, and render behavior remain unchanged. Otherwise retain it only for a concrete semantic boundary and verify with a focused render test.'
						: 'Inline this helper at its sole call only if closure capture, recursion, `this`, async boundaries, stack-sensitive behavior, and evaluation order remain unchanged. Otherwise retain it only for a concrete semantic boundary and run its focused test.';
				}
				if (c.kind === 'type' || c.kind === 'interface')
					return 'Inline this declaration at its sole type use only if generic arguments, imported names, and inferred specificity remain equivalent. Otherwise retain the separate type only when its name is materially useful, and verify with typecheck.';
				if (actionReason.includes('cross-file initializer'))
					return 'Keep the value in its declaring module unless its module-local dependencies move with it; if you restructure that boundary, verify initialization order and the consumer behavior.';
				if (actionReason.includes('move await'))
					return 'Keep the await at its current async boundary. Only inline after a deliberate async refactor that preserves sequencing, rejection handling, and the caller contract.';
				if (actionReason.includes('write target'))
					return 'Keep the binding because its only use is a write target. Do not substitute its initializer unless the same writable location and mutation semantics are preserved.';
				if (actionReason.includes('imported type annotation'))
					return 'Keep the binding and its imported type annotation together; only inline after preserving the annotation and confirming the affected typecheck.';
				if (actionReason.includes('explicit any')) return 'Keep the named type boundary unless it can be inlined without introducing explicit any; verify the consumer with typecheck.';
				return `Inline the initializer at its sole use only if ${/\.(?:tsx|jsx)$/.test(c.source.fileName) ? 'evaluation order and timing, closure capture, identity, writes, React hook order, and observable effects' : 'evaluation order and timing, closure capture, identity, writes, and observable effects'} remain unchanged. Otherwise retain the binding for the concrete semantic reason reported above and verify the focused behavior.`;
			})(),
		});
	}
	for (const directive of directives) if (!usedDirectives.has(directive)) findings.push(singleUseDirectiveFinding(cfg, directive));
	return findings;
}

/**
 * Reports declarations that have exactly one in-scope consumer.
 *
 * @param cfg hygiene configuration defining the source scope.
 *
 * @return Single-use recommendations with their locations and safety decisions.
 */
export function singleUseFindings(cfg: HygieneCfg): SingleUseFinding[] {
	const program = programFor(cfg);
	const checker = program.getTypeChecker();
	const { candidates, references: refs } = collect(cfg, program, checker);
	return [...findingsFromAnalysis(cfg, checker, candidates, refs, astroConsumersFor(cfg, program), program), ...singleUseComponentFindings(cfg), ...singleUseCssClassFindings(cfg)];
}

// hygiene-ignore single-use -- Keep the authored CSS scan separate from TypeScript and component analysis because it has a distinct input model and recommendation.
/**
 * Finds authored CSS classes that have exactly one static class-attribute use.
 *
 * @param cfg Hygiene configuration defining source roots and skipped directories.
 *
 * @return Review findings for CSS classes with one source use.
 */
function singleUseCssClassFindings(cfg: HygieneCfg): SingleUseFinding[] {
	const isIncluded = (file: string): boolean =>
		!(cfg.singleUse?.skippedDirectories ?? []).some(dir => {
			const skipped = resolve(cfg.root, dir.replaceAll('\\', '/'));
			return file === skipped || file.startsWith(`${skipped}${sep}`);
		});
	const cssFiles = srcFiles({ ...cfg, extensions: ['.css'] }).filter(isIncluded);
	const codeFiles = srcFiles({
		...cfg,
		extensions: ['.astro', '.html', '.js', '.jsx', '.mjs', '.tsx'],
	}).filter(isIncluded);
	const classUses = new Map<string, number>();
	for (const file of codeFiles) {
		const text = readFileSync(file, 'utf8');
		const classAttrs = /\bclass(?:Name)?\s*=\s*(?:"([^"]*)"|'([^']*)'|`([^`$]*)`)/gu;
		for (const match of text.matchAll(classAttrs)) {
			for (const name of (match[1] ?? match[2] ?? match[3] ?? '').split(WHITESPACE_REGEX).filter(Boolean)) {
				classUses.set(name, (classUses.get(name) ?? 0) + 1);
			}
		}
		for (const match of text.matchAll(/\bclass(?:Name)?\s*=\s*\{\s*`([^`]*)`\s*\}/gu)) {
			for (const name of match[1]!
				.replace(/\$\{[^}]*\}/gu, ' ')
				.split(WHITESPACE_REGEX)
				.filter(Boolean))
				classUses.set(name, (classUses.get(name) ?? 0) + 1);
		}
		for (const match of text.matchAll(/\bclass(?:Name)?\s*=\s*\{([^{}'"`]*)['"]([^'"]*)['"]([^{}]*)\}/gu)) {
			for (const name of match[2]!.split(WHITESPACE_REGEX).filter(Boolean)) classUses.set(name, (classUses.get(name) ?? 0) + 1);
		}
	}
	const findings: SingleUseFinding[] = [];
	for (const file of cssFiles) {
		const text = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//gu, match => match.replace(/[^\n]/gu, ' '));
		const seen = new Set<string>();
		for (const match of text.matchAll(/\.(-?[_a-zA-Z]+[_a-zA-Z0-9-]*)/gu)) {
			const name = match[1];
			if (!name || seen.has(name) || classUses.get(name) !== 1) continue;
			seen.add(name);
			findings.push({
				file: relative(cfg.root, file),
				line: text.slice(0, match.index ?? 0).split('\n').length,
				name,
				decision: 'REVIEW',
				autofixable: false,
				reason: 'CSS class has exactly one static class-attribute use',
				agentAction: "Move this class's styles to Tailwind classes on its element or component, then remove the class and its CSS rules if no consumers remain.",
			});
		}
	}
	return findings;
}

// hygiene-ignore single-use -- Keep component import-graph analysis separate because it uses a different consumer boundary than declaration references.
/**
 * Finds local UI component modules that have exactly one importing consumer.
 *
 * @param cfg Hygiene configuration defining the source roots.
 *
 * @return Review findings for one-consumer component modules.
 */
function singleUseComponentFindings(cfg: HygieneCfg): SingleUseFinding[] {
	const exts = ['.astro', '.jsx', '.tsx'];
	const files = srcFiles({ ...cfg, extensions: exts });
	const componentFiles = new Set(files.filter(f => f.split(sep).includes('_components') && ASTRO_JSX_TSX_U_REGEX.test(f)));
	const consumers = new Map<string, Set<string>>();
	const componentIgnore = /hygiene-ignore\s+component-single-use\s+--\s+\S/u;
	const resComponent = (importer: string, specifier: string): string | undefined => {
		if (!specifier.startsWith('.')) return undefined;
		const base = resolve(dirname(importer), specifier);
		return [base, ...exts.map(ext => `${base}${ext}`), ...exts.map(ext => join(base, `index${ext}`))].map(f => normalize(f)).find(f => componentFiles.has(f));
	};
	const addConsumer = (component: string, consumer: string): void => {
		const componentConsumers = consumers.get(component) ?? new Set<string>();
		componentConsumers.add(consumer);
		consumers.set(component, componentConsumers);
	};
	for (const file of files) {
		const raw = readFileSync(file, 'utf8');
		const frontmatter = /^---\s*\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(raw);
		const parsed = ts.createSourceFile(file, frontmatter?.[1] ?? raw, ts.ScriptTarget.Latest, true, file.endsWith('.jsx') ? ts.ScriptKind.JSX : ts.ScriptKind.TSX);
		const markup = frontmatter ? raw.slice(frontmatter[0].length) : '';
		for (const statement of parsed.statements) {
			if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) || !statement.importClause) continue;
			const component = resComponent(file, statement.moduleSpecifier.text);
			if (!component) continue;
			const clause = statement.importClause;
			const bindings = [clause.name, ...(clause.namedBindings && ts.isNamedImports(clause.namedBindings) ? clause.namedBindings.elements.map(e => e.name) : [])].filter((n): n is ts.Identifier =>
				Boolean(n),
			);
			if (bindings.some(n => new RegExp(`<\\s*${n.text}\\b`, 'u').test(markup))) addConsumer(component, file);
			else if (!frontmatter) {
				let referenced = false;
				const visit = (node: ts.Node): void => {
					if (node !== statement && ts.isIdentifier(node) && bindings.some(n => n.text === node.text)) referenced = true;
					if (!referenced) ts.forEachChild(node, visit);
				};
				visit(parsed);
				if (referenced) addConsumer(component, file);
			}
		}
	}
	return [...componentFiles]
		.filter(f => consumers.get(f)?.size === 1 && !componentIgnore.test(readFileSync(f, 'utf8')))
		.sort((l, r) => l.localeCompare(r))
		.map(f => {
			return {
				file: relative(cfg.root, f),
				line: 1,
				name: basename(f).replace(ASTRO_JSX_TSX_U_REGEX, ''),
				decision: 'REVIEW',
				autofixable: false,
				reason: 'local component module has one importing consumer; inline a small wrapper unless it protects a concrete state, behavior, or domain boundary',
				agentAction:
					'Inline a one-use wrapper at its consumer. Retain this module only for a concrete component boundary, and add a reasoned hygiene-ignore component-single-use directive when that boundary is deliberate.',
			};
		});
}

/**
 * Expands a property or namespace access when the declaration is its right-hand identifier.
 *
 * @param node Identifier reference whose surrounding access expression is expanded.
 *
 * @return Largest qualified/property access expression containing the identifier.
 */
function refTgt(node: ts.Identifier): ts.Node {
	let tgt: ts.Node = node;
	while (tgt.parent && ((ts.isQualifiedName(tgt.parent) && tgt.parent.right === tgt) || (ts.isPropertyAccessExpression(tgt.parent) && tgt.parent.name === tgt))) tgt = tgt.parent;
	if (tgt.parent && ((ts.isTypeReferenceNode(tgt.parent) && tgt.parent.typeName === tgt) || (ts.isExpressionWithTypeArguments(tgt.parent) && tgt.parent.expression === tgt))) tgt = tgt.parent;
	return tgt;
}

/**
 * Substitutes generic arguments into an inlined type declaration.
 *
 * @param dec Type declaration supplying the generic parameters.
 * @param ref Consumer type reference carrying the concrete arguments.
 * @param type Type body to expand.
 *
 * @return Expanded type text, or `null` when generic arity does not match.
 */
function inlineGenericType(dec: ts.TypeAliasDeclaration | ts.InterfaceDeclaration, ref: ts.TypeReferenceNode, type: ts.TypeNode): string | null {
	const params = dec.typeParameters ?? [];
	const args = ref.typeArguments ?? [];
	if (params.length !== args.length) return null;
	const substitutions = new Map(params.map((p, i) => [p.name.text, args[i]!]));
	const transformed = ts.transform(type, [
		ctx => {
			/**
			 * Substitutes type parameters while preserving unrelated type syntax.
			 *
			 * @param node Type syntax node visited during generic expansion.
			 *
			 * @return Substituted node when it is a matching type reference, otherwise `undefined`.
			 */
			const visit: ts.Visitor = node => {
				if (ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName) && substitutions.has(node.typeName.text)) return substitutions.get(node.typeName.text)!;
				if (ts.isTypeQueryNode(node) && ts.isIdentifier(node.exprName) && substitutions.has(node.exprName.text)) return substitutions.get(node.exprName.text)!;
				return ts.visitEachChild(node, visit, ctx);
			};
			return root => ts.visitNode(root, visit) as ts.TypeNode;
		},
	]);
	try {
		return `(${ts.createPrinter().printNode(ts.EmitHint.Unspecified, transformed.transformed[0]!, dec.getSourceFile())})`;
	} finally {
		transformed.dispose();
	}
}

/**
 * Finds a collision-free local name for React's createElement import.
 *
 * @param src Consumer source file.
 *
 * @return An identifier that does not occur in the consumer.
 */
function reactCreateElName(src: ts.SourceFile): string {
	let name = '__hygieneCreateElement';
	while (src.text.includes(name)) name += '_';
	return name;
}

/**
 * Rejects a batch when its edited files gain TypeScript errors.
 *
 * @param program Original TypeScript program used as the baseline.
 * @param updates Candidate source texts keyed by the edited absolute filename.
 *
 * @return Files whose proposed edits add TypeScript diagnostics.
 */
export function deadCodeEditsIntroduceTypeErrs(program: ts.Program, updates: Map<string, string>): boolean {
	const files = [...updates.keys()];
	const total = files.length * 2;
	hygieneProgress('TypeScript validation', 0, total);
	const opts = program.getCompilerOptions();
	const host = ts.createCompilerHost(opts);
	const origHostMethods = {
		getSourceFile: host.getSourceFile.bind(host),
		fileExists: host.fileExists.bind(host),
	};
	const origDiagnostics: ts.Diagnostic[] = [];
	for (const [fileIndex, file] of files.entries()) {
		const sourceFile = program.getSourceFile(file);
		if (sourceFile) origDiagnostics.push(...ts.getPreEmitDiagnostics(program, sourceFile));
		hygieneProgress('TypeScript validation', fileIndex + 1, total);
	}
	const virtualFiles = new Map([...updates].map(([f, t]) => [f, t]));
	host.getSourceFile = (fileName, langVer, onErr, shouldCreateNewSrcFile) => {
		const text = virtualFiles.get(fileName);
		return text === undefined
			? origHostMethods.getSourceFile(fileName, langVer, onErr, shouldCreateNewSrcFile)
			: ts.createSourceFile(
					fileName,
					text,
					langVer,
					true,
					fileName.endsWith('.tsx')
						? ts.ScriptKind.TSX
						: fileName.endsWith('.jsx')
							? ts.ScriptKind.JSX
							: fileName.endsWith('.js') || fileName.endsWith('.mjs') || fileName.endsWith('.cjs')
								? ts.ScriptKind.JS
								: ts.ScriptKind.TS,
				);
	};
	host.readFile = fileName => virtualFiles.get(fileName) ?? ts.sys.readFile(fileName);
	host.fileExists = fileName => virtualFiles.has(fileName) || origHostMethods.fileExists(fileName);
	const updatedProgram = ts.createProgram({
		rootNames: program.getRootFileNames(),
		options: opts,
		host,
	});
	/**
	 * Creates a stable comparison key for one TypeScript diagnostic.
	 *
	 * @param diagnostic Diagnostic whose code and message are compared.
	 *
	 * @return Key combining the diagnostic code and flattened message.
	 */
	const diagnosticKey = (diagnostic: ts.Diagnostic): string => `${diagnostic.code}:${ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')}`;
	const prevCounts = new Map<string, Map<string, number>>();
	for (const diagnostic of origDiagnostics) {
		if (diagnostic.category !== ts.DiagnosticCategory.Error || !diagnostic.file) continue;
		const counts = prevCounts.get(diagnostic.file.fileName) ?? new Map<string, number>();
		const key = diagnosticKey(diagnostic);
		counts.set(key, (counts.get(key) ?? 0) + 1);
		prevCounts.set(diagnostic.file.fileName, counts);
	}
	const currCounts = new Map<string, Map<string, number>>();
	for (const [fileIndex, file] of files.entries()) {
		const sourceFile = updatedProgram.getSourceFile(file);
		if (sourceFile) {
			for (const diagnostic of ts.getPreEmitDiagnostics(updatedProgram, sourceFile)) {
				if (diagnostic.category !== ts.DiagnosticCategory.Error || !diagnostic.file) continue;
				const counts = currCounts.get(diagnostic.file.fileName) ?? new Map<string, number>();
				const key = diagnosticKey(diagnostic);
				counts.set(key, (counts.get(key) ?? 0) + 1);
				currCounts.set(diagnostic.file.fileName, counts);
			}
		}
		hygieneProgress('TypeScript validation', files.length + fileIndex + 1, total);
	}
	return [...currCounts].some(([f, a]) => [...a].some(([k, c]) => c > (prevCounts.get(f)?.get(k) ?? 0)));
}

/**
 * Repeats single-use inlining until nested edits have been applied in separate valid passes.
 *
 * @param cfg hygiene configuration defining the source scope and files to rewrite.
 * @param changedFileNames Optional caller-owned set updated with files changed by this run.
 * @param onPass Optional callback invoked after each pass with its index and changed-file count.
 * @param finalFindings Optional array populated from the final pass's already-scanned declarations and references.
 *
 * @return Number of files changed across all passes.
 */
export function fixSingleUseDecs(cfg: HygieneCfg, changedFileNames?: Set<string>, onPass?: (pass: number, changedFiles: number) => void, finalFindings?: SingleUseFinding[]): number {
	rejectedInlineCandidates.clear();
	const changedFiles = new Set<string>();
	for (let pass = 0; pass < 1000; pass++) {
		onPass?.(pass + 1, changedFiles.size);
		const program = programFor(cfg);
		const checker = program.getTypeChecker();
		const { candidates, references: refs } = collect(cfg, program, checker);
		const astroConsumers = astroConsumersFor(cfg, program);
		const { directives, byCandidate: directivesByCandidate } = singleUseIgnoreDirectives(cfg, program.getSourceFiles(), candidates);
		// hygiene-ignore single-use -- Keep the completed analysis named before selecting stale marker directives.
		const findings = findingsFromAnalysis(cfg, checker, candidates, refs, astroConsumers, program);
		const staleStarts = new Set(findings.filter(f => f.name === 'single-use-ignore' && f.autofixable).map(f => `${f.file}:${singleUseDirectiveFindingStarts.get(f)}`));
		const staleEdits = new Map<string, { start: number; end: number; text: string }[]>();
		for (const directive of directives) {
			// hygiene-ignore single-use -- Keep this repository-relative path explicit in the stale-marker lookup.
			const file = relative(cfg.root, directive.source.fileName);
			if (!staleStarts.has(`${file}:${directive.start}`)) continue;
			const lineStart = directive.source.getPositionOfLineAndCharacter(directive.line - 1, 0);
			const lineEnd = directive.source.text.indexOf('\n', lineStart);
			const end = lineEnd < 0 ? directive.source.text.length : lineEnd + 1;
			const line = directive.source.text.slice(lineStart, lineEnd < 0 ? end : lineEnd);
			const commentStart = lineStart + line.search(/\/\/\s*hygiene-ignore\s+single-use\b/);
			if (commentStart < lineStart) continue;
			const standalone = S_REGEX.test(line.slice(0, commentStart - lineStart)) && S_REGEX.test(line.slice(commentStart - lineStart).replace(/^\/\/[^\r\n]*/, ''));
			const fileEdits = staleEdits.get(directive.source.fileName) ?? [];
			fileEdits.push({
				start: standalone ? lineStart : commentStart > lineStart && line[commentStart - lineStart - 1] === ' ' ? commentStart - 1 : commentStart,
				end: standalone ? end : lineEnd < 0 ? end : lineEnd,
				text: '',
			});
			staleEdits.set(directive.source.fileName, fileEdits);
		}
		if (staleEdits.size) {
			for (const [file, fileEdits] of staleEdits) {
				const src = readFileSync(file, 'utf8');
				const updated = [...fileEdits].sort((a, b) => b.start - a.start).reduce((t, e) => t.slice(0, e.start) + e.text + t.slice(e.end), src);
				if (updated !== src) {
					writeFileSync(file, updated);
					changedFiles.add(file);
				}
			}
			continue;
		}
		const edits = new Map<string, { start: number; end: number; text: string }[]>();
		const pending: {
			fileEdits: { file: string; start: number; end: number; text: string }[];
			referenceLength: number;
			nestedReference: boolean;
			candidateKey: string;
			jsxFile?: string;
		}[] = [];
		for (const c of candidates) {
			if (hasGenSrcHeader(c.source.text) || isEagerGlobBinding(c)) continue;
			if (hasAstroConsumer(c, astroConsumers, checker) || isCfgdPublicContract(cfg, c, checker) || isPackageEntryExport(cfg, c, checker, program)) continue;
			if (directivesByCandidate.has(`${c.file}:${c.name.getStart(c.source)}`)) continue;
			if (hasMeaningfulLeadingTSDoc(c)) continue;
			const uses = c.kind === 'type' || c.kind === 'interface' ? typeRefs(c, refs) : (refs.get(c.symbol) ?? []).filter(r => !isImportNode(r.node) && !isExportSpecifierRef(r));
			if (uses.length !== 1) continue;
			const ref = uses[0]!;
			if (astroActionNamespaceContract.isRegistered(cfg, c, checker, uses, refs, program)) continue;
			if (isRuntimeRepeatedRef(c, ref, checker)) continue;
			if (isModuleExport(c, checker) && !isExclusiveDefaultExport(c, checker, ref)) continue;
			if (hasGenSrcHeader(ref.source.text)) continue;
			if (!inSingleUseScope(cfg, ref.file)) continue;
			if (isRequiredLifecycleVal(c, ref)) continue;
			if (c.kind === 'variable' && (ts.isJsxOpeningElement(ref.node.parent) || ts.isJsxSelfClosingElement(ref.node.parent))) continue;
			if (c.kind === 'function') continue;
			if (c.kind === 'variable' && c.file !== ref.file && !crossFileVariableSafe(c)) continue;
			if ((c.kind === 'type' || c.kind === 'interface') && !crossFileTypeSafe(c, ref, checker)) continue;
			if ((c.kind === 'type' || c.kind === 'interface') && containsExplicitAny(c)) continue;
			if (c.kind === 'variable' && !initSafeToInline(c, checker, ref)) continue;
			if (c.kind === 'variable' && isStateRestorationRef(ref)) continue;
			if (c.kind === 'variable' && isWriteRef(ref)) continue;
			if (hasImportedTypeAnnotation(c, checker) || hasCallSensitiveTypeAnnotation(c, checker, ref)) continue;
			const replacement = (() => {
				const typeRef = refTgt(ref.node);
				if ((ts.isTypeAliasDeclaration(c.statement) || ts.isInterfaceDeclaration(c.statement)) && ts.isTypeReferenceNode(typeRef)) {
					if (ts.isTypeAliasDeclaration(c.statement)) return inlineGenericType(c.statement, typeRef, c.statement.type);
					return inlineGenericType(c.statement, typeRef, ts.factory.createTypeLiteralNode(c.statement.members));
				}
				if (ts.isTypeAliasDeclaration(c.statement)) return c.statement.typeParameters?.length ? null : `(${c.statement.type.getText(c.source)})`;
				if (ts.isInterfaceDeclaration(c.statement)) {
					if (c.statement.typeParameters?.length) return null;
					const mems = `{ ${c.statement.members.map(m => m.getText(c.source)).join(' ')} }`;
					const bases = c.statement.heritageClauses?.flatMap(l => l.types.map(t => t.getText(c.source))) ?? [];
					return bases.length ? `(${[...bases, mems].join(' & ')})` : `(${mems})`;
				}
				if (ts.isFunctionDeclaration(c.statement)) {
					const statement = c.statement;
					if (ts.isTypeQueryNode(ref.node.parent))
						return ts.createPrinter().printNode(
							ts.EmitHint.Unspecified,
							ts.factory.createFunctionTypeNode(
								statement.typeParameters,
								statement.parameters.map(p =>
									ts.factory.createParameterDeclaration(undefined, p.dotDotDotToken, p.name, p.questionToken, p.type ?? ts.factory.createKeywordTypeNode(ts.SyntaxKind.UnknownKeyword)),
								),
								statement.type ?? ts.factory.createKeywordTypeNode(ts.SyntaxKind.UnknownKeyword),
							),
							statement.getSourceFile(),
						);
					if (!statement.body) return null;
					return `(${statement
						.getText(statement.getSourceFile())
						.replace(/^export\s+default\s+/, '')
						.replace(/^export\s+/, '')
						.replace(/^declare\s+/, '')})`;
				}
				if (!ts.isVariableStatement(c.statement)) return null;
				const init = c.statement.declarationList.declarations[0]?.initializer;
				if (init && ts.isTypeQueryNode(ref.node.parent)) {
					const inferredType = checker.typeToTypeNode(checker.getTypeAtLocation(init), undefined, ts.NodeBuilderFlags.NoTruncation);
					return inferredType ? ts.createPrinter().printNode(ts.EmitHint.Unspecified, inferredType, ref.source) : null;
				}
				return init ? (isAdjacentModuleDefaultExport(c, ref) ? init.getText(c.source) : `(${init.getText(c.source)})`) : 'undefined';
			})();
			if (!replacement) continue;
			const comments = (isAdjacentModuleDefaultExport(c, ref) ? [] : (ts.getLeadingCommentRanges(c.source.text, c.statement.getFullStart()) ?? []))
				.filter((r, i, a) => r.end <= c.statement.getStart(c.source) && S_REGEX.test(c.source.text.slice(r.end, a[i + 1]?.pos ?? c.statement.getStart(c.source))))
				.filter(r => {
					const val = c.source.text.slice(r.pos, r.end);
					return !(S_REGEX.test(c.source.text.slice(0, r.pos)) && S_S_W_CM_JT_SX_B_REGEX.test(val)) && !/^\/\*\/{10,}/.test(val) && !/^\/\/\s*[A-Z][A-Z _-]*\s*$/.test(val);
				})
				.map(r => ({
					start: r.pos,
					end: r.end,
					text: c.source.text.slice(r.pos, r.end),
				}));
			const commentTexts = [
				...comments.map(({ text: v }) => v).filter(v => !v.startsWith('/**')),
				...(() => {
					const statement = c.statement;
					if (!ts.isVariableStatement(statement)) return [];
					const init = statement.declarationList.declarations[0]?.initializer;
					if (!init) return [];
					const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, c.source.languageVariant, c.source.text.slice(statement.getStart(c.source), init.getStart(c.source)));
					const discarded: string[] = [];
					for (let token = scanner.scan(); token !== ts.SyntaxKind.EndOfFileToken; token = scanner.scan())
						if (token === ts.SyntaxKind.SingleLineCommentTrivia || token === ts.SyntaxKind.MultiLineCommentTrivia) discarded.push(scanner.getTokenText());
					return discarded;
				})(),
			];
			const inlineReplacement = commentTexts.length ? `${commentTexts.map(v => (v.startsWith('//') ? `/* ${v.slice(2).trim()} */` : v)).join(' ')} ${replacement}` : replacement;
			const candidateEdits: {
				file: string;
				start: number;
				end: number;
				text: string;
			}[] = [];
			for (const comment of comments)
				candidateEdits.push({
					file: c.file,
					start: comment.start,
					end: comment.end,
					text: '',
				});
			const compType = ts.isFunctionDeclaration(c.statement) && c.statement.parameters[0]?.type ? `React.ComponentType<${c.statement.parameters[0].type.getText(c.source)}>` : undefined;
			const jsxName = (() => {
				const parent = ref.node.parent;
				if ((!ts.isJsxOpeningElement(parent) && !ts.isJsxSelfClosingElement(parent)) || parent.tagName !== ref.node) return null;
				const el = ts.isJsxSelfClosingElement(parent) ? parent : ts.isJsxElement(parent.parent) ? parent.parent : null;
				if (!el) return null;
				const props = parent.attributes.properties.map(a => {
					if (ts.isJsxSpreadAttribute(a)) return `...${a.expression.getText(ref.source)}`;
					const name = JSON.stringify(a.name.getText(ref.source));
					if (!a.initializer) return `${name}: true`;
					if (ts.isStringLiteral(a.initializer)) return `${name}: ${JSON.stringify(a.initializer.text)}`;
					if (ts.isJsxExpression(a.initializer)) return `${name}: ${a.initializer.expression?.getText(ref.source) ?? 'undefined'}`;
					return `${name}: ${a.initializer.getText(ref.source)}`;
				});
				if (ts.isJsxElement(el) && el.children.length) props.push(`children: <>${el.children.map(c => c.getText(ref.source)).join('')}</>`);
				const call = `${reactCreateElName(ref.source)}(${compType ? `(${inlineReplacement} as ${compType})` : inlineReplacement}, { ${props.join(', ')} })`;
				return {
					start: el.getStart(ref.source),
					end: el.getEnd(),
					text: ts.isJsxElement(el.parent) || ts.isJsxFragment(el.parent) ? `{${call}}` : call,
				};
			})();
			let jsxFile: string | undefined;
			if (jsxName) {
				candidateEdits.push({ file: ref.file, ...jsxName });
				jsxFile = ref.file;
			} else if (ts.isShorthandPropertyAssignment(ref.node.parent)) {
				candidateEdits.push({
					file: ref.file,
					start: ref.node.getStart(ref.source),
					end: ref.node.getEnd(),
					text: `${ref.node.text}: ${inlineReplacement}`,
				});
			} else {
				const tgt = ts.isTypeQueryNode(ref.node.parent) ? ref.node.parent : refTgt(ref.node);
				candidateEdits.push({
					file: ref.file,
					start: tgt.getStart(ref.source),
					end: tgt.getEnd(),
					text: inlineReplacement,
				});
			}
			const removedImport = (() => {
				for (const statement of ref.source.statements) {
					if (!ts.isImportDeclaration(statement)) continue;
					const bindings = statement.importClause?.namedBindings;
					if (!bindings || !ts.isNamedImports(bindings)) continue;
					const specifier = bindings.elements.find(e => canonical(checker, checker.getSymbolAtLocation(e.name)) === c.symbol);
					if (!specifier) continue;
					if (bindings.elements.length === 1)
						return {
							start: statement.getStart(ref.source),
							end: statement.getEnd(),
						};
					const idx = bindings.elements.indexOf(specifier);
					return idx === 0
						? {
								start: specifier.getStart(ref.source),
								end: bindings.elements[1]!.getStart(ref.source),
							}
						: {
								start: bindings.elements[idx - 1]!.getEnd(),
								end: specifier.getEnd(),
							};
				}
				return null;
			})();
			if (removedImport) candidateEdits.push({ file: ref.file, ...removedImport, text: '' });
			const statementStart = c.statement.getStart(c.source);
			const statementEnd = c.statement.getEnd();
			const lineStart = c.source.text.lastIndexOf('\n', statementStart - 1) + 1;
			const lineEnd = c.source.text.indexOf('\n', statementEnd);
			const ownsLine = S_U_REGEX.test(c.source.text.slice(lineStart, statementStart)) && S_U_REGEX.test(c.source.text.slice(statementEnd, lineEnd < 0 ? c.source.text.length : lineEnd));
			candidateEdits.push({
				file: c.file,
				start: ownsLine ? lineStart : statementStart,
				end: ownsLine ? (lineEnd < 0 ? statementEnd : lineEnd + 1) : statementEnd,
				text: '',
			});
			const refEdit = candidateEdits.find(e => e.file === ref.file && e.end > e.start)!;
			pending.push({
				fileEdits: candidateEdits,
				referenceLength: refEdit.end - refEdit.start,
				nestedReference: candidates.some(o => o !== c && o.source === ref.source && ref.node.getStart(ref.source) >= o.statement.getStart(ref.source) && ref.node.getEnd() <= o.statement.getEnd()),
				candidateKey: `${c.file}:${c.name.text}`,
				jsxFile,
			});
		}
		const selected: typeof pending = [];
		for (const candidate of pending.sort((l, r) => Number(r.nestedReference) - Number(l.nestedReference) || l.referenceLength - r.referenceLength)) {
			if (selected.some(e => candidate.fileEdits.some(c => e.fileEdits.some(e => c.file === e.file && c.start < e.end && e.start < c.end)))) continue;
			selected.push(candidate);
		}
		let remaining = selected;
		while (remaining.length) {
			edits.clear();
			for (const candidate of remaining) for (const edit of candidate.fileEdits) edits.set(edit.file, [...(edits.get(edit.file) ?? []), edit]);
			for (const file of new Set(remaining.flatMap(c => (c.jsxFile ? [c.jsxFile] : [])))) {
				const source = program.getSourceFile(file)!;
				const imports = source.statements.filter(ts.isImportDeclaration);
				const pos = imports.length ? imports[imports.length - 1]!.end : (source.statements[0]?.getStart(source) ?? 0);
				edits.set(file, [
					...(edits.get(file) ?? []),
					{
						start: pos,
						end: pos,
						text: `${pos ? '\n' : ''}import { createElement as ${reactCreateElName(source)} } from 'react';\n`,
					},
				]);
			}
			const invalidFiles = new Set<string>();
			for (const [file, fileEdits] of edits) {
				const ascending = [...fileEdits].sort((a, b) => a.start - b.start || a.end - b.end);
				if (!program.getSourceFile(file) || ascending.some((e, i) => i > 0 && e.end > e.start && ascending[i - 1]!.end > ascending[i - 1]!.start && e.start < ascending[i - 1]!.end)) {
					invalidFiles.add(file);
					continue;
				}
				if (
					(
						ts.createSourceFile(
							file,
							ascending.reverse().reduce((t, e) => t.slice(0, e.start) + e.text + t.slice(e.end), readFileSync(file, 'utf8')),
							ts.ScriptTarget.Latest,
							true,
							file.endsWith('.tsx') || file.endsWith('.jsx') ? ts.ScriptKind.TSX : file.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS,
						) as ts.SourceFile & { parseDiagnostics: readonly ts.Diagnostic[] }
					).parseDiagnostics.length
				)
					invalidFiles.add(file);
			}
			if (!invalidFiles.size) break;
			const rejected = remaining.filter(c => c.fileEdits.some(e => invalidFiles.has(e.file)) || (c.jsxFile && invalidFiles.has(c.jsxFile)));
			for (const candidate of rejected)
				rejectedInlineCandidates.set(
					candidate.candidateKey,
					`the combined inline in ${[...invalidFiles].map(f => relative(cfg.root, f)).join(', ')} would produce invalid syntax; resolve this candidate manually`,
				);
			remaining = remaining.filter(c => !rejected.includes(c));
		}
		const updates: { file: string; text: string }[] = [];
		for (const [file, fileEdits] of edits) {
			const src = readFileSync(file, 'utf8');
			const ascending = [...fileEdits].sort((a, b) => a.start - b.start || a.end - b.end);
			if (ascending.some((e, i) => e.end > e.start && i > 0 && ascending[i - 1]!.end > ascending[i - 1]!.start && e.start < ascending[i - 1]!.end)) continue;
			const updated = ascending.reverse().reduce((t, e) => t.slice(0, e.start) + e.text + t.slice(e.end), src);
			if (updated === src) continue;
			if (
				(
					ts.createSourceFile(
						file,
						updated,
						ts.ScriptTarget.Latest,
						true,
						file.endsWith('.tsx') || file.endsWith('.jsx') ? ts.ScriptKind.TSX : file.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS,
					) as ts.SourceFile & { parseDiagnostics: readonly ts.Diagnostic[] }
				).parseDiagnostics.length
			)
				continue;
			updates.push({ file, text: updated });
		}
		for (const { file, text } of updates) {
			writeFileSync(file, text);
			changedFiles.add(file);
		}
		if (!updates.length && finalFindings) finalFindings.splice(0, finalFindings.length, ...findingsFromAnalysis(cfg, checker, candidates, refs, astroConsumers, program));
		if (!updates.length) {
			for (const file of changedFiles) changedFileNames?.add(file);
			return changedFiles.size;
		}
	}
	throw new Error('Single-use inlining exceeded 1000 passes; check for a rewrite that does not converge.');
}

/**
 * Backwards-compatible name for callers that previously fixed only type declarations.
 *
 * @param cfg hygiene configuration defining the source scope and files to rewrite.
 *
 * @return Number of files containing edits.
 */
export function fixSingleUseTypes(cfg: HygieneCfg): number {
	return fixSingleUseDecs(cfg);
}
