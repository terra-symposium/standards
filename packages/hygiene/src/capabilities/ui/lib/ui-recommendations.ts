/**
 * packages/hygiene/src/capabilities/ui/lib/ui-recommendations.ts
 * On-demand recommendations for native UI elements with shared component equivalents.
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
 * One configured native JSX element and its suggested shared component.
 */
export type UiRecommendationRule = {
	element: string;
	component: string;
	import: string;
	variant?: string;
	types?: string[];
	when?: 'always' | 'styled' | 'button-like' | 'text-link';
	reason?: string;
};

/**
 * Source scope and native-element mappings for the on-demand recommendation pass.
 */
export type UiRecommendationSettings = {
	rules?: UiRecommendationRule[];
	extensions?: string[];
	ignoredFiles?: string[];
	ignoredDirectories?: string[];
};

/**
 * A source location and the shared component that may replace its native JSX element.
 */
export type UiComponentRecommendation = {
	file: string;
	line: number;
	column: number;
	element: string;
	component: string;
	import: string;
	variant?: string;
	reason: string;
	styled?: boolean;
};

/*//////////////////////////////////////////////////
REGEX
//////////////////////////////////////////////////*/

const S_U_REGEX = /\s+/u;

// hygiene-ignore single-use -- Reuse this module-level rule array across scans rather than allocating it on each invocation.
const DEFAULT_RULES: UiRecommendationRule[] = [
	{
		element: 'input',
		component: 'Checkbox',
		import: '@terra-symposium/styling/ui',
		types: ['checkbox'],
		when: 'always',
		reason: 'Use the shared Checkbox for consistent checked, focus, and disabled states.',
	},
	{
		element: 'input',
		component: 'RadioGroupItem',
		import: '@terra-symposium/styling/ui',
		types: ['radio'],
		when: 'always',
		reason: 'Use RadioGroup and RadioGroupItem for consistent selection and keyboard behavior.',
	},
	{
		element: 'input',
		component: 'Slider',
		import: '@terra-symposium/styling/ui',
		types: ['range'],
		when: 'always',
		reason: 'Use the shared Slider for consistent range control styling and interaction.',
	},
	{
		element: 'button',
		component: 'Button',
		import: '@terra-symposium/styling/ui',
		when: 'always',
		reason: 'Use Terra Styling Button so variants, focus, disabled, and loading behavior stay consistent.',
	},
	{
		element: 'input',
		component: 'Input',
		import: '@terra-symposium/styling/ui',
		types: ['color', 'date', 'datetime-local', 'email', 'file', 'hidden', 'image', 'month', 'number', 'password', 'search', 'tel', 'text', 'time', 'url', 'week'],
		when: 'always',
		reason: 'Use the shared input primitive to keep control sizing, focus, and validation states consistent.',
	},
	{
		element: 'textarea',
		component: 'Textarea',
		import: '@terra-symposium/styling/ui',
		when: 'always',
		reason: 'Use the shared textarea primitive to keep multiline control sizing, focus, and validation states consistent.',
	},
	{
		element: 'fieldset',
		component: 'Fieldset',
		import: '@terra-symposium/styling/ui',
		when: 'always',
		reason: 'Use the shared Fieldset to keep grouped controls and legends styled consistently.',
	},
	{
		element: 'legend',
		component: 'Legend',
		import: '@terra-symposium/styling/ui',
		when: 'always',
		reason: 'Use the shared Legend treatment for fieldset headings.',
	},
	{
		element: 'label',
		component: 'Label',
		import: '@terra-symposium/styling/ui',
		when: 'always',
		reason: 'Use the shared Label while preserving native label association and click behavior.',
	},
	{
		element: 'input',
		component: 'Button',
		import: '@terra-symposium/styling/ui',
		types: ['button', 'reset', 'submit'],
		when: 'always',
		reason: 'Use the shared button primitive for this input-based action while preserving its type.',
	},
	{
		element: 'input',
		component: 'Input',
		import: '@terra-symposium/styling/ui',
		when: 'always',
		reason: 'Use a shared control for this input and preserve its native type and behavior.',
	},
	{
		element: 'select',
		component: 'FormSelect',
		import: '@terra-symposium/styling/ui',
		when: 'always',
		reason: 'Use the shared FormSelect composition for consistent selection, focus, and keyboard behavior.',
	},
	{
		element: 'a',
		component: 'ButtonLink',
		import: '@terra-symposium/styling/ui',
		when: 'button-like',
		reason: 'This action-styled link can use ButtonLink while retaining anchor navigation semantics.',
	},
	{
		element: 'a',
		component: 'ButtonLink',
		import: '@terra-symposium/styling/ui',
		when: 'text-link',
		reason: 'This styled text link can use ButtonLink while retaining anchor navigation semantics.',
	},
];
// hygiene-ignore single-use -- Reuse this module-level extension array across scans rather than allocating it on each invocation.
const DEFAULT_EXTS = ['.astro', '.jsx', '.tsx'];

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

/**
 * Reads a literal JSX attribute value without evaluating runtime expressions.
 *
 * @param attr JSX attribute to inspect.
 *
 * @return Static string value, or undefined when the value is dynamic or absent.
 */
function staticAttrVal(attr: ts.JsxAttribute | undefined): string | undefined {
	const init = attr?.initializer;
	if (!init) return attr ? '' : undefined;
	if (ts.isStringLiteral(init) || ts.isNoSubstitutionTemplateLiteral(init)) return init.text;
	if (!ts.isJsxExpression(init) || !init.expression) return undefined;
	let expr = init.expression;
	while (ts.isParenthesizedExpression(expr)) expr = expr.expression;
	return ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr) ? expr.text : undefined;
}

