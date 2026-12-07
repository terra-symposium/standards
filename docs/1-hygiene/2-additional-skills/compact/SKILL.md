---
name: compact
description: Compact source structure, shared UI classes, and generated files safely.
skill: true
---

# Compact

Use this skill for behavior-preserving source compaction and safe removal of unused generated output. Read the [complete workflow](/1-hygiene/2-additional-skills/compact/) and inspect the current repository instructions and working tree before editing.

When compacting Docs Markdown or MDX, preserve registered blocks and their data. Read the Docs [Leaf authoring guide](/0-consumer/1-authoring/1-leaf/) and [Blocks reference](/0-consumer/1-authoring/2-blocks/), then inspect the Nodes fixture and target host. Use `<Nodes>` for process flows, dependencies, hand-offs, or state transitions; never replace it with styled HTML, text arrows, or SVG. Follow the documented file-specific syntax: Markdown uses JSON array attributes; MDX uses JavaScript array props. Keep objects on one line, use the matching Prettier ignore only when needed, and verify the rendered diagram.

## Prefer shared styling components

Before adding CSS or hand-built markup for a familiar UI pattern, inspect the established Terra Styling components and use the matching component. For example,
render an `Avatar` with `AvatarFallback` for initials instead of a styled badge or custom circle. Terra components are already styled: use their variants, sizes, and
default typography without adding utility classes that restate their appearance. Add `className` to a Terra component only for necessary outer layout or geometry
that its API does not expose. Put local layout and product-specific presentation utilities on native elements. Keep custom CSS only for a genuine requirement that
neither the Terra API nor utilities express.

Treat this as a required whole-scope audit, not a one-example fix. Before finishing a touched feature, inventory every `className` on Terra components and every
feature-specific CSS selector. For each one, check the component API first; remove redundant classes and delete the CSS they replace. Remove style-only class names
even when they are used once. Retain a local class only when it expresses necessary native-element layout, responsive geometry, a genuine interaction state, or an
integration contract that cannot be stated inline. Check all views, dialogs, empty/error states, and breakpoints in the feature, then search again for stale
feature-specific selectors. Do not claim the audit is complete while a redundant class or its CSS remains elsewhere in scope.

## Remove style-only wrappers

Do not create or retain a component that only forwards props or children to a Terra component while supplying a default `variant`, `size`, `className`, or other presentation prop. Use the Terra component directly and state the chosen prop at each call site. Repeated use is not sufficient reason for a wrapper; the wrapper must add behavior or a semantic contract that the Terra component does not already provide, such as state, validation, accessibility wiring, or a distinct interaction. Names such as `SurfaceInput`, `SurfaceSelect`, and `SurfaceDialogContent` do not add behavior by themselves. Preserve intended appearance when removing a wrapper by carrying its props to the direct Terra component. Do not hide a style-only wrapper behind a hygiene exception.

## Mapped form controls

For related inputs, selects, and checkboxes in a form, dialog, or popover, prefer the shared `MappedFormFields` field list over repeated control, label, and option JSX. Keep options data-driven, add conditional fields with array spreads, and put each control's existing state update or callback on its field. Use `control` for a specialized shared component when the mapped field API does not expose its variant or size. Keep standalone buttons and compound interactions as components. Run `hygiene mapped-form-fields` over the touched UI scope; a nearby `hygiene-ignore mapped-form-fields -- reason` is reserved for a deliberate case where fields must remain separate. Verify labels, keyboard behavior, and responsive layout after compacting.

```tsx
<MappedFormFields
  layout="inline"
  fields={[
    ...(board.savedViews.length
      ? [
          {
            label: "Saved views",
            labelClassName: "sr-only",
            control: (
              <FormSelect
                ariaLabel="Saved views"
                size="xs"
                variant="gray-tonal"
                value=""
                placeholder="Open a saved view…"
                onValueChange={applySavedView}
                options={board.savedViews.map((view) => ({
                  value: view.id,
                  label: `${view.name} · ${view.kind}`,
                }))}
              />
            ),
          },
        ]
      : []),
    {
      type: "checkbox",
      label: "Show archived",
      checked: state.showArchived,
      orientation: "horizontal",
      onCheckedChange: (checked) => {
        setState((curr) => ({ ...curr, showArchived: checked }));
        setViewOptsOpen(false);
      },
    },
    ...(board.templates.length
      ? [
          {
            label: "Start from a template",
            labelClassName: "sr-only",
            control: (
              <FormSelect
                ariaLabel="Start from a template"
                size="xs"
                variant="gray-tonal"
                value={currTemplate}
                placeholder="Start from a template…"
                className="max-[760px]:[width:100%]"
                onValueChange={useTemplate}
                options={board.templates.map((template) => ({
                  value: template.id,
                  label: template.name,
                }))}
              />
            ),
          },
        ]
      : []),
  ]}
/>
```

## Source section layout

When compacting a source file, inspect every declaration in the file and keep related declarations together under the canonical section banners. Do not treat Hygiene's import subheadings as source section banners; `// COMPONENTS` inside `IMPORTS` labels imported bindings only.

- Keep all module-level type declarations together in one `TYPES` section immediately after `IMPORTS`, before configuration and component implementations. Preserve declaration order where types depend on earlier declarations, and keep function-local types local when moving them would change scope.
- Put module-level static configuration and reusable data such as option lists, initial records, and constants in a populated `CONFIG` section after `TYPES`. Keep executable initialization and values whose ordering affects runtime behavior in place.
- In Astro frontmatter, place prop interfaces or aliases in `TYPES`, then put `Astro.props` destructuring and other frontmatter values in `CONFIG` after imports and types. When there are no types, put `CONFIG` immediately after the imports. Add `CONFIG` to route frontmatter when it derives values such as route params.
- Add a `COMPONENTS` banner after the import area and before the first component implementation. Keep component TSDoc attached below that banner. Do not leave the banner empty when the file has no component implementation.
- Keep React state hooks inside their component under one `// STATES` group near the start of the component. Never move hooks into module-level `CONFIG`.
- Review the whole file after each move so there are no duplicate or empty section banners, scattered top-level types, or configuration declarations stranded between component sections. Preserve comments with the declarations they explain.

Hygiene automatically groups top-level TypeScript interfaces and aliases under one `TYPES` section after imports, inserts missing `COMPONENTS` banners for JSX components, and adds Astro frontmatter `TYPES`/`CONFIG` banners in order. Review moves to keep declaration comments attached and runtime initialization order intact.
