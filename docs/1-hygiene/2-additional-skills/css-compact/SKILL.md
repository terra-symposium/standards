---
name: css-compact
description: Audit CSS ownership, migrate component styles to inline Tailwind, retain shared theme typography and prose, and verify selector and visual parity with Hygiene.
metadata:
  related-files:
    - src/styles/globals.css
    - src/components/workspace/hosted.tsx
    - src/components/workspace/editor.tsx
    - docs/1-developer/3-component/2-styling.md
    - tests/workspace/browser/static-source.spec.ts
---

# CSS Compact

Use this skill when editing CSS, styling components, pruning stylesheets, or renaming styling hooks. Keep CSS compact by putting component-level styling in inline Tailwind utilities and reserving the one authored application stylesheet, `globals.css`, for shared prose, color tokens, and typography.

## Rule

An application may have **zero or one authored stylesheet, named `globals.css`**. Use that canonical entry only for shared color and theme variables, typography, semantic prose, required framework directives, necessary global keyframes, and narrowly justified CSS-only behavior that cannot be expressed clearly and reliably with Tailwind. Every local component style belongs in its rendering component’s `className` as native Tailwind utilities. Do not create CSS modules (`*.module.css`), additional route, component, effects, prose, or alternate global stylesheets, including preprocessor stylesheets. Do not use embedded native `<style>` blocks in Astro, HTML, JSX/TSX, Vue, Svelte, or MDX to bypass the one-file rule. Move their actual local declarations to inline utilities and permitted global definitions to the canonical entry. Runtime CSS custom-property values may still be supplied to an owning element using the supported dynamic style prop; this is not the same as an authored embedded stylesheet. Do not move a module’s ordinary layout or appearance rules into `globals.css`; convert their owner to inline Tailwind, preserve behavior, and remove the now-unneeded authored file. The application may import a genuine shared package/framework stylesheet through its canonical entry; generated output and third-party files excluded by the shared authored-source scope are not additional authored app styles.

Do not add a CSS class or selector for ordinary component layout or appearance when Tailwind can express it. This applies even if a class would be shared by a few components. If a genuinely reusable visual pattern needs a named abstraction, compose a shared Terra component or a typed Tailwind variant/class map. Do not create a CSS component class merely to move ordinary layout out of JSX. `@apply` in a module or custom selector is still CSS-owned component styling and does not satisfy this policy.

Use the opt-in Hygiene `css-architecture` check as the enforceable source of both the authored stylesheet inventory and declaration-level diagnostics. It complements, rather than replaces, selector-use, native-architecture, and Tailwind canonical checks. Follow the current project configuration and its emitted selector, property, and location. Do not assume CLI flags or configuration names that are not documented by the rule implementation. Fix each violation or retain a narrow exception with evidence and rationale.

## Enable and run the native rule

In the repository's existing `config/hygiene.json` (or root `hygiene.json`), merge these settings into the existing object. Keep the repository's authored `sourceRoots`; include all actual component and stylesheet roots.

```json
{
	"cssArchitecture": {},
	"enabledChecks": { "css-architecture": true }
}
```

The default file rule accepts no authored stylesheet or exactly one file with basename `globals.css` within the configured authored source/include roots. Two `globals.css` files in different folders are still two authored stylesheets and both are violations. If the app has a known canonical path, explicitly set `"cssArchitecture": { "globalsPath": "astro/src/styles/globals.css" }`. This is a repository-relative path named exactly `globals.css`; it does not enable additional files, CSS modules, alternate names, absolute paths, or traversal. For apps with no CSS, nothing needs to be created. A file-level finding cannot be suppressed by a declaration exception, an empty module, or a stylesheet that contains only otherwise-permitted prose or theme declarations.

The default rich-text root is the positive selector `.prose`. If the application uses a different single semantic content class, set `"cssArchitecture": { "proseClass": "rich-text" }`. For multiple verified content roots (for example Terra’s rendered `.prose` and rich-text `.copy`), use `"cssArchitecture": { "proseClasses": ["prose", "copy"] }` instead, not both properties. The scanner recognizes exact shared palette scale assignments such as `--primary-1: 255 255 255` in global semantic theme scopes, but not CSS module overrides, unrelated custom property names, or rule-local layout. This is a content boundary, not an exemption for application controls or arbitrary descendant classes. The scanner inventories authored CSS and known preprocessor stylesheets under the configured source/include roots even if older extension lists omit `.css`. It checks the entire authored stylesheet inventory and CSS declarations even on a changed-file or explicit-file CLI run: unchanged duplicate globals and forbidden modules must not be hidden by a partial run. The opt-in also adds `.css` to the normalized extension list for changed-file Hygiene. Generated and excluded files are governed by the shared source scope. Do not add exclusions to avoid correcting component styles.

