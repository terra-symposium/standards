---
title: Developer practices
description: Shared Terra conventions for readable, safe, reviewable code.
---

## Overview

Developer Practices defines the conventions that keep Terra code readable, safe to change, and easy to review. Apply these rules when writing new code and when touching existing code.

:::tip[Start with the smallest clear solution]

Prefer a direct implementation with strong types and clear names. Introduce a helper or abstraction only after a stable pattern has emerged.

:::

## Design

Design choices should reduce the amount of code a reader must hold in their head. Favour a small, cohesive solution over a flexible-looking one that obscures the actual work.

### Brevity

Brevity is a maintainability practice. Keep logic, state, functions, and comments to the minimum that expresses the requirement clearly.

| 💭 Principle                    | How to apply it                                                                            |
| ------------------------------- | ------------------------------------------------------------------------------------------ |
| **Be direct**                   | Return a value directly when an intermediate variable adds no meaning.                     |
| **Avoid premature abstraction** | Do not create a helper until the same meaningful pattern appears in at least three places. |
| **Limit state**                 | Keep values local and derive them instead of storing a second source of truth.             |
| **Consolidate logic**           | Keep related decisions together and avoid pass-through wrappers.                           |

### Principles

Use familiar design principles to keep each unit of code understandable in isolation.

| 🧭 Principle           | Purpose                                                                         |
| ---------------------- | ------------------------------------------------------------------------------- |
| Encapsulation          | Keep data and the operations that protect its invariants together.              |
| Abstraction            | Expose the small interface a caller needs rather than internal detail.          |
| Separation of concerns | Separate distinct responsibilities such as fetching, validation, and rendering. |
| Minimalism             | Prefer fewer moving parts when they provide the same behaviour.                 |

## Naming

Names should make the domain and scope obvious without narrating the implementation. Use the shortest complete name that follows an established convention.

### Files

File names communicate whether a module is a route, private helper, component, or structural file.

| 🧪 Example               | Pattern    | Purpose                                           |
| ------------------------ | ---------- | ------------------------------------------------- |
| \[\].astro               | Default    | A generated dynamic page.                         |
| Private dynamic TSX file | Underscore | A private module that is not generated as a page. |
| Private Astro component  | Uppercase  | A component.                                      |
| Private Astro structure  | Lowercase  | A structural file such as a layout.               |

### Variables and functions

- Use established idioms for compact local values, such as i and err.
- Use camelCase for variables and PascalCase for components and functions.
- Use UPPER_SNAKE_CASE for explicit constant values.
- Use Data for document-like values and Id for identifier strings.
- Name booleans for their state, such as editable or permitted.
- Prefer a full word unless a short form is an established idiom.

:::example[Map repeated UI data]

```tsx
const links = [
	{ href: '/dashboard/classes', label: 'Classes' },
	{ href: '/dashboard/workshops', label: 'Workshops' },
	{ href: '/docs', label: 'Documentation' },
];

return links.map(i => i.label);
```

:::

## Types

Types protect the boundary between a clear internal model and data that cannot be trusted. Keep them strict, domain-aligned, and close to the data they describe.

### Strictness

- Define explicit types for public values, parameters, and return values.
- Do not use any. Start with unknown at an untrusted boundary, then narrow it.
- Reuse types from @lib/types before defining a new shape.
- Extend a shared type only when the added fields are genuinely local to the new domain.

### External boundaries

Clients such as Postgres, Sanity, and Netlify cannot infer the shape of application data. Supply a concrete generic and validate untrusted input before accessing it.

:::example[Typed external data]

```typescript
type Person = { id: string; name: string };

const people = await client.query&lt;Person&gt;("select id, name from people"); const records = await sanity.fetch&lt;Person[]&gt;(query);
```

:::

### React, DOM, and framework context

- Wrap asynchronous event work so React handlers still return void.
- Prefer event.currentTarget, or narrow event.target before using it.
- Define the shape of framework locals at the entry point instead of passing an untyped context through the codebase.
- When an API requires an asynchronous function with no asynchronous work, return a resolved promise rather than weakening the contract.

:::example[Safe framework locals]

```typescript
type DocsLocals = { userId: string };

const locals = (context as { locals?: DocsLocals }).locals;
```

:::

### Type placement