/**
 * Returns one JSX attribute by its exact lower-case name.
 *
 * @param el JSX opening element to inspect.
 * @param name Attribute name to find.
 *
 * @return Matching attribute when present.
 */
function jsxAttr(el: ts.JsxOpeningLikeElement, name: string): ts.JsxAttribute | undefined {
	return el.attributes.properties.find((p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && ts.isIdentifier(p.name) && p.name.text === name);
}

/**
 * Resolves the shared text-link variant represented by static anchor classes.
 *
 * @param val Static class attribute value.
 *
 * @return The matching ButtonLink underline variant for recognized text-link styling.
 */
function textLinkVariant(val: string | undefined): string | undefined {
	const classes = new Set((val ?? '').split(S_U_REGEX).filter(Boolean));
	const color = classes.has('text-primary')
		? 'primary'
		: classes.has('text-secondary-foreground')
			? 'secondary'
			: classes.has('text-destructive')
				? 'destructive'
				: classes.has('text-foreground')
					? 'gray'
					: undefined;
	if (!color || (!classes.has('underline') && !classes.has('hover:underline'))) return undefined;
	return `${color}-underline`;
}

/**
 * Reads static classes from JSX/TSX or Astro's `class` attribute.
 *
 * @param el JSX opening element to inspect.
 *
 * @return Static class string when available.
 */
function staticClasses(el: ts.JsxOpeningLikeElement): string | undefined {
	return staticAttrVal(jsxAttr(el, 'className')) ?? staticAttrVal(jsxAttr(el, 'class'));
}

/*//////////////////////////////////////////////////
RECOMMENDATIONS
//////////////////////////////////////////////////*/

/**
 * Finds UI elements that have a configured or conventional shared-component equivalent.
 *
 * The scan reports hygiene errors on demand and does not alter files or run in normal full-hygiene checks.
 * Astro, JSX, and TSX are parsed so comments, text, and already-shared components are not reported.
 *
 * @param cfg Repository hygiene configuration and optional UI recommendation policy.
 *
 * @return Sorted native-element recommendations with source positions and import guidance.
 */
export function uiComponentRecommendations(cfg: HygieneCfg): UiComponentRecommendation[] {
	const settings = cfg.uiRecommendations;
	const rules = settings?.rules ?? DEFAULT_RULES;
	const exts = settings?.extensions ?? DEFAULT_EXTS;
	const ignoredFiles = new Set((settings?.ignoredFiles ?? []).map(f => f.replaceAll('\\', '/')));
	const findings: UiComponentRecommendation[] = [];
	for (const file of srcFiles({ ...cfg, extensions: exts })) {
		const relativeFile = displayPath(cfg, file).replaceAll('\\', '/');
		if (
			(function isIgnoredFile(file: string, ignoredDirs: string[], ignoredFiles: Set<string>): boolean {
				const norm = file.replaceAll('\\', '/');
				const segments = norm.split('/');
				return (
					segments.some((s, i) => s === 'components' && segments[i + 1] === 'ui') ||
					ignoredFiles.has(norm) ||
					ignoredDirs.some(d => {
						const prefix = d.replaceAll('\\', '/').replace(/^\/+|\/+$/gu, '');
						return prefix && (norm === prefix || norm.startsWith(`${prefix}/`));
					})
				);
			})(relativeFile, settings?.ignoredDirectories ?? [], ignoredFiles)
		)
			continue;
		const parsed = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('.jsx') ? ts.ScriptKind.JSX : ts.ScriptKind.TSX);

		const visit = (node: ts.Node): void => {
			if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && ts.isIdentifier(node.tagName)) {
				const el = node.tagName.text;
				if (el === el.toLowerCase()) {
					const rule = rules.find(
						c =>
							c.element === el &&
							(function ruleMatches(rule: UiRecommendationRule, el: ts.JsxOpeningLikeElement): boolean {
								const type = jsxAttr(el, 'type');
								if (rule.types) {
									const typeVal = type ? staticAttrVal(type) : 'text';
									if (typeVal === undefined || !rule.types.includes(typeVal.toLowerCase())) return false;
								}
								if (rule.when === 'button-like')
									return (function isButtonLike(val: string | undefined): boolean {
										const classes = new Set((val ?? '').split(S_U_REGEX).filter(Boolean));
										return (
											[...classes].some(c => /^px-/u.test(c)) &&
											[...classes].some(c => /^py-/u.test(c)) &&
											[...classes].some(c => c === 'border' || c === 'inline-flex' || c === 'flex' || c.startsWith('rounded')) &&
											[...classes].some(c => c === 'font-medium' || c === 'no-underline' || c.startsWith('bg-'))
										);
									})(staticClasses(el));
								if (rule.when === 'styled') return Boolean(staticClasses(el)?.trim());
								if (rule.when === 'text-link') return Boolean(textLinkVariant(staticClasses(el)));
								return true;
							})(c, node),
					);
					if (rule) {
						const { line, character } = parsed.getLineAndCharacterOfPosition(node.getStart(parsed));
						const variant = rule.variant ?? (el === 'a' && rule.when === 'text-link' ? textLinkVariant(staticClasses(node)) : undefined);
						findings.push({
							file: relativeFile,
							line: line + 1,
							column: character + 1,
							element: el,
							component: rule.component,
							import: rule.import,
							...(variant ? { variant } : {}),
							reason: rule.reason ?? `Review whether this native <${el}> should use the shared ${rule.component} component.`,
							...(rule.when === 'styled' ? { styled: true } : {}),
						});
					}
				}
			}
			ts.forEachChild(node, visit);
		};
		visit(parsed);
	}
	return findings.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column);
}