Run the installed updated Hygiene executable from the consumer repository:

```bash
hygiene css-architecture --all
```

The focused command and strict aggregate `hygiene hygiene --all --strict` are blocking on findings. The patterns capability also includes the rule. All are diagnostic-only for CSS architecture; even `--fix` does not rewrite declarations. A file-level finding identifies the prohibited stylesheet at line 1, column 1. A declaration finding identifies file, line, column, selector, property, and a candidate utility only where an exact ordinary mapping is known. Preserve ancestor, responsive, cascade, specificity, and interaction semantics when deciding how to migrate it. Invalid CSS is reported, not silently ignored. The rule also reports actual authored style elements at their source opening tag. Native JSX syntax and template boundaries distinguish style elements from quoted strings, comments, escaped examples, fenced/inline MDX code, and ordinary dynamic style props. When both CSS and non-native architecture are enabled, style elements in CSS-scanned authored files are counted once under CSS architecture; non-native checks still cover their other native controls and files outside that authored scope.

### Exception syntax

Retain only a declaration or `@apply` in the canonical `globals.css` that genuinely requires native CSS. A declaration-level exception does not legalize an additional authored file or module. Nor does it legalize an authored embedded style element; migrate the actual style block rather than adding an ignore comment. Put this comment immediately before that one declaration, within its rule:

```css
.vendor-generated-overlay {
	/* hygiene-ignore css-architecture -- host-integration: Vendor-generated nodes have no authored markup and require this stacking level. */
	z-index: 40;
}
```

Use one of `host-integration` (external library host contract), `external-markup` (content not owned by the component), `browser-only` (native CSS-only behavior with no reliable Tailwind equivalent), or `no-script` (required working JavaScript-free behavior). Follow the category and colon with a concrete reason describing the missing equivalent. The comment applies to one immediately following declaration or `@apply`, not an entire selector, file, or nested rule. A vague reason, a comment above the selector, or a pseudo-element alone does not exempt a declaration. Keep the real test or browser evidence supporting the exception. Keyframe definitions and native font/property descriptors are understood directly; their component-level application still belongs at the use site.

## What belongs where

| Concern | Preferred location | Decision |
| --- | --- | --- |
| Brand palette, semantic colors, theme variables, color schemes | Global CSS or the existing theme configuration | Keep shared tokens in one canonical place. Reference them through existing Tailwind tokens or supported arbitrary values. Do not create component-specific color variables in CSS. Apply semantic colour tokens with utilities at the component; never add raw hex values merely to match a screenshot. |
| Font loading, font families, font weights, shared text scale and line-height | Global CSS or theme configuration | Keep `@font-face` declarations and shared typographic definitions global. Prefer Tailwind utilities at the use site when they express the typography clearly. |
| Shared prose styles | Canonical `globals.css` or an imported genuine shared package prose abstraction | Keep rules that intentionally style a content region’s semantic HTML. Avoid using prose rules to control app layout. |
| Tailwind directives and framework setup | Canonical `globals.css` | Keep required `@import`, `@tailwind`, and supported framework directives in the established entry point. |
| Display, flex, grid, alignment, ordering, gap | Component `className` | Use utilities such as `flex`, `grid`, `items-center`, `justify-between`, `gap-4`, and responsive variants. |
| Width, height, min/max dimensions, spacing, padding | Component `className` | Use utilities and supported arbitrary values. Avoid CSS classes that only wrap a dimension or spacing declaration. |
| Positioning, stacking, overflow, transforms | Component `className` | Use `relative`, `absolute`, `z-*`, `overflow-*`, and transform utilities as appropriate. |
| Borders, radius, shadows, opacity | Component `className` | Use Tailwind utilities, including supported arbitrary values for one-off values. |
| Responsive, hover, focus, active, disabled, and other supported states | Component `className` | Use Tailwind variants such as `md:`, `hover:`, `focus-visible:`, `disabled:`, and `group-*` where their behavior matches the intended selector. |
| Local transitions and animations | Component `className`, with shared definitions only when needed | Express transition properties and animation application with utilities. Put a required shared `@keyframes` definition in `globals.css`; do not use a custom class to duplicate ordinary transition or layout declarations. |
| Pseudo-elements and host or third-party selectors | Canonical `globals.css` only when the selector contract cannot be expressed clearly and reliably in the component | Keep the selector narrow, document who owns the markup or state, and explain why a utility or supported arbitrary variant cannot replace it. |
| No-JavaScript state selectors | Canonical `globals.css` only when required for behavior and an equivalent native Tailwind pattern is unavailable or unverified | Keep the selector scoped to the relevant component or host contract. Verify the behavior before converting it. |

