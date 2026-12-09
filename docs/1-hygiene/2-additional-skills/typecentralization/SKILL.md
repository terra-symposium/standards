---
name: typecentralization
description: Group, merge, name, and document shared TypeScript contracts after Hygiene centralization.
metadata:
  related-files:
    - packages/hygiene/src/capabilities/documentation/lib/documentation.ts
    - packages/hygiene/tests/capabilities/documentation/diagnostics.test.mjs
skill: true
---

# Typecentralization

Use this skill after running the configured `type-centralization` check, when the shared type registry is being created or reorganized.

## Workflow

1. Read repository instructions, the Hygiene configuration, the target `types.ts`, and the closest source usages.
2. Run `hygiene type-centralization --all --warn` to record the current inventory.
3. Run `hygiene type-centralization --all --fix` to move declarations and repeated inline shapes.
4. Curate the target registry by domain. Search for repeated properties, nested object literals, unions, and other structural shapes across every declaration. Extract a named shared type whenever the same contract appears more than once, even when all of its uses are inside the types registry and no other source file imports it. Merge equivalent types, replace generated placeholder names with names drawn from the real contract, and update all imports.
5. Add concise, accurate TSDoc to every exported type. Write each description from its actual contract and uses.
6. Run the check again in `--warn` mode, then run formatting, documentation, and TypeScript checks for the configured scope.

## Registry rules

- Divide a centralized registry into multiple file sections, each named for a meaningful type domain and marked with the repository's canonical section banner. Do not put all declarations under one broad `TYPES` section. A domain banner is a file section; TSDoc describes an individual declaration.
- Choose section boundaries from ownership and responsibility, not from the mechanics of the declarations. Top-level `src` folders are a useful starting point, but split a large source area into substantial domains when that helps navigation. Use established domain structures when they fit. For a concrete Terra example, see `website/astro/src/lib/types/flow.ts` for its type domains and `website/astro/src/lib/types/schedule-page.ts` for a focused domain registry.
- Add concise comment groups inside each domain section when that domain contains distinct responsibilities. Use single-line `// GROUP` labels, order sibling groups alphabetically, and sort declarations by type name within each group.
- Keep declarations within a group contiguous: do not put blank lines between a declaration and the next declaration's TSDoc. Put no blank line between a group label and its first TSDoc. Separate groups with a blank line. Hygiene checks the group boundary spacing.
- Add a section only when it groups a substantial set of related declarations or makes the registry easier to scan. Do not make a section or group for every individual type, import category, or arbitrary kind such as “misc”. Avoid one giant undifferentiated section and many tiny sections.
- Use concise, consistent section headings, such as `ACTIONS`, `DOCUMENTS`, and `THEMES`. Order sibling sections alphabetically. Sections use canonical banners; groups use single-line comment labels.
- Put each declaration in one domain. Do not duplicate it under multiple headings to reflect multiple callers.
- Merge declarations when their TypeScript contracts are equivalent and their uses share the same meaning. Prefer the existing public type with the clearest contract. Reuse a broader type only when it preserves each caller's constraints.
- Remove repeated structure as far as the contracts allow. Two or more uses are enough reason to extract a concise, domain-named helper type; it does not need consumers outside the types folder. Apply this to repeated property sets and nested shapes as well as whole declarations. Avoid preserving inline duplication just to avoid a helper declaration.
- Leave a shape inline when it has only one use and no useful domain name or independent contract; avoid helper aliases created only to shorten one declaration.
- Use `Partial`, `Pick`, and `Omit` to derive shared optional subsets where that preserves the contract. Do not apply `Partial` to an entire discriminated union or its required base: keep each variant's discriminant, required data, and constraints required.
- Keep types separate when their meaning, lifecycle, ownership, or permitted values differ, even if their shapes currently match.
- Name types from their domain and contract. Replace hash names, `Shared` prefixes, file-derived names, and other migration placeholders with concise, specific names.
- Give each exported type a short TSDoc sentence describing what it models or guarantees. Do not use generated text such as “Reused structural type shared by N declarations”; do not repeat the type name or describe the act of sharing.
- When `multilineTsdoc` is enabled, write a tag-free, single-paragraph description on one line (`/** Optional custom event details. */`). Keep comments with tags, multiple paragraphs, or structured examples multiline.
- Keep aliases only when they provide a useful domain name, public compatibility, or a distinct derived contract. Remove pass-through aliases that add none of these.
- Use static type imports at the top of the registry. Do not leave `import("...")` type expressions or self-imports in the central file.
- Preserve comments that explain constraints or compatibility. Rewrite source-order headings that no longer describe the registry.

