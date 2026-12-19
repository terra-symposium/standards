---
name: conditional-rendering
title: Conditional render bodies
description: Extract conditional JSX bodies from function returns into named subcomponents.
metadata:
  related-files:
    - docs/1-hygiene/2-additional-skills/hygiene/SKILL.md
skill: true
---

# Conditional render bodies

Use this skill during source readability reviews and Hygiene runs that include React or Astro UI source.

## Rule

When a function return contains a conditional JSX body, define that body as a named subcomponent before the parent return and render the subcomponent from the return. Apply the rule to ternary branches, logical-AND branches, and conditional fragments. Keep the condition at the call site when it describes whether a view is present; pass the values the subcomponent needs as typed props.

```tsx
function Panel({ record }: { record: RecordData | null }) {
	return <section>{record && <RecordDetails record={record} />}</section>;
}

function RecordDetails({ record }: { record: RecordData }) {
	return <dl>{/* record details */}</dl>;
}
```

Place subcomponents at module scope and give each the minimum typed props it needs. Preserve hooks in components, event boundaries, keys, accessibility names, and the existing condition and copy. Do not extract value selection, class names, or attributes; they are not conditional render bodies. Even a one-element JSX body is extracted when it is conditionally rendered.

## Review

1. Inventory conditional JSX in every requested source file, including nested returns.
2. Classify each match as a render body or a value-only conditional. Record exceptions such as one-primitive output or framework constraints.
3. Extract each qualifying body into a named subcomponent with explicit props and keep the original condition at its call site.
4. Compare rendered copy, semantics, event handlers, state ownership, and accessibility before and after.
5. Run formatting, type, focused component tests, and the repository's configured Hygiene gate. Review every changed hunk and verify that no conditional render body remains in the audited scope.
