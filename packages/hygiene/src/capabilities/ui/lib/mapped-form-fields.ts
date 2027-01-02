/**
 * packages/hygiene/src/capabilities/ui/lib/mapped-form-fields.ts
 * Finds sibling Terra Styling form controls that should share one mapped field group.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import ts from 'typescript';
import { displayPath, srcFiles } from '@terra-symposium/hygiene/core';
import { readFileSync } from 'node:fs';

// TYPES
import type { HygieneCfg } from '@terra-symposium/hygiene/core';

/*//////////////////////////////////////////////////
TYPES
//////////////////////////////////////////////////*/

/**
 * A JSX parent with multiple sibling Terra Styling controls that can share one mapped form field group.
 */
export type MappedFormFieldsFinding = { file: string; line: number; column: number; controls: number; reason: string };

/*//////////////////////////////////////////////////
CONSTANTS
//////////////////////////////////////////////////*/

const STYLING_MODULE = /^@terra-symposium\/styling(?:\/|$)/u;
const FIELD_COMPONENT = /(?:Input|Select|Checkbox|Radio|Switch|Toggle|Textarea|Slider|Combobox|DatePicker|TimePicker|MappedFormField)$/u;
const LOCAL_FIELD_WRAPPER = /^(?:Surface|Terra)(?:Input|Select|Checkbox|Radio|Switch|Toggle|Textarea|Slider|Combobox|DatePicker|TimePicker)$/u;

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

/**
 * Returns JSX component import names provided by Terra Styling.
 *
 * @param src Parsed source file to inspect.
 *
 * @return Locally bound names imported from Terra Styling modules.
 */
function stylingImports(src: ts.SourceFile): { fields: Set<string>; mapped: Set<string> } {
	const fields = new Set<string>();
	const mapped = new Set<string>();
	for (const statement of src.statements) {
		if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) || !STYLING_MODULE.test(statement.moduleSpecifier.text)) continue;
		const bindings = statement.importClause?.namedBindings;
		if (bindings && ts.isNamedImports(bindings))
			for (const element of bindings.elements) {
				const exportedName = element.propertyName?.text ?? element.name.text;
				if (FIELD_COMPONENT.test(exportedName)) fields.add(element.name.text);
				if (exportedName === 'MappedFormFields') mapped.add(element.name.text);
			}
	}
	return { fields, mapped };
}

/**
 * Reads the component name from a JSX element when it is a simple identifier.
 *
 * @param node JSX child candidate.
 *
 * @return Component name, or undefined for non-element children and member expressions.
 */
function jsxComponent(node: ts.Node): string | undefined {
	const opening = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : undefined;
	return opening && ts.isIdentifier(opening.tagName) ? opening.tagName.text : undefined;
}

/**
 * Checks whether a JSX parent has a nearby deliberate mapped-field exception.
 *
 * @param src Parsed source file containing the parent.
 * @param node JSX parent candidate.
 *
 * @return True only for an explicit ignore directive with a non-empty reason.
 */
function hasReasonedIgnore(src: ts.SourceFile, node: ts.Node): boolean {
	const start = node.getStart(src);
	const startLine = src.getLineAndCharacterOfPosition(start).line;
	const lineStarts = src.getLineStarts();
	return /\/\/\s*hygiene-ignore mapped-form-fields\s+--\s+\S[^\r\n]*/u.test(src.text.slice(lineStarts[Math.max(0, startLine - 2)] ?? lineStarts[startLine] ?? start, start));
}

/**
 * Finds sibling field controls in an individual JSX parent.
 *
 * @param parent JSX parent whose direct children are inspected.
 * @param terraNames Locally bound Terra Styling component names.
 * @param wrappers Locally defined wrappers around Terra Styling field controls.
 * @param mappedNames Locally bound MappedFormFields component names.
 *
 * @return Number of sibling field controls and mapped groups that can be consolidated.
 */
function siblingFieldCount(parent: ts.JsxElement, terraNames: Set<string>, wrappers: Set<string>, mappedNames: Set<string>): number {
	let controls = 0;
	let mappedGroups = 0;
	let finding = 0;
	const finishRun = (): void => {
		if (mappedGroups > 1 || (mappedGroups === 1 && controls > 0)) finding = Math.max(finding, mappedGroups + controls);
		else if (controls >= 2) finding = Math.max(finding, controls);
		controls = 0;
		mappedGroups = 0;
	};
	for (const child of parent.children) {
		const name = jsxComponent(child);
		if (!name) {
			if (ts.isJsxText(child) && child.text.trim().length === 0) continue;
			finishRun();
			continue;
		}
		if (mappedNames.has(name)) {
			mappedGroups++;
			continue;
		}
		if (terraNames.has(name) || wrappers.has(name)) controls++;
		else finishRun();
	}
	finishRun();
	return finding;
}

/*//////////////////////////////////////////////////
FINDINGS
//////////////////////////////////////////////////*/

/**
 * Finds multiple Terra Styling form controls that are siblings without a shared MappedFormFields group.
 *
 * Terra imports and local Surface* wrappers are recognized. The scan only combines direct siblings,
 * avoiding controls in separate table cells, conditional branches, or nested field groups.
 *
 * @param cfg Repository Hygiene configuration and source scope.
 *
 * @return Sorted consolidation opportunities with source positions.
 */
export function mappedFormFieldsFindings(cfg: HygieneCfg): MappedFormFieldsFinding[] {
	const findings: MappedFormFieldsFinding[] = [];
	const scoped = { ...cfg, extensions: cfg.uiMappedFormFields?.extensions ?? ['.jsx', '.tsx'] };
	for (const file of srcFiles(scoped)) {
		const src = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('.jsx') ? ts.ScriptKind.JSX : ts.ScriptKind.TSX);
		const terraComponents = stylingImports(src);
		const terraNames = terraComponents.fields;
		const wrappers = new Set<string>();
		let discovered = true;
		while (discovered) {
			discovered = false;
			const visitWrapper = (node: ts.Node): void => {
				const wrapperName = ts.isFunctionDeclaration(node)
					? node.name?.text
					: ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))
						? node.name.text
						: undefined;
				if (wrapperName && LOCAL_FIELD_WRAPPER.test(wrapperName) && !wrappers.has(wrapperName)) {
					let wrapsField = false;
					const visit = (part: ts.Node): void => {
						const name = jsxComponent(part);
						if (name && ((terraNames.has(name) && FIELD_COMPONENT.test(name)) || wrappers.has(name))) wrapsField = true;
						ts.forEachChild(part, visit);
					};
					visit(node);
					if (wrapsField) {
						wrappers.add(wrapperName);
						discovered = true;
					}
				}
				ts.forEachChild(node, visitWrapper);
			};
			visitWrapper(src);
		}
		const visit = (node: ts.Node): void => {
			if (ts.isJsxElement(node)) {
				const controls = siblingFieldCount(node, terraNames, wrappers, terraComponents.mapped);
				if (controls >= 2 && !hasReasonedIgnore(src, node)) {
					const { line, character } = src.getLineAndCharacterOfPosition(node.getStart(src));
					findings.push({
						file: displayPath(cfg, file).replaceAll('\\', '/'),
						line: line + 1,
						column: character + 1,
						controls,
						reason: 'Group sibling Terra Styling controls in one MappedFormFields fields array; add a nearby reasoned hygiene-ignore only when the controls must stay separate.',
					});
				}
			}
			ts.forEachChild(node, visit);
		};
		visit(src);
	}
	return findings.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column);
}
