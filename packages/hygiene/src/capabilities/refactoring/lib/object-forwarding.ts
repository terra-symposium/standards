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
import { createQualityAnalysis, displayPath, srcKind } from '@terra-symposium/hygiene/core';
import { readFileSync, writeFileSync } from 'node:fs';

// TYPES
import type { QualityAnalysis, QualityCfg } from '@terra-symposium/hygiene/core';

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
	const attributes = node.attributes.properties;
	const bySource = new Map<string, { source: ts.Identifier; attributes: ts.JsxAttribute[]; indexes: number[]; spreadIndex?: number }>();
	for (let index = 0; index < attributes.length; index++) {
		const attribute = attributes[index];
		if (!attribute) continue;
		if (ts.isJsxSpreadAttribute(attribute) && ts.isIdentifier(attribute.expression)) {
			const entry = bySource.get(attribute.expression.text) ?? { source: attribute.expression, attributes: [], indexes: [] };
			entry.spreadIndex ??= index;
			bySource.set(attribute.expression.text, entry);
			continue;
		}
		if (!ts.isJsxAttribute(attribute) || !ts.isIdentifier(attribute.name)) continue;
		if (!attribute.initializer || !ts.isJsxExpression(attribute.initializer) || !attribute.initializer.expression) continue;
		const value = attribute.initializer.expression;
		if (!ts.isPropertyAccessExpression(value) || !ts.isIdentifier(value.expression) || value.name.text !== attribute.name.text) continue;
		const entry = bySource.get(value.expression.text) ?? { source: value.expression, attributes: [], indexes: [] };
		entry.attributes.push(attribute);
		entry.indexes.push(index);
		bySource.set(value.expression.text, entry);
	}
	return [...bySource.values()];
}

/**
 * Returns safe, complete JSX prop projections that can become a source spread.
 *
 * @param node JSX opening node whose attributes are being inspected.
 * @param checker Type checker used to prove the source has no unrelated properties.
 *
 * @return The source identifier and its contiguous forwarded attributes when spreading is safe.
 */
function completeJsxForwarding(
	node: ts.JsxOpeningElement | ts.JsxSelfClosingElement,
	checker: ts.TypeChecker,
): { source: ts.Identifier; attributes: ts.JsxAttribute[]; properties: string[] }[] {
	const targets = checker.getContextualType(node.attributes);
	if (!targets) return [];
	return jsxForwardingGroups(node).flatMap(({ source, attributes: forwarded, indexes, spreadIndex }) => {
		if (spreadIndex !== undefined || forwarded.length < 3 || indexes.some((index, i) => i > 0 && index !== indexes[i - 1]! + 1)) return [];
		const names = new Set(forwarded.map(attribute => (attribute.name as ts.Identifier).text));
		const sourceType = checker.getTypeAtLocation(source);
		if (sourceType.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return [];
		const sourceTypes = sourceType.isUnion() ? sourceType.types : [sourceType];
		if (sourceTypes.some(type => checker.getIndexInfoOfType(type, ts.IndexKind.String) || checker.getIndexInfoOfType(type, ts.IndexKind.Number))) return [];
		const sourceNames = new Set(sourceTypes.flatMap(type => checker.getPropertiesOfType(type).map(property => property.getName())));
		if (sourceNames.size !== names.size || [...sourceNames].some(name => !names.has(name))) return [];
		if ([...names].some(name => !checker.getPropertyOfType(targets, name))) return [];
		return [{ source, attributes: forwarded, properties: [...names] }];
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
	return jsxForwardingGroups(node).flatMap(({ source, attributes, indexes, spreadIndex }) => {
		if (spreadIndex === undefined) return [];
		const duplicates = attributes.filter((_, index) => indexes[index]! > spreadIndex);
		return duplicates.length ? [{ source, attributes: duplicates }] : [];
	});
}

/**
 * Finds repeated property forwarding in call-site object literals within one source file.
 *
 * @param cfg Quality configuration used to render diagnostic paths.
 * @param file Absolute path to the source file being inspected.
 * @param analysis Optional shared parse context for avoiding repeated reads and AST construction.
 *
 * @return Object-forwarding findings discovered in the file.
 */
function findingsForFile(cfg: QualityCfg, file: string, analysis: QualityAnalysis): ObjectForwardingFinding[] {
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
					properties: attributes.map(attribute => (attribute.name as ts.Identifier).text),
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
					properties: attributes.map(attribute => (attribute.name as ts.Identifier).text),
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
 * @param cfg Quality configuration controlling the source scope.
 * @param analysis Optional shared parse context for the current quality run.
 *
 * @return Object-forwarding errors.
 */
export function objectForwardingFindings(cfg: QualityCfg, analysis?: QualityAnalysis): ObjectForwardingFinding[] {
	const context = analysis ?? createQualityAnalysis(cfg);
	return context.files.flatMap(f => findingsForFile(cfg, f, context));
}

/**
 * Removes redundant explicit properties after a spread and promotes complete, type-safe JSX prop projections.
 * Partial projections and sources with unrelated properties are left unchanged.
 *
 * @param cfg Quality configuration defining the source scope.
 * @param analysis Optional shared analysis context used when available.
 *
 * @return Counts of exact duplicate properties removed and conservative cases left untouched.
 */
export function fixObjectForwarding(cfg: QualityCfg, analysis?: QualityAnalysis): { fixed: number; skipped: number } {
	let fixed = 0;
	let skipped = 0;
	const context = analysis ?? createQualityAnalysis(cfg);
	for (const file of context.files) {
		if (!/\.[cm]?(?:js|jsx|ts|tsx)$/.test(file)) continue;
		const src = context.texts.get(file) ?? readFileSync(file, 'utf8');
		// hygiene-ignore single-use -- Parse once before collecting candidate edits from this file.
		const parsed = context.sources.get(file) ?? ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, srcKind(file));
		const edits: Array<{ start: number; end: number; text?: string }> = [];

		const visit = (node: ts.Node): void => {
			if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
				for (const { attributes } of duplicateJsxForwarding(node)) {
					for (const attribute of attributes) edits.push({ start: attribute.getStart(parsed), end: attribute.end });
				}
				for (const { source, attributes } of completeJsxForwarding(node, context.checker)) {
					edits.push({
						start: attributes[0]!.getStart(parsed),
						end: attributes.at(-1)!.end,
						text: `{...${source.text}}`,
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
