/**
 * packages/hygiene/src/capabilities/refactoring/lib/object-forwarding.ts
 * Finds object forwarding usages in the codebase.
 * Suggests auto-destructuring or passing whole when manually destructuring the whole or near-whole object.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import ts from 'typescript';
import { createHygieneAnalysis, displayPath, srcKind } from '@terra-symposium/hygiene/core';
import { readFileSync, writeFileSync } from 'node:fs';

// TYPES
import type { HygieneAnalysis, HygieneCfg } from '@terra-symposium/hygiene/core';

/*//////////////////////////////////////////////////
TYPES
//////////////////////////////////////////////////*/

/**
 * A call-site object that repeats values from a source object.
 */
export type ObjectForwardingFinding = { file: string; line: number; column: number; callee: string; source: string; properties: string[]; recommendation: string };

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

/**
 * Identifies mutating or collection-building calls where an object literal is a deliberate payload.
 *
 * @param expr Call expression to classify.
 *
 * @return `true` when the callee name indicates a payload boundary that should be ignored.
 */
function isIgnoredCallee(expr: ts.Expression): boolean {
	return /\.(?:insert|upsert|update|set|push|add|append|assign)$/.test(expr.getText());
}

/**
 * Groups direct JSX property projections and any spread from the same source.
 *
 * @param node JSX opening node whose attributes are being inspected.
 *
 * @return Per-source spread positions and matching explicit attributes.
 */
function jsxForwardingGroups(node: ts.JsxOpeningElement | ts.JsxSelfClosingElement): {
	source: ts.Identifier;
	attributes: ts.JsxAttribute[];
	indexes: number[];
	spreadIndex?: number;
}[] {
	const attrs = node.attributes.properties;
	const bySrc = new Map<string, { source: ts.Identifier; attributes: ts.JsxAttribute[]; indexes: number[]; spreadIndex?: number }>();
	for (let index = 0; index < attrs.length; index++) {
		const attr = attrs[index];
		if (!attr) continue;
		if (ts.isJsxSpreadAttribute(attr) && ts.isIdentifier(attr.expression)) {
			const entry = bySrc.get(attr.expression.text) ?? { source: attr.expression, attributes: [], indexes: [] };
			entry.spreadIndex ??= index;
			bySrc.set(attr.expression.text, entry);
			continue;
		}
		if (!ts.isJsxAttribute(attr) || !ts.isIdentifier(attr.name)) continue;
		if (!attr.initializer || !ts.isJsxExpression(attr.initializer) || !attr.initializer.expression) continue;
		const val = attr.initializer.expression;
		if (!ts.isPropertyAccessExpression(val) || !ts.isIdentifier(val.expression) || val.name.text !== attr.name.text) continue;
		const entry = bySrc.get(val.expression.text) ?? { source: val.expression, attributes: [], indexes: [] };
		entry.attributes.push(attr);
		entry.indexes.push(index);
		bySrc.set(val.expression.text, entry);
	}
	return [...bySrc.values()];
}

/**
 * Returns safe, complete JSX prop projections that can become a source spread.
 *
 * @param node JSX opening node whose attributes are being inspected.
 * @param checker Type checker used to prove the source has no unrelated properties.
 *
 * @return The source identifier and its contiguous forwarded attributes when spreading is safe.
 */
