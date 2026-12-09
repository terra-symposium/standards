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
4. Curate the target registry by domain. Merge equivalent types, replace generated placeholder names with names drawn from the real contract, and update all imports.
5. Add concise, accurate TSDoc to every exported type. Write each description from its actual contract and uses.
6. Run the check again in `--warn` mode, then run formatting, documentation, and TypeScript checks for the configured scope.

## Registry rules

- Keep one populated `TYPES` section, then divide its declarations into comment sections. A comment section is a short heading that marks one cohesive block of related type declarations; it is distinct from the TSDoc attached to each declaration.
- Choose sections from ownership and responsibility, not from the mechanics of the declarations. The top-level `src` folders are a good default boundary: types owned by `src/components` belong together, as do types owned by `src/documents`. Use a more specific domain when it expresses a real shared responsibility, such as branding or forms, or when one domain spans several source folders. Follow an existing domain structure when it fits better.
- Use a section only when it groups related declarations or makes a substantial block easier to scan. Do not make a section for every source file, individual type, import category, or arbitrary kind such as “misc”. Avoid one giant undifferentiated section and many tiny headings.
- Use concise, consistent section headings, such as `// COMPONENTS`, `// DOCUMENTS`, and `// THEMES`. Order sibling sections alphabetically; within each section, keep related declarations together and sort by type name.
- Put the first declaration's TSDoc immediately after its section heading, with no blank line between them. Keep that no-blank-line boundary after single-line section headings; Hygiene checks and fixes this spacing.
- Put each declaration in one domain. Do not duplicate it under multiple headings to reflect multiple callers.
- Merge declarations when their TypeScript contracts are equivalent and their uses share the same meaning. Prefer the existing public type with the clearest contract. Reuse a broader type only when it preserves each caller's constraints.
- Keep types separate when their meaning, lifecycle, ownership, or permitted values differ, even if their shapes currently match.
- Name types from their domain and contract. Replace hash names, `Shared` prefixes, file-derived names, and other migration placeholders with concise, specific names.
- Give each exported type a short TSDoc sentence describing what it models or guarantees. Do not use generated text such as “Reused structural type shared by N declarations”; do not repeat the type name or describe the act of sharing.
- When `multilineTsdoc` is enabled, write a tag-free, single-paragraph description on one line (`/** Optional custom event details. */`). Keep comments with tags, multiple paragraphs, or structured examples multiline.
- Keep aliases only when they provide a useful domain name, public compatibility, or a distinct derived contract. Remove pass-through aliases that add none of these.
- Use static type imports at the top of the registry. Do not leave `import("...")` type expressions or self-imports in the central file.
- Preserve comments that explain constraints or compatibility. Rewrite source-order headings that no longer describe the registry.

### Section example

```ts
/*//////////////////////////////////////////////////
TYPES
//////////////////////////////////////////////////*/
// COMPONENTS
/** Attributes and state accepted by the shared dialog surface. */
export type DialogProps = ...;

// DOCUMENTS
/** Options used to generate a letter document. */
export type LetterDocumentOptions = ...;
```

Here, `COMPONENTS` and `DOCUMENTS` are comment sections because each heading names the responsibility shared by the block beneath it. The TSDoc comments describe individual contracts and do not replace section headings. If the repository's main source areas or established domains differ, use those instead of copying these example labels.

## Review

Compare each proposed merge at its use sites and verify assignability in both directions where the types are intended to be equivalent. Inspect public exports and test fixtures before changing names. Do not collapse types based only on matching property names or matching text when their callers rely on different constraints.

Finish with a zero-finding `--warn` run and successful configured source type checking. Report unrelated pre-existing failures separately.
