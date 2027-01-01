/**
 * packages/hygiene/src/capabilities/patterns/lib/css-architecture.ts
 * Enforces component-owned Tailwind styling and narrowly defined global CSS.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { readFileSync } from 'node:fs';
import { basename, extname, resolve } from 'node:path';
import { displayPath, srcFiles } from '@terra-symposium/hygiene/core';
import { parse } from 'postcss';
import selectorParser from 'postcss-selector-parser';
import { embeddedStyleLocations } from './embedded-styles.js';

// TYPES
import type { AtRule, ChildNode, Declaration, Rule, Root, Document, Container } from 'postcss';
import type { HygieneCfg } from '@terra-symposium/hygiene/core';

/*//////////////////////////////////////////////////
TYPES
//////////////////////////////////////////////////*/

/**
 * Permitted semantic ownership scopes.
 */
type CssScope = 'base' | 'prose' | 'component';

/**
 * A source-located declaration or syntax error requiring architectural review.
 */
export type CssArchitectureFinding = { file: string; line: number; column: number; selector: string; property: string; message: string; suggestion?: string };

/*//////////////////////////////////////////////////
CONSTANTS
//////////////////////////////////////////////////*/

const CSS_WHITESPACE_REGEX = /\s+/u;

const GLOBAL_TAGS = new Set(['html', 'body', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'small', 'strong', 'em', 'code', 'pre', 'a', 'blockquote']);
const TYPOGRAPHY_CLASSES = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'copy', 'eyebrow', 'neutral-text']);
const THEME_CLASSES = new Set(['dark', 'light']);
const THEME_ATTRS = new Set(['data-theme', 'data-color-scheme']);
const CONTENT_ATTRS = new Set(['colspan', 'rowspan', 'start', 'reversed', 'type', 'cite', 'datetime', 'lang']);
const PROSE_TAGS = new Set([
	'p',
	'div',
	'span',
	'h1',
	'h2',
	'h3',
	'h4',
	'h5',
	'h6',
	'ol',
	'ul',
	'li',
	'dl',
	'dt',
	'dd',
	'a',
	'strong',
	'em',
	'small',
	'code',
	'pre',
	'blockquote',
	'figure',
	'figcaption',
	'img',
	'table',
	'thead',
	'tbody',
	'tfoot',
	'tr',
	'th',
	'td',
	'hr',
	'aside',
	'details',
	'summary',
	'sup',
	'sub',
	'mark',
	'kbd',
	'samp',
	'video',
	'audio',
	'iframe',
	'br',
	'b',
	'i',
	's',
	'del',
	'ins',
	'abbr',
	'cite',
	'q',
]);
// hygiene-ignore single-use -- Compile the typography property classifier once for every stylesheet declaration.
const TYPOGRAPHY =
	/^(?:font(?:-[a-z-]+)?|line-height|letter-spacing|word-spacing|text-decoration(?:-[a-z-]+)?|text-transform|text-rendering|text-size-adjust|-webkit-font-smoothing|-moz-osx-font-smoothing)$/u;
