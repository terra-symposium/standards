---
name: non-native-architecture
title: Non-native Architecture
description: Keep UI behavior in Terra components and actions, with one flat styles directory.
metadata:
  related-files:
    - packages/hygiene/src/capabilities/patterns/lib/non-native-architecture.ts
    - packages/hygiene/tests/capabilities/patterns/non-native-architecture.test.mjs
    - packages/hygiene/hygiene.schema.json
skill: true
---

# Non-native Architecture

Use this skill when building, moving, or reviewing source that renders user interfaces or owns server behavior. Run the Hygiene package's `non-native-architecture` check after the source inventory is in place and again after fixing it.

## Architecture rules

- Compose interactive UI from React components and Terra Styling controls. Keep reusable behavior in component modules; keep data, server mutations, and HTTP handling in Astro actions or API modules.
- Do not add inline `<style>` or `<script>` tags, native `<dialog>` elements, or `.html`/`.htm` page files. Use component and action/API modules, and external stylesheets instead.
- Put every authored stylesheet directly in `src/styles/`. Do not create feature subdirectories or leave stylesheet files beside pages, components, or actions.
- Keep one stylesheet per component or feature where a stylesheet is needed. Use a stable descriptive filename such as `about-profile.module.css`; import it from the component it styles. Keep `globals.css` for site-wide tokens, fonts, reset, and defaults.
- Prefer Terra palette, hue helpers, tokens, and component variants over locally redefined colors or controls.
- Keep presentation concerns close in purpose to the component while keeping the physical CSS file in the one flat styles directory. Avoid page-wide catch-all stylesheets.
- Keep scripts for build, validation, and command-line work. Put browser behavior in React components and request or data behavior in Astro actions/API modules.

## Required native elements

If a platform or search-engine contract requires a native element, put a reasoned ignore immediately before that element using the comment syntax of its file:

```tsx
{/* hygiene-ignore non-native-architecture -- Search engines require JSON-LD in a script element. */}
<script type="application/ld+json" />
```

```astro
<!-- hygiene-ignore non-native-architecture -- The vendor embed requires a native script element. -->
<script src="https://vendor.example/embed.js"></script>
```

For a required `.html` file, place the same directive in a file comment. An exemption applies only to the named rule and must state the platform requirement; do not use it to preserve convenience or avoid a component conversion.

## Run and repair

```sh
pnpm exec hygiene non-native-architecture --all --warn
```

Review every finding and move each stylesheet to a direct child of `src/styles/`. Update imports at the component that owns the style. Replace inline scripts and native controls with component or action/API architecture. Re-run the focused check, then the repository's full `hygiene:all`, tests, and build. Review the complete diff so file moves preserve behavior and media queries.

## Package contract

The `non-native-architecture` check lives in `@terra-symposium/hygiene`. Configure it in `hygiene.json`:

```json
{
  "nonNativeArchitecture": {
    "stylesDirectory": "src/styles"
  }
}
```

Optional settings can select stylesheet/source extensions or exclude generated and vendor-owned paths. The flat-directory rule has no per-file ignore; a stylesheet must be moved or excluded through an explicit repository setting when it is generated or vendored.