## CSS-only exceptions

An exception is narrow, belongs only inside the canonical `globals.css`, and is tied to a specific constraint. It never authorizes a CSS module or second authored application stylesheet, or creates a general license to keep component layout rules in CSS.

Acceptable candidates include:

- A shared `@keyframes` definition that a component applies with a Tailwind animation utility.
- A no-JavaScript state contract, such as a selector driven by a checked input, when converting to a native Tailwind peer or group pattern would change behavior or is not supported by the project’s Tailwind version.
- A pseudo-element, third-party widget, or host-owned DOM selector that the component cannot attach utilities to and that cannot be targeted reliably with a supported arbitrary variant.

For each exception, record the selector, the relevant consumer or host contract, why Tailwind cannot express it safely, and what alternative was considered. Scope the exception to the smallest selector and property set possible. Keep layout and spacing declarations out of it unless those properties are themselves part of the documented, non-expressible contract.

Prefer an arbitrary variant or utility when it remains readable and matches the actual DOM. Do not introduce an arbitrary variant that depends on fragile markup, reaches unrelated descendants, or obscures a meaningful host contract merely to silence a diagnostic.

## Examples

### Move ordinary layout into the component

Illustrative example:

```css
.card {
	display: grid;
	gap: 1rem;
	padding: 1rem;
}
```

```tsx
<div className="grid gap-4 p-4">
```

This is an example of the policy, not a quoted repository excerpt. For a real conversion, preserve the original computed spacing and responsive behavior. Use the project’s actual spacing tokens if `1rem` does not map to `4`.

### Put responsive and state styling at the use site

```tsx
<button className='w-full rounded-lg px-4 py-2 transition-colors hover:bg-primary-7 focus-visible:outline-2 focus-visible:outline-offset-2 md:w-auto'>Save</button>
```

Keep the behavior in utilities when Tailwind variants express the same selector and state semantics. Confirm the exact focus and responsive behavior rather than assuming a visually similar replacement is equivalent.

### Keep shared typography global

Shared font declarations, semantic heading typography, and content prose rules can remain in global styles when they define a shared site-wide contract. Component layout around those elements still belongs in utilities. Do not use the typography exception to keep margins, widths, flex/grid, or positioning in a named CSS class.

### Keep keyframes, apply animation with a utility

Define a required keyframe once in the canonical `globals.css`, then apply the animation with the project’s supported Tailwind animation utility or configured token. Do not create a component class that also bundles unrelated layout, spacing, or color declarations with the animation.

## Repository examples and review guidance

Use the actual repositories as evidence, but classify each rule by its purpose. A source file’s existence is not proof that every declaration in it is allowed.

### Terra Website

At the referenced `f4bbc98` snapshot, `astro/src/styles/global.css` imports `effects.css` and contains Tailwind directives, Avara and Authentic Sans `@font-face` rules, a `::selection` rule, `:root --radius`, shared `.h1`, `.h2`, and `.h3` typography, global focus-visible and universal border/ring behavior, and keyframe definitions including `slide`, `fade-in`, and `docs-toolbar-sweep`.

Review these declarations individually:

- Preserve font loading and genuinely shared typography under the global typography policy.
- Review `::selection` and the global focus-visible/base rules as shared browser-level behavior. Keep each only while its global scope is intentional and its effect is verified.
- Keep `--radius` only if it is a real shared theme token consumed through the project’s supported theme system. A token declaration does not justify CSS classes that apply radius to individual components.
- Keep shared keyframe definitions when needed; apply them at component use sites with utilities where supported.
- Move component-level spacing, layout, sizing, borders, or other ordinary styling out of global CSS and into utilities.
- The historical `global.css`, `effects.css` and `prose.css` layout is not compliant with the one-file rule. Rename the actual entry to `globals.css`, migrate only legitimate shared effects/prose definitions into it, move every local styling rule into Tailwind at its owner, update imports and remove the additional authored stylesheets after verifying parity.