// hygiene-ignore single-use -- Compile the colour property classifier once for every stylesheet declaration.
const COLOUR = /^(?:color|color-scheme|background-color|border(?:-[a-z-]+)?-color|outline-color|caret-color|accent-color|fill|stroke|stop-color|flood-color|text-decoration-color)$/u;
const COLOUR_VAL = /^(?:#[\da-f]{3,8}|(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark|var)\(.+\)|transparent|currentcolor|[a-z]+)$/iu;
// hygiene-ignore single-use -- Keep the font and shared radius token predicate compiled across all declarations.
const FONT_TOKEN = /^(?:--(?:font|text|leading|tracking)(?:-[\w-]+)?|--[\w-]+-(?:font|leading|tracking)(?:-[\w-]+)?|--(?:terra-)?radius(?:-(?:sm|md|lg|xl|small|medium|large))?)$/u;
// hygiene-ignore single-use -- Compile the exact shared palette scale matcher once for all theme declarations.
const SCOPED_PALETTE_TOKEN = /^--(?:primary|secondary|gray|grey|accent|success|warning|caution|danger|error|info|neutral)-(?:[1-9]|1[0-2])$/u;
// hygiene-ignore single-use -- Reuse the palette name matcher for all global custom property declarations.
const PALETTE_TOKEN =
	/^(?:--(?:color|colour|palette|primary|secondary|gray|grey|accent|success|warning|caution|danger|error|info|neutral|surface|foreground|background|border|font|text|leading|tracking|radius)(?:-|$)|--[\w-]+-(?:color|colour|background|foreground|border|font|fill|stroke)(?:-|$))/u;
const RGB_TOKEN = /^\d{1,3}(?:\s+\d{1,3}){2}$/u;
// hygiene-ignore single-use -- Compile the Tailwind theme namespace predicate once for all framework tokens.
const FRAMEWORK_TOKEN =
	/^--(?:\*|color|font|text|font-weight|tracking|leading|breakpoint|container|spacing|radius|shadow|inset-shadow|drop-shadow|blur|perspective|aspect|ease|animate|default)(?:-|$)/u;
const GLOBAL_APPLY =
	/^(?:font-[\w-]+|leading-[\w-]+|tracking-[\w-]+|text-(?:xs|sm|base|lg|xl|[2-9]xl|(?:primary|secondary|gray|grey|accent|success|error|warning|caution|neutral|black|white|transparent|current)(?:-[\w-]+)?)(?:\/\d+)?|bg-(?:primary|secondary|gray|grey|accent|success|error|warning|caution|neutral|black|white|transparent|current)(?:-[\w-]+)?(?:\/\d+)?|antialiased|subpixel-antialiased|italic|not-italic|underline|no-underline|line-through|uppercase|lowercase|capitalize|normal-case)$/u;
// hygiene-ignore single-use -- Reuse the compiled prose layout exclusion across every rich-text declaration.
const PROSE_LAYOUT =
	/^(?:position|inset(?:-[a-z-]+)?|top|right|bottom|left|z-index|transform(?:-[a-z-]+)?|translate|rotate|scale|flex(?:-[a-z-]+)?|grid(?:-[a-z-]+)?|align-items|align-content|justify-items|justify-content|animation(?:-[a-z-]+)?|transition(?:-[a-z-]+)?|filter|backdrop-filter|isolation|pointer-events)$/u;
const PROSE_UTILITY_LAYOUT =
	/^(?:flex|inline-flex|grid|inline-grid|absolute|relative|fixed|sticky|static|isolate|isolation-auto|(?:z|inset|top|right|bottom|left|translate|rotate|scale|animate|transition|transform|backdrop|pointer-events|justify|items|content|grid|flex)-.+)$/u;
// hygiene-ignore single-use -- Compile the exact single-declaration exception syntax once for all CSS nodes.
const EXEMPTION = /^hygiene-ignore css-architecture -- (?:host-integration|browser-only|external-markup|no-script):\s+\S.{9,}$/u;
// hygiene-ignore single-use -- Allocate the finite exact-equivalence utility lookup once, not for every diagnostic.
const SIMPLE_UTILITIES: Readonly<Record<string, string>> = {
	'display:flex': 'flex',
	'display:inline-flex': 'inline-flex',
	'display:grid': 'grid',
	'display:inline-grid': 'inline-grid',
	'display:block': 'block',
	'display:inline': 'inline',
	'display:inline-block': 'inline-block',
	'display:none': 'hidden',
	'position:relative': 'relative',
	'position:absolute': 'absolute',
	'position:fixed': 'fixed',
	'position:sticky': 'sticky',
	'position:static': 'static',
	'flex-wrap:wrap': 'flex-wrap',
	'flex-wrap:nowrap': 'flex-nowrap',
	'flex-direction:column': 'flex-col',
	'flex-direction:row': 'flex-row',
	'align-items:center': 'items-center',
	'justify-content:center': 'justify-center',
	'justify-content:space-between': 'justify-between',
	'overflow:hidden': 'overflow-hidden',
	'overflow:auto': 'overflow-auto',
	'overflow:visible': 'overflow-visible',
	'isolation:isolate': 'isolate',
	'pointer-events:none': 'pointer-events-none',
	'pointer-events:auto': 'pointer-events-auto',
	'width:100%': 'w-full',
	'height:100%': 'h-full',
	'min-width:0': 'min-w-0',
	'min-height:0': 'min-h-0',
};

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

/**
 * Classifies every branch of a parsed selector. Unrecognized or mixed selectors
 * must stay component-local, even when one branch looks global.
 *
 * @param rule CSS selector (including nested selectors).
 * @param proseClasses Configured classes identifying authored rich-text content.
 * @param proseParent Whether the containing selector is already prose-scoped.
 *
 * @return The common semantic scope of every selector branch.
 */
function selectorScope(rule: Rule, proseClasses: readonly string[], proseParent: boolean): CssScope {
	/**
	 * Classify a single branch; only a positive prose selector establishes content scope.
	 *
	 * @param selector Parsed selector branch.
	 * @param inherited Whether a parent is already prose scoped.
	 *
	 * @return Classified semantic scope.
	 */
	const branchScope = (selector: selectorParser.Selector, inherited: boolean): CssScope => {
		let prose = inherited;
		let contentOnly = true;
		let base = !inherited;
		let baseAnchor = false;
		for (const node of selector.nodes) {
			if (node.type === 'class') {
				if (proseClasses.includes(node.value)) prose = true;
				else if (node.value !== 'p') contentOnly = false;
				if (!THEME_CLASSES.has(node.value) && !TYPOGRAPHY_CLASSES.has(node.value)) base = false;
				else baseAnchor = true;
			} else if (node.type === 'tag') {
				if (!PROSE_TAGS.has(node.value.toLowerCase())) contentOnly = false;
				if (!GLOBAL_TAGS.has(node.value.toLowerCase())) base = false;
				else baseAnchor = true;
			} else if (node.type === 'attribute') {
				if (!CONTENT_ATTRS.has(node.attribute) && !(node.attribute === 'role' && node.value === 'checkbox')) contentOnly = false;
				if (!THEME_ATTRS.has(node.attribute)) base = false;
				else baseAnchor = true;
			} else if (node.type === 'id') {
				contentOnly = false;
				base = false;
			} else if (node.type === 'combinator') {
				base = false;
				if (node.value.trim() === '+' || node.value.trim() === '~') contentOnly = false;
			} else if (node.type === 'pseudo') {
				if (node.value === ':root' || node.value === '::selection') baseAnchor = true;
				else if (node.value === ':is' || node.value === ':where') {
					const alternatives = node.nodes.map(p => branchScope(p, inherited));
					if (alternatives.length && alternatives.every(s => s === 'prose')) prose = true;
					else if (!node.nodes.every(p => branchScope(p, true) === 'prose')) contentOnly = false;
					if (alternatives.length && alternatives.every(s => s === 'base')) baseAnchor = true;
					else base = false;
				} else {
					// A theme selector such as :root:not(.light, .dark) is still a global theme.
					if (!(node.value === ':not' && node.nodes.length && node.nodes.every(p => p.nodes.every(i => i.type === 'class' && THEME_CLASSES.has(i.value))))) base = false;
					// Negation never establishes positive prose scope; it can only narrow existing content.
					if (node.value === ':has' && !node.nodes.every(p => branchScope(p, true) === 'prose')) contentOnly = false;
				}
			} else if (node.type === 'universal') baseAnchor = true;
			else if (node.type === 'nesting') base = false;
		}
		return prose && contentOnly ? 'prose' : base && baseAnchor ? 'base' : 'component';
	};
	try {
		const scopes = selectorParser()
			.astSync(rule.selector)
			.nodes.map(s => branchScope(s, proseParent));
		return scopes.length > 0 && scopes.every(s => s === 'prose') ? 'prose' : scopes.length > 0 && scopes.every(s => s === 'base') ? 'base' : 'component';
	} catch {
		return 'component';
	}
}

// hygiene-ignore single-use -- Keep the pure base declaration policy separate from traversal so token and typography semantics retain their named typed contract.
/**
 * Recognizes globally shared colour/typography declarations without treating arbitrary
 * local custom properties or background images as global tokens.
 *
 * @param dec Parsed declaration.
 *
 * @return Whether it belongs to a global base/theme selector.
 */
function baseDec(dec: Declaration): boolean {
	const prop = dec.prop.toLowerCase();
	const val = dec.value.trim();
	if (prop.startsWith('--')) {
		if (FONT_TOKEN.test(prop)) return true;
		return RGB_TOKEN.test(val) || /^#(?:[\da-f]{3}|[\da-f]{6}|[\da-f]{8})$/iu.test(val) || (PALETTE_TOKEN.test(prop) && COLOUR_VAL.test(val));
	}
	return TYPOGRAPHY.test(prop) || COLOUR.test(prop) || (prop === 'background' && COLOUR_VAL.test(val));
}

// hygiene-ignore single-use -- Preserve one typed PostCSS ancestry traversal boundary for both selector and at-rule ordering.
/**
 * Finds the ordered CSS rule and at-rule context of a declaration or @apply.
 *
 * @param node Parsed PostCSS node.
 *
 * @return Ancestor selectors and framework directive names.
 */
function ctx(node: ChildNode): { rules: Rule[]; directives: AtRule[] } {
	const rules: Rule[] = [];
	const directives: AtRule[] = [];
	for (let parent: Container | Root | Document | undefined = node.parent; parent; parent = parent.parent) {
		if (parent.type === 'rule') rules.unshift(parent as Rule);
		else if (parent.type === 'atrule') directives.unshift(parent as AtRule);
	}
	return { rules, directives };
}

/**
 * Audits authored CSS with PostCSS, using selector ASTs to distinguish prose, theme
 * and component ownership. The result is diagnostic-only; no CSS is rewritten.
 *
 * @param file Repository-relative stylesheet path.
 * @param src CSS text.
 * @param proseClasses Semantic rich-text root classes (defaults to prose).
 *
 * @return Source-located architecture failures.
 */
export function inspectCssArchitecture(file: string, src: string, proseClasses: readonly string[] | string = ['prose']): CssArchitectureFinding[] {
	const findings: CssArchitectureFinding[] = [];
	let root;
	try {
		root = parse(src, { from: file });
	} catch (err) {
		const detail = err as { line?: number; column?: number; reason?: string };
		return [
			{ file, line: detail.line ?? 1, column: detail.column ?? 1, selector: '(stylesheet)', property: '(syntax)', message: 'CSS cannot be structurally audited: ' + (detail.reason ?? String(err)) },
		];
	}
	const module = file.endsWith('.module.css');
	root.walk(node => {
		if (node.type !== 'decl' && !(node.type === 'atrule' && node.name === 'apply')) return;
		const prev = node.prev();
		if (prev?.type === 'comment' && EXEMPTION.test(prev.text.trim())) return;
		const { rules, directives } = ctx(node);
		const names = directives.map(d => d.name.toLowerCase());
		const direct = rules.length === 0;
		// Keyframe bodies and native @font-face/@property descriptors cannot be represented on an element.
		if (names.some(n => /^(?:-webkit-)?keyframes$/u.test(n)) || (direct && names.some(n => n === 'font-face' || n === 'property' || n === 'font-feature-values' || n === 'font-palette-values')))
			return;
		if (!module && node.type === 'decl' && SCOPED_PALETTE_TOKEN.test(node.prop) && (COLOUR_VAL.test(node.value.trim()) || RGB_TOKEN.test(node.value.trim()))) return;
		if (!module && node.type === 'decl' && direct && names.includes('theme') && (FRAMEWORK_TOKEN.test(node.prop) || node.prop === '--*')) return;
		let scope: CssScope = 'component';
		if (!module) {
			for (const [index, rule] of rules.entries()) {
				if (index > 0 && scope === 'component') break;
				scope = selectorScope(rule, typeof proseClasses === 'string' ? [proseClasses] : proseClasses, scope === 'prose');
			}
			if (names.includes('utility')) scope = 'component';
		}
		if (scope === 'prose') {
			if (node.type === 'decl' && !PROSE_LAYOUT.test(node.prop) && !(node.prop === 'display' && /(?:flex|grid)/u.test(node.value))) return;
			if (
				node.type === 'atrule' &&
				node.params
					.trim()
					.split(CSS_WHITESPACE_REGEX)
					.every(val => !PROSE_UTILITY_LAYOUT.test(val.split(':').at(-1) ?? val))
			)
				return;
		}
		if (
			scope === 'base' &&
			(node.type === 'decl'
				? baseDec(node)
				: node.params
						.trim()
						.split(CSS_WHITESPACE_REGEX)
						.every(
							val =>
								GLOBAL_APPLY.test(val.split(':').at(-1) ?? val) ||
								/^(?:text-pretty|text-balance|tracking-\[[^\]]+\]|border-(?:primary|gray|grey|secondary|accent|transparent|current)(?:-[\w-]+)?)$/u.test(val.split(':').at(-1) ?? val),
						))
		)
			return;
		const selector = [...directives.map(r => '@' + r.name + (r.params ? ' ' + r.params : '')), ...rules.map(r => r.selector)].join(' → ') || '(stylesheet)';
		const prop = node.type === 'decl' ? node.prop : '@apply';
		const suggestion = node.type === 'decl' && !node.important ? SIMPLE_UTILITIES[prop.toLowerCase() + ':' + node.value.trim()] : undefined;
		findings.push({
			file,
			line: node.source?.start?.line ?? 1,
			column: node.source?.start?.column ?? 1,
			selector,
			property: prop,
			message:
				selector +
				': ' +
				prop +
				' — ' +
				(module ? 'CSS module styles must be owned by the rendering component.' : 'Only global prose, colour/theme tokens and typography belong in stylesheets.') +
				' Use inline Tailwind on the owning element, preserving state and responsive variants.' +
				(suggestion ? ' Candidate utility: ' + suggestion + '.' : ''),
			...(suggestion ? { suggestion } : {}),
		});
	});
	return findings;
}