function completeJsxForwarding(node: ts.JsxOpeningElement | ts.JsxSelfClosingElement, checker: ts.TypeChecker): { source: ts.Identifier; attributes: ts.JsxAttribute[]; properties: string[] }[] {
	const tgts = checker.getContextualType(node.attributes);
	if (!tgts) return [];
	return jsxForwardingGroups(node).flatMap(({ source: src, attributes: forwarded, indexes: is, spreadIndex: spreadI }) => {
		if (spreadI !== undefined || forwarded.length < 3 || is.some((index, i) => i > 0 && index !== is[i - 1]! + 1)) return [];
		const names = new Set(forwarded.map(attr => (attr.name as ts.Identifier).text));
		const srcType = checker.getTypeAtLocation(src);
		if (srcType.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return [];
		const srcTypes = srcType.isUnion() ? srcType.types : [srcType];
		if (srcTypes.some(type => checker.getIndexInfoOfType(type, ts.IndexKind.String) || checker.getIndexInfoOfType(type, ts.IndexKind.Number))) return [];
		const srcNames = new Set(srcTypes.flatMap(type => checker.getPropertiesOfType(type).map(prop => prop.getName())));
		if (srcNames.size !== names.size || [...srcNames].some(name => !names.has(name))) return [];
		if ([...names].some(name => !checker.getPropertyOfType(tgts, name))) return [];
		return [{ source: src, attributes: forwarded, properties: [...names] }];
	});
}

/**
 * Returns explicit JSX props that duplicate a preceding spread from the same source.
 *
 * @param node JSX opening node whose attributes are being inspected.
 *
 * @return Per-source matching attributes that are safe to remove.
 */
function duplicateJsxForwarding(node: ts.JsxOpeningElement | ts.JsxSelfClosingElement): {
	source: ts.Identifier;
	attributes: ts.JsxAttribute[];
}[] {
	return jsxForwardingGroups(node).flatMap(({ source: src, attributes: attrs, indexes: is, spreadIndex: spreadI }) => {
		if (spreadI === undefined) return [];
		const duplicates = attrs.filter((_, i) => is[i]! > spreadI);
		return duplicates.length ? [{ source: src, attributes: duplicates }] : [];
	});
}

/**
 * Finds repeated property forwarding in call-site object literals within one source file.
 *
 * @param cfg hygiene configuration used to render diagnostic paths.
 * @param file Absolute path to the source file being inspected.
 * @param analysis Optional shared parse context for avoiding repeated reads and AST construction.
 *
 * @return Object-forwarding findings discovered in the file.
 */
function findingsForFile(cfg: HygieneCfg, file: string, analysis: HygieneAnalysis): ObjectForwardingFinding[] {
	// hygiene-ignore single-use -- Read source text before selecting a cached parse tree so analysis sees the current file.
	const src = analysis.texts.get(file) ?? readFileSync(file, 'utf8');
	const parsed = analysis.sources.get(file) ?? ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, srcKind(file));
	const findings: ObjectForwardingFinding[] = [];

	const visit = (node: ts.Node): void => {
		if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
			for (const { source, attributes } of duplicateJsxForwarding(node)) {
				const pos = parsed.getLineAndCharacterOfPosition(attributes[0]!.getStart(parsed));
				findings.push({
					file: displayPath(cfg, file),
					line: pos.line + 1,
					column: pos.character + 1,
					callee: node.tagName.getText(parsed),
					source: source.text,
					properties: attributes.map(attr => (attr.name as ts.Identifier).text),
					recommendation: `remove exact props already supplied by {...${source.text}}`,
				});
			}
			for (const { source, attributes } of completeJsxForwarding(node, analysis.checker)) {
				const pos = parsed.getLineAndCharacterOfPosition(attributes[0]!.getStart(parsed));
				findings.push({
					file: displayPath(cfg, file),
					line: pos.line + 1,
					column: pos.character + 1,
					callee: node.tagName.getText(parsed),
					source: source.text,
					properties: attributes.map(attr => (attr.name as ts.Identifier).text),
					recommendation: `replace the complete ${source.text} prop projection with {...${source.text}}`,
				});
			}
		}
		if (ts.isCallExpression(node) && !isIgnoredCallee(node.expression)) {
			for (const arg of node.arguments) {
				if (!ts.isObjectLiteralExpression(arg)) continue;
				const spreads = new Map<string, number>();
				for (let idx = 0; idx < arg.properties.length; idx++) {
					const property = arg.properties[idx]!;
					if (ts.isSpreadAssignment(property) && ts.isIdentifier(property.expression)) spreads.set(property.expression.text, idx);
				}
				const bySrc = new Map<string, string[]>();
				for (let idx = 0; idx < arg.properties.length; idx++) {
					const property = arg.properties[idx]!;
					if (!ts.isPropertyAssignment(property) || !ts.isIdentifier(property.name)) continue;
					if (!ts.isPropertyAccessExpression(property.initializer) || !ts.isIdentifier(property.initializer.expression)) continue;
					if (property.initializer.name.text !== property.name.text) continue;
					if ((spreads.get(property.initializer.expression.text) ?? idx) >= idx) continue;
					bySrc.set(property.initializer.expression.text, [...(bySrc.get(property.initializer.expression.text) ?? []), property.name.text]);
				}
				for (const [srcName, props] of bySrc) {
					if (!props.length) continue;
					const pos = parsed.getLineAndCharacterOfPosition(arg.getStart(parsed));
					findings.push({
						file: displayPath(cfg, file),
						line: pos.line + 1,
						column: pos.character + 1,
						callee: node.expression.getText(parsed),
						source: srcName,
						properties: props,
						recommendation: `remove exact properties already supplied by ...${srcName}`,
					});
				}
			}
		}
		ts.forEachChild(node, visit);
	};
	visit(parsed);
	return findings;
}