Define a reusable type at the top level near the data it models. Use an inline annotation for a one-off shape, and avoid assertions when a type definition can express the constraint.

## Validation

Validation is part of authoring, not a final cleanup step. Meet the project linting and type requirements as you write, then run the narrowest relevant checks before committing.

- Validate external inputs before they enter domain logic.
- Keep formatter, lint, and type failures visible rather than hiding them behind a fallback.
- Use focused tests for the path changed, then run the requested broader checks.

### User-facing errors

Treat errors as two separate boundaries: form validation happens before a request, while server and network failures arrive with an HTTP status. Convert both into clear, actionable copy. Never render raw schema messages, provider responses, exception text, or stack traces to a user; keep technical detail in server logs.

For request failures, select the public message from the HTTP status rather than parsing the response text. Preserve the status when translating between APIs and client actions.

| Status                 | User-facing response                                                                                |
| ---------------------- | --------------------------------------------------------------------------------------------------- |
| 400 or 422             | Ask the user to review the relevant fields. Show only safe, field-specific guidance when available. |
| 401                    | Ask the user to sign in again.                                                                      |
| 403                    | Explain that they do not have permission to complete the action.                                    |
| 404                    | Say the requested item could not be found and suggest refreshing.                                   |
| 409                    | Explain that the item changed and suggest refreshing before retrying.                               |
| 429                    | Ask the user to wait before trying again.                                                           |
| 5xx or network failure | Give a brief service error and suggest trying again.                                                |

Client-side validation has no HTTP status. Map known schema failures to plain field guidance, such as “Email address is required” or “Enter a valid email address”; use a generic correction hint for unknown failures. Keep identifiers, schema names, expected types, raw input, and implementation details out of the message.

## Commenting

Comments exist to retain intent and constraints that naming and types cannot express. A comment should remain useful after the implementation changes.

### What belongs in a comment

| Include           | Reason                                                                 |
| ----------------- | ---------------------------------------------------------------------- |
| Intent            | Explains the outcome the code protects.                                |
| Constraint        | Records a business rule, API quirk, or compatibility limit.            |
| Trade-off         | Captures why this approach is preferred over a reasonable alternative. |
| Ambiguous context | Clarifies a boundary that code alone cannot make obvious.              |

### Comment hierarchy

Choose the smallest scope that explains the necessary context. Do not use a section heading when an individual or inline comment is sufficient.

| Level      | Use                                                                    |
| ---------- | ---------------------------------------------------------------------- |
| Section    | A major file segment such as imports, configuration, or components.    |
| Group      | A contiguous block with one shared purpose.                            |
| Individual | A short explanation for the following line or block.                   |
| Inline     | A brief clarification for a non-obvious expression on the same line.   |
| TSDoc      | Tooling-facing documentation for a top-level type, value, or function. |

:::example[Comment structure]

```typescript
/_/; /////////////////////////////////////////////////
CONFIG;
//////////////////////////////////////////////////_/

// AUTHENTICATION const redirectUrl = new URL("/sign-in", origin);

// preserves the original destination after sign-in const next = request.url;
```

:::

## Maintenance

The maintenance script normalises file headers, section fences, import grouping, and supported frontmatter. Run it after file moves, import reshuffles, or structural changes so review can focus on intent rather than formatting drift.

## Git workflow

Keep the integration history linear and make every change reviewable.

### Integration

1. Fetch the current remote state.
2. Rebase the pull-request branch onto the target branch.
3. Run the relevant validation and history check.
4. Push the rebased branch with --force-with-lease when required.
5. Merge into development with Rebase and merge. Use Squash and merge only for one indivisible change.

### Promotion

Promote development to main through its own reviewed pull request. Do not merge main into development.

### Destructive Git operations

:::caution[Protect uncommitted work]

Commands that discard changes or rewrite history can remove work permanently. Confirm the target and preserve anything valuable before using them.

:::

| Operation                    | Safer rule                                                                           |
| ---------------------------- | ------------------------------------------------------------------------------------ |
| Discarding local changes     | Inspect the working tree and save wanted work before switching with discard options. |
| Resetting to a remote branch | Confirm the exact remote target before rewriting local history.                      |
| Force-pushing                | Use `--force-with-lease` so unpulled remote work is not overwritten.                 |