### Salesphere CRM

In the referenced CRM snapshot, `astro/src/styles/globals.css` contains primary and gray theme variables and `--salesphere-rail-*` variables. Review whether each variable is a shared semantic or theme token and whether its consumers use the canonical token. Component layout is authored in JSX utilities; preserve that architecture when editing styles.

### Salesphere public website

The referenced public website snapshot contains many CSS modules alongside `route-parity.css` and `styles.css`. All authored modules and alternate stylesheets must be eliminated, not blindly concatenated into `globals.css`. Inventory each selector and consumer; one-off, utility-expressible layout belongs in component utilities. Retain only the documented genuinely shared or necessary CSS-only declarations in the single canonical `globals.css`. Preserve a genuine no-JavaScript pricing state selector driven by `:checked` in the canonical `globals.css` with its narrow reason until an equivalent native Tailwind `peer` or other supported behavior is implemented and verified. Do not remove or rewrite a parity rule merely because its name looks redundant; establish its runtime and visual effect first.

## Workflow

1. Inventory all authored stylesheet paths, including modules and legacy/preprocessor files; read the canonical entry, imported stylesheets, Tailwind configuration, and relevant component styles before editing.
2. Find selector definitions and all consumers. Search source, dynamic class construction, tests, scripts, documentation, host contracts, and generated or route-specific markup. Do not rely only on a search for literal class names; inspect conditional and composed class helpers as well.
3. For each selector, record its purpose, consumers, properties, and intended scope. Classify it as global theme/color, typography/prose, framework setup, CSS-only exception, or component styling.
4. Move ordinary component styling to utilities, not to the global file. Consolidate only actual permitted shared definitions into one `globals.css`. Update actual imports, remove extra authored stylesheets after migrating their consumers, and keep legitimate third-party/generated exclusions intact. Preserve semantic behavior, token usage, cascade intent, responsive breakpoints, interaction states, and computed browser geometry.
5. Remove a selector only after confirming that no static, dynamic, test, script, documentation, host, or third-party consumer still depends on it.
6. Rename a selector only after searching every definition and reference, checking for naming collisions, and confirming that any public host or integration contract is preserved.
7. Review the whole-scope `css-architecture` scanner’s actual output. Resolve every file-level violation first by eliminating or correctly consolidating the extra authored file; no declaration comment can bypass that finding. Resolve each diagnostic using its reported path, selector, property, and source location. Do not invent a suppression mechanism. If the implementation supports a documented exception, use only its exact supported form and include the rationale required by that implementation.
8. Review the diff for duplicate utility declarations, stale selectors, specificity changes, unintended global scope, and markup behavior changes.
9. Run the project’s actual stylesheet, style, and application build checks plus relevant tests. Use the exact commands documented by the repository and the implemented rule; do not guess scanner flags.
10. When changing spacing, sizing, breakpoints, layout, or interactive states, verify the relevant browser geometry and computed behavior at affected viewport sizes and states. Confirm that controls, focus indicators, and no-JavaScript flows still work.
11. Run `git diff --check` and inspect the final diff.

## Verification checklist

- [ ] Every component styling selector has been inventoried with its producer, consumers, and purpose.
- [ ] Ordinary layout and appearance use component-level Tailwind utilities.
- [ ] The app has zero or one authored `globals.css`, no CSS modules or additional authored stylesheet, and no local layout rules hidden in the canonical entry. It contains only shared color/theme tokens, typography/prose, framework directives, necessary keyframes, and narrowly documented CSS-only cases.
- [ ] Dynamic class construction, tests, scripts, docs, and host or third-party selectors were checked before pruning or renaming.
- [ ] Responsive variants and interaction states match the original behavior.
- [ ] Computed browser geometry and focus behavior were checked for affected UI.
- [ ] The implemented `css-architecture` rule was run using its documented project command; every diagnostic was resolved or justified under a documented narrow exception.
- [ ] Relevant build and test checks passed.
- [ ] `git diff --check` passed and the final diff was reviewed.

## Scope

Keep this skill focused on CSS architecture, selector lifecycle, and verification. Follow the repository’s existing conventions for components, data flow, and application architecture. Do not use this skill to redesign component or data architecture.