/**
 * Finds redundant object-literal and JSX prop forwarding.
 *
 * Narrowing projections, persistence payloads, and security boundaries are excluded because
 * changing their shape can alter behavior.
 *
 * @param cfg hygiene configuration controlling the source scope.
 * @param analysis Optional shared parse context for the current hygiene run.
 *
 * @return Object-forwarding errors.
 */
export function objectForwardingFindings(cfg: HygieneCfg, analysis?: HygieneAnalysis): ObjectForwardingFinding[] {
	const ctx = analysis ?? createHygieneAnalysis(cfg);
	return ctx.files.flatMap(f => findingsForFile(cfg, f, ctx));
}

/**
 * Removes redundant explicit properties after a spread and promotes complete, type-safe JSX prop projections.
 * Partial projections and sources with unrelated properties are left unchanged.
 *
 * @param cfg hygiene configuration defining the source scope.
 * @param analysis Optional shared analysis context used when available.
 *
 * @return Counts of exact duplicate properties removed and conservative cases left untouched.
 */
export function fixObjectForwarding(cfg: HygieneCfg, analysis?: HygieneAnalysis): { fixed: number; skipped: number } {
	let fixed = 0;
	let skipped = 0;
	const ctx = analysis ?? createHygieneAnalysis(cfg);
	for (const file of ctx.files) {
		if (!/\.[cm]?(?:js|jsx|ts|tsx)$/.test(file)) continue;
		const src = ctx.texts.get(file) ?? readFileSync(file, 'utf8');
		const parsed = ctx.sources.get(file) ?? ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, srcKind(file));
		const edits: Array<{ start: number; end: number; text?: string }> = [];

		const visit = (node: ts.Node): void => {
			if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
				for (const { attributes } of duplicateJsxForwarding(node)) {
					for (const attr of attributes) edits.push({ start: attr.getStart(parsed), end: attr.end });
				}
				for (const { source: src, attributes } of completeJsxForwarding(node, ctx.checker)) {
					edits.push({
						start: attributes[0]!.getStart(parsed),
						end: attributes.at(-1)!.end,
						text: `{...${src.text}}`,
					});
					fixed++;
				}
			}
			if (ts.isCallExpression(node) && !isIgnoredCallee(node.expression)) {
				for (const arg of node.arguments) {
					if (!ts.isObjectLiteralExpression(arg)) continue;
					const spreads = new Map<string, number>();
					for (let i = 0; i < arg.properties.length; i++) {
						const property = arg.properties[i];
						if (ts.isSpreadAssignment(property) && ts.isIdentifier(property.expression)) spreads.set(property.expression.text, i);
					}
					for (let i = 0; i < arg.properties.length; i++) {
						const property = arg.properties[i];
						if (!ts.isPropertyAssignment(property) || !ts.isIdentifier(property.name)) continue;
						if (!ts.isPropertyAccessExpression(property.initializer) || !ts.isIdentifier(property.initializer.expression)) continue;
						if (property.initializer.name.text !== property.name.text || !spreads.has(property.initializer.expression.text)) continue;
						if ((spreads.get(property.initializer.expression.text) ?? i) >= i) continue;
						let start = property.getFullStart();
						while (/\s/.test(src[start - 1] ?? '')) start--;
						if (src[start - 1] === ',') start--;
						edits.push({ start, end: property.end });
						fixed++;
					}
				}
			}
			ts.forEachChild(node, visit);
		};
		visit(parsed);
		if (!edits.length) continue;
		let updated = src;
		for (const edit of edits.sort((a, b) => b.start - a.start)) updated = `${updated.slice(0, edit.start)}${edit.text ?? ''}${updated.slice(edit.end)}`;
		if (ts.transpileModule(updated, { fileName: file, reportDiagnostics: true, compilerOptions: { allowJs: true, jsx: ts.JsxEmit.Preserve, target: ts.ScriptTarget.ESNext } }).diagnostics?.length) {
			fixed -= edits.length;
			skipped += edits.length;
			continue;
		}
		writeFileSync(file, updated);
	}
	return { fixed, skipped };
}