### Domain section example

```ts
/*//////////////////////////////////////////////////
ACTIONS
//////////////////////////////////////////////////*/

// ALERTS
/** Content shown by a status alert. */
export type AlertProps = ...;
/** Data accepted by an alert. */
export type AlertData = ...;

// BUTTON ACTIONS
/** Styling and state accepted by the shared action button. */
export type ButtonProps = ...;
/** Supported action button sizes. */
export type ButtonSize = ...;

/*//////////////////////////////////////////////////
DOCUMENTS
//////////////////////////////////////////////////*/

// TEMPLATES
/** Options used to generate a letter document. */
export type LetterDocumentOptions = ...;
```

Each banner starts a file section named for the responsibility shared by the declarations beneath it. Each section contains one or more groups, with no blank lines inside a group. Do not add a broad `TYPES` wrapper around these sections. If the repository's main source areas or established domains differ, use those instead of copying these example labels.

### Reuse repeated shapes

When union branches repeat fields, extract the common contracts even if they are only reused inside the types registry. Keep variant-specific fields on their own branch. For example, mapped input and textarea fields repeated name, disabled, value, callback, placeholder, and length fields:

```ts
// Before
type InputField = MappedFormFieldBase & {
  type: "input";
  name?: string;
  disabled?: boolean;
  control?: never;
  defaultValue?: string;
  value?: string;
  onValueChange?: (value: string) => void;
  placeholder?: string;
  minLength?: number;
  maxLength?: number;
};
type TextareaField = MappedFormFieldBase & {
  type: "textarea";
  name?: string;
  disabled?: boolean;
  control?: never;
  defaultValue?: string;
  value?: string;
  onValueChange?: (value: string) => void;
  placeholder?: string;
  minLength?: number;
  maxLength?: number;
  rows?: number;
};
```

```ts
// After
/** Shared optional identity and control-state fields. */
export type MappedFormFieldControlProps = Partial<{
  name: string;
  disabled: boolean;
  control: never;
}>;
/** Shared optional current and initial values with their change handler. */
export type MappedFormFieldValueProps<Value> = Partial<{
  defaultValue: Value;
  value: Value;
  onValueChange: (value: Value) => void;
}>;
/** Shared optional placeholder and text-length limits. */
export type MappedFormFieldTextProps = Partial<{
  placeholder: string;
  minLength: number;
  maxLength: number;
}>;
type InputField = MappedFormFieldBase &
  MappedFormFieldControlProps &
  MappedFormFieldValueProps<string> &
  MappedFormFieldTextProps & { type: "input" };
type TextareaField = MappedFormFieldBase &
  MappedFormFieldControlProps &
  MappedFormFieldValueProps<string> &
  MappedFormFieldTextProps & { type: "textarea"; rows?: number };
```

These helpers remove duplication within the registry; they do not need consumers elsewhere. Generic value helpers preserve the distinct value types of text and numeric controls. Keep repeated shapes separate only when the apparent match hides a real difference in meaning or constraints.

## Review

Compare each proposed merge at its use sites and verify assignability in both directions where the types are intended to be equivalent. Inspect public exports and test fixtures before changing names. Do not collapse types based only on matching property names or matching text when their callers rely on different constraints.

Finish with a zero-finding `--warn` run and successful configured source type checking. Report unrelated pre-existing failures separately.