/**
 * Reports CSS architecture findings in the shared authored-source scope.
 *
 * @param cfg Repository configuration with the explicit CSS architecture policy.
 *
 * @return Blocking findings sorted by source path and declaration position.
 */
export function cssArchitectureFindings(cfg: HygieneCfg): CssArchitectureFinding[] {
	if (!cfg.cssArchitecture || cfg.enabledChecks?.['css-architecture'] === false) return [];
	const configured = cfg.cssArchitecture.globalsPath;
	if (configured !== undefined && (typeof configured !== 'string' || !/^(?:(?!\.{1,2}\/)[^/:\\]+\/)*globals\.css$/u.test(configured)))
		throw new Error('cssArchitecture.globalsPath must be a repository-relative canonical path named globals.css.');

	// The inventory is independent of declaration comments and duplicate/overlapping configured roots.
	const files = [...new Set(srcFiles({ ...cfg, extensions: ['.css', '.less', '.sass', '.scss', '.styl'] }))];
	const globals: string[] = [];
	for (const file of files) if (basename(file) === 'globals.css') globals.push(file);
	const canonical = configured ? resolve(cfg.root, configured) : globals.length === 1 ? globals[0] : undefined;
	const findings: CssArchitectureFinding[] = [];
	for (const file of files) {
		const display = displayPath(cfg, file);
		if (file !== canonical)
			findings.push({
				file: display,
				line: 1,
				column: 1,
				selector: '(stylesheet)',
				property: '(stylesheet)',
				message:
					!configured && globals.length > 1 && basename(file) === 'globals.css'
						? 'Multiple authored globals.css files found. Keep only one canonical globals.css, or configure its exact repository-relative path; move local styling into inline Tailwind.'
						: 'Only ' +
							(configured ?? 'one authored globals.css') +
							' may be an application stylesheet. Remove CSS modules and additional authored stylesheets; move local styling into inline Tailwind on the owning element.',
			});
		if (extname(file) === '.css') findings.push(...inspectCssArchitecture(display, readFileSync(file, 'utf8'), cfg.cssArchitecture.proseClasses ?? cfg.cssArchitecture.proseClass));
	}
	for (const location of embeddedStyleLocations(cfg))
		findings.push({
			...location,
			selector: '<style>',
			property: '(embedded stylesheet)',
			message: 'Authored <style> elements are prohibited. Move local styling into inline Tailwind on its rendering element, and retain only permitted global definitions in the single globals.css.',
		});
	return findings.sort((l, r) => l.file.localeCompare(r.file) || l.line - r.line || l.column - r.column);
}
