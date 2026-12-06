---
title: Developer Practices
description: Apply coding, naming, typing, validation, commenting, maintenance, and Git standards.
---

## Design

Choose the smallest cohesive solution that makes the requirement clear.

| Principle                   | Practice                                                                 |
| --------------------------- | ------------------------------------------------------------------------ |
| Be direct                   | Return a value directly when an intermediate variable adds no meaning.   |
| Avoid premature abstraction | Add a helper only after the same meaningful pattern appears three times. |
| Limit state                 | Keep values local and derive them instead of storing duplicate state.    |
| Encapsulate invariants      | Keep data with the operations that protect its valid state.              |
| Separate and consolidate    | Separate distinct responsibilities; keep related decisions together.     |
| Model repetition            | Store homogeneous repeated UI as semantic data and render it with a map. |
| Prefer minimalism           | Expose a small useful interface and avoid pass-through wrappers.         |

## Naming

Use the shortest complete name that follows the project convention.

### Files

Use filenames to show whether a module is a route, private helper, component, or structural file.

| Example             | Pattern    | Purpose                                            |
| ------------------- | ---------- | -------------------------------------------------- |
| `[slug].astro`      | Default    | A generated dynamic page.                          |
| `_private-page.tsx` | Underscore | A private dynamic TSX module that is not a route.  |
| `_Toolbar.astro`    | Uppercase  | A private Astro component.                         |
| `_layout.astro`     | Lowercase  | A private Astro structural file, such as a layout. |

### Variables and functions

- Use `camelCase` for variables and `PascalCase` for components and functions.
- Use `UPPER_SNAKE_CASE` for explicit constant values.
- Name booleans for their state, such as `editable` or `permitted`.
- Use full words unless an established idiom such as `i` or `err` is clearer in context.
- Use `Data` for document-like values and `Id` for identifier strings.

## Types

Define explicit types for public values, parameters, and return values. Do not use `any`; start with `unknown` at an untrusted boundary and narrow it before use. Reuse types from `@lib/types`; extend one only for fields genuinely local to the new domain. Use concrete generics for external clients and validate untrusted results.

Place a reusable type near the data it models. Use an inline annotation for a one-off shape, and prefer a type definition to an assertion when it expresses the constraint. Define framework context shapes at their entry point rather than passing untyped values through the codebase.

## React and framework boundaries

Wrap asynchronous event work so a React handler still returns `void`. Prefer `event.currentTarget`, or narrow `event.target` before using it. When an asynchronous API contract has no asynchronous work, return a resolved promise rather than weakening the contract.

## Validation

Treat validation as part of authoring:

- Validate external inputs before they enter domain logic.
- Keep formatter, lint, and type failures visible; do not hide them behind fallbacks.
- Run focused checks for changed paths, then the broader checks required by the task and repository.

## Comments

Comment on intent, constraints, compatibility, trade-offs, or ambiguous context that names and types cannot express. Use the smallest scope that explains the point: section, group, individual, inline, or TSDoc. Do not use a section heading when a short local comment is enough. Keep comments accurate as implementation changes; do not generate or rewrite explanatory prose mechanically.

For comment placement, TSDoc contracts, and examples, follow the [Hygiene source conventions](/1-hygiene/2-additional-skills/hygiene/_SKILL/#comments-and-tsdoc).

## Maintenance

Run the repository's maintenance command after file moves, import reshuffles, or structural changes so headers, section fences, import groups, whitespace, and supported frontmatter stay consistent.

Record consequential architectural decisions as concise source-controlled project memory:

- Include context, rationale, trade-offs, and expected consequences.
- Link the record from affected code or guidance.

## Git workflow

Use the repository's [Git skill](/1-hygiene/2-additional-skills/git/) for commit, branch, and pull-request procedures. Preserve existing work, use ordinary integration by default, and follow the task's publication authorization and exact-ref safeguards.

### Integration and promotion

For a pull request targeting `development`, keep integration history linear:

1. Fetch the current target branch.
2. Rebase the pull-request branch onto it.
3. Run the relevant validation and history checks.
4. Push the rebased branch with `--force-with-lease` when required.
5. Merge with **Rebase and merge**. Use **Squash and merge** only for one indivisible change.

Promote `development` to `main` through its own reviewed pull request. Do not merge `main` back into `development` as a promotion step.

### Destructive operations

Inspect the exact target and preserve wanted work before a destructive operation.

| Operation                | Safer rule                                                                 |
| ------------------------ | -------------------------------------------------------------------------- |
| Discard local changes    | Inspect the worktree and save wanted changes before using discard options. |
| Reset to a remote branch | Confirm the exact remote target before changing local history.             |
| Push rewritten history   | Use `--force-with-lease` so unpulled remote work is not overwritten.       |
