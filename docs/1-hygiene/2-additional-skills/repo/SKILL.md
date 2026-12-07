---
name: repo
description: Structure a traditional Terra Symposium Astro repository and place routes, actions, features, and shared UI clearly.
metadata:
  related-files:
    - docs/1-hygiene/2-additional-skills/pruning/SKILL.md
skill: true
---

# Repo structure

Use this skill when creating or restructuring a traditional Terra Symposium app repository. For work across several repositories, use [Repos](/1-hygiene/2-additional-skills/repos/_SKILL/). Read the repository's `AGENTS.md`, package scripts, and existing tree first; follow established framework requirements and preserve unrelated work.

Start from Astro's conventional boundaries: routes in `src/pages`, server interactions in `src/actions`, and feature code in named directories directly under `src`. Keep the root `src/components` for small, reusable UI primitives and thin wrappers around shared Terra components. Keep `src/lib` for general helpers reused across features.

## Place code by responsibility

| Location          | Put here                                                             |
| ----------------- | -------------------------------------------------------------------- |
| `src/pages/`      | Astro route files, route data loading, and page composition          |
| `src/actions/`    | Validated server actions called by the app's UI                      |
| `src/components/` | Basic shared primitives such as Button, Dialog, Field, and Card      |
| `src/<feature>/`  | Feature-specific page components, state, types, selectors, and logic |
| `src/db/`         | Database schema and client setup when the app owns persistence       |
| `src/lib/`        | Small, reusable helpers with callers across feature boundaries       |

Keep route files thin. Put route-specific React/Astro page components next to their feature under `src`, not in the shared primitives folder. A feature can own its own model, selectors, hooks, and helper functions; move a helper into `src/lib` only when it is genuinely generic and reused by separate features.

Split a large feature file when it combines distinct page sections, dialogs, state ownership, or view modes. Keep each extracted file with that feature and give it one clear responsibility; do not replace one monolith with an abstraction layer or a deep folder tree.

Use `src/actions/<feature>.ts` as the default home for app-owned server operations initiated by the UI. Keep the action schema, authorization, request checks, database reads and writes, and action-specific transformations with the action so the full operation is easy to review in one place. Do not create a one-use `*.server.ts` service module just to hold an action's implementation; put that implementation in the action module. Extract server helpers only when multiple actions or a non-action boundary genuinely share them, or when an independent adapter has its own lifecycle or contract. Keep pure types and logic outside actions when the browser also needs them. Keep `src/pages/api` for stable HTTP contracts such as webhooks, external callbacks, or endpoints that must remain public APIs; do not build a second private mutation API for ordinary app forms.

Use shared Terra components, variants, and Tailwind utilities for interface structure and styling. Do not create app-specific CSS files or a large global stylesheet when Tailwind and shared components can express the design. Keep unavoidable CSS to a small integration boundary, such as a required vendor override or global browser behavior, and record why a utility or shared component cannot express it.

## Keep names and hierarchy clear

- Name folders for product features or stable technical boundaries, not vague buckets such as `misc`, `common`, or `stuff`.
- Keep related route, action, and feature names consistent (`events`, `invites`, `boards`).
- Add a directory when it gives a group of related files a clear owner; avoid deep nesting and one-file folders without a real boundary.
- Create feature-local `components` or `lib` subfolders only when they contain at least three directly owned files. With fewer than three, keep each private file in the feature directory and prefix its name with `_` (for example, `src/pages/event/_EventRsvp.tsx`). Remove the empty subfolder after moving its files. This threshold does not apply to shared roots such as `src/lib` or framework-required directories.
- Keep feature-only types and constants with that feature. Do not grow one `domain.ts`, `types.ts`, `helpers.ts`, or `utils.ts` into a repository-wide dumping ground.
- Keep page/document titles as short as clarity allows. Prefer one word when it accurately names the page; use a short phrase only when one word would be vague. Keep the document title and primary heading aligned.

## File-tree examples

### Avoid: feature pages in shared components, omnibus domain modules, and hand-written app CSS

This mirrors the structure found in the reviewed Social Bucket List repository:

```text
src/
├── components/
│   ├── SocialPlanner.tsx
│   ├── PublicEventPage.tsx
│   ├── InviteAcceptPage.tsx
│   ├── ProjectViews.tsx
│   ├── BoardSettingsDialog.tsx
│   └── EventPlanningDialog.tsx
├── lib/
│   └── domain.ts              # models, seed data, state, and feature logic together
├── pages/
│   ├── api/
│   └── index.astro
└── styles/
    └── app.css                # application styling collected in one large file
```

The root `components` folder becomes a feature bucket, `lib/domain.ts` owns unrelated responsibilities, and bespoke CSS replaces shared Tailwind styling.

### Prefer: explicit routes, actions, feature modules, and shared primitives

```text
src/
├── actions/
│   ├── boards.ts
│   ├── events.ts
│   └── invites.ts
├── components/
│   ├── Button.tsx
│   ├── Dialog.tsx
│   ├── Field.tsx
│   └── Surface.tsx
├── pages/
│   ├── index.astro
│   ├── event/[token].astro
│   └── invite/[token].astro
├── planner/
│   ├── Planner.tsx
│   ├── ActivityCard.tsx
│   ├── ActivityEditor.tsx
│   ├── BoardView.tsx
│   ├── model.ts
│   └── selectors.ts
├── events/
│   ├── EventPage.tsx
│   └── availability.ts
├── invites/
│   └── InvitePage.tsx
├── auth/
│   └── AuthPanel.tsx
├── db/
│   ├── client.ts
│   └── schema.ts
└── lib/
    ├── format-date.ts
    └── ids.ts
```

Each route stays under `pages`, feature UI and logic stay under the owning feature, actions expose server behavior, and shared components remain primitive. Add only the feature folders the application actually needs.

### Avoid: titles that narrate the interface

```astro
<Layout title="Social Bucket List - Group Planning Dashboard">
  <h1>Your little place to plan things to do together</h1>
</Layout>
```

### Prefer: the shortest clear title

```astro
<Layout title="Planner">
  <h1>Planner</h1>
</Layout>
```

## Cleanup

Do not delete files merely to make the tree look smaller. Trace imports, scripts, routes, deployment settings, generators, and runtime use before moving or removing a candidate. When the task includes repository cleanup, use the [Pruning skill](/1-hygiene/2-additional-skills/pruning/_SKILL/) to inventory and verify safe file and generated-output changes.
