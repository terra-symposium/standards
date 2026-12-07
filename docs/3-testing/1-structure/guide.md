---
title: Test file structure
description: Standardize test files, imports, comments, fixtures, names, manifests, and outputs.
---

# Test file structure

A test file should let a reader answer five questions quickly: which behavior is under test, what input exercises it, what result matters, who owns its fixtures, and which runner executes it. The folder expresses the owner; the file expresses the behavior; the test title expresses the contract.

## 1. Paths and names

Mirror the source or route domain, then add only the feature nesting that helps distinguish ownership. Keep file names short in their folder context.

```text
tests/dashboard/stimulus/
├── map.test.ts        # deterministic map transformations
├── browser.spec.ts    # visible staff workflow
├── harness.ts         # local fixture helpers for this feature
└── playwright.config.ts # only when this feature needs a distinct runner context
```

Prefer `tests/dashboard/classes/harness.ts` over `classes-syllabus.harness.ts`; the parent already supplies the domain context. Prefer `map.test.ts` over `stimulus-map-helpers.test.ts` when the folder owns the stimulus map. Keep suffixes required by the runner (`.test`, `.spec`, `.case.test`) and make files distinct by behavior, not by adjectives such as `regression`, `integration`, or `helpers`.

- Put authentication and security cases under the same access owner when both test account boundaries.
- Put a reader-facing article journey under `public/articles`; keep reusable content schemas with their package/domain owner.
- Put stimulus utilities used only by staff stimulus under `dashboard/stimulus`; do not strand them in generic `utilities`.
- Put Sanity Studio administration and its diagnostics together under `sanity` when they share that product boundary.
- Put helpers beside one domain; centralize only helpers with multiple real domain consumers.
- Do not create one-file folders, empty folders, duplicate domain names, or `unit/` and `visual/` trees that split a single product feature by test style.

## 2. File shape

Keep one clear setup, action, and assertion flow. Table-drive equivalent inputs; write separate tests for different actors, states, failure boundaries, or cleanup contracts. Do not split solely to reduce line count.

```ts
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getCountryLabel } from '../../../astro/src/lib/stimulus/map.js';

describe('dashboard.stimulus.map.country-label', () => {
	it('uses the room name and a stable fallback', () => {
		assert.equal(getCountryLabel(0, [{ country: 'Northland' }]), 'Northland');
		assert.equal(getCountryLabel(0, []), 'Verde Terra');
		assert.equal(getCountryLabel(8, []), 'Verde Terra');
	});
});
```

This is the real contract shape in the Website stimulus suite. Keep the input, edge cases, and expected result visible. Avoid wrappers that obscure what the assertion means.

![Actual Website unit-test input for stimulus map labels](../assets/test-input.svg)

### Imports

- Group imports in the repository's established order: platform/API, package or source imports, test helpers, types. Follow the formatter and lint configuration rather than inventing a second local style.
- Import the behavior through its canonical public entrypoint when testing a package contract. Use the source module path for private implementation behavior owned by that domain.
- Never import a sibling test's private helper to reach production behavior. Move genuinely shared test support to `tests/harness/` and make the consumer relationship explicit.
- Use relative imports that resolve from Node, TypeScript, and the actual test runner. A tsconfig alias is not proof that Node or Playwright can resolve it.
- Avoid side-effect imports that silently register test cases. When an aggregator is required, declare the entry file and imported modules in the manifest and prove collected test IDs with the runner's list mode.
- Keep import-time fixture setup before tests only when registration requires it. Put runtime-only helper declarations after the tests under the repository's documented `/* HELPERS */` marker when that convention is in use.

### Test names and assertions

Name a test for an observable contract: `dashboard.stimulus.map.country-label uses a room name and stable fallback`. Include the domain prefix when output is aggregated across files. Titles should distinguish state and actor where relevant; avoid vague names such as `works`, `renders`, `handles input`, or names that merely repeat a function identifier.

Assert the meaningful output and a relevant negative boundary. For mutations, verify the target record, returned state, and absence of unrelated changes. For denied access, assert no data disclosure and no mutation. For cleanup, verify removal. For rendering, query accessible roles/names and assert what the user sees or can do. Do not assert internal class names, fixed DOM positions, or incidental copy unless it is the contract.

### Comments and whitespace

- Let test titles and assertions explain ordinary steps; do not narrate obvious code with comments.
- Comment only the reason, constraint, or cleanup behavior that the code cannot show itself.
- Keep setup local, remove unused variables and commented-out assertions, and format with the repo's formatter.
- Separate independent scenarios with blank lines; do not insert blank lines inside a single short arrange/action/assert sequence.
- Avoid broad `beforeAll` state that makes one domain depend on another test's order. Make fixtures unique and clean them in `finally`.
- Promote helpers only after at least two consumers share the same contract; keep one-use transformations inline when that makes the behavior clearer.

## 3. Fixtures and browser specs

A fixture belongs where its data shape and lifecycle are owned. Give mutable data a unique run ID; make test order irrelevant; clean up even after assertion failures; and verify that cleanup succeeded. Mock external providers at their public boundary unless the test's purpose is to verify the live integration. Keep secrets in the normal environment store; never write them into fixtures, screenshots, or result metadata.

For Playwright:

1. State route, actor/role, initial state, fixture, action, expected output, and important forbidden outcome.
2. Use role, label, accessible name, or a stable test contract selector.
3. Use `test.step` for meaningful user phases in one workflow (create, edit, save, reload, delete).
4. Keep separate journeys when permission, persistence, or recovery needs an independent result.
5. Check console, page, request, and terminal errors unless the scenario intentionally owns them.
6. Add screenshots only when layout or visible state is part of the contract; assertion success remains the pass/fail authority.
7. List every configured Playwright project and compare collected test/project pairs against the manifest before interpreting an empty result as success.

For rendered loading, empty, error, and retry states, test through the product's public browser route when routing, data loading, and component composition affect what a person sees. Unit tests still own parsing and branch logic; browser assertions own the rendered user contract. Audit one complete source module at a time: enumerate its inputs and branches, map existing tests first, then add only missing assertions.

Browser-fixture lessons from the repository suites:

- Load the compiled stylesheet before testing layout-dependent behavior. Styling’s Carousel exposed only one Embla snap when its fixture omitted generated utility CSS; assert the rendered geometry or snap count before testing navigation.
- Match event registration to the actual dispatch target. Docs’ search event was emitted on `window` but listened for on `document`, so the UI appeared wired while the public flow did nothing.
- When a production route has no authored node for a DOM enhancement, inject a minimal fixture into that real route after load and assert the actual observer/clipboard behavior. Do not replace the production script with a mock.
- Pair every event subscription with teardown for every event name. Carousel registered both `select` and `reInit`; its unmount test counts each removal and separates component listeners from harness-owned listeners. Memoize instrumented callbacks so rerenders do not corrupt the count.

To test a pending UI deterministically, hold the operation behind a promise gate. Trigger the action, assert the visible loading state, resolve or reject the gate, then assert the resulting state. Never wait an arbitrary duration to “catch” a pending state.

```ts
let finishLoad!: (items: Item[]) => void;
const load = new Promise<Item[]>(resolve => {
	finishLoad = resolve;
});
renderPanel({ load: () => load });
await user.click(screen.getByRole('button', { name: 'Load' }));
expect(screen.getByRole('status')).toHaveTextContent('Loading');
finishLoad([]);
expect(await screen.findByText('No items yet')).toBeVisible();
```

## 4. Manifest and runner

Use `config/tests.json` as the canonical ordered suite map where the repository runner supports it. One file must have one suite owner. The validator discovers `.test` and `.spec` files automatically. List helpers, fixtures, harnesses, and imported test modules explicitly in `modules` only when they need a manifest owner; they are not auto-discovered as test cases. Keep suite names, commands, working directories, configs, projects, opt-in flags, and ownership globs synchronized with package scripts and CI.

The shared `@terra-symposium/testing` package checks plan shape and discovered-file ownership. It does not decide if assertions are useful and does not inventory production functions. The Website's runner uses a richer explicit list. Do not assume commands or flags match across repositories: inspect each package's `scripts`, schema, and executable. Validate globs by expansion; run Playwright `--list` for every config; reconcile the actual executed report separately.

## 5. Results and files

Generated outputs must remain under the repository's `tests/` root:

```text
tests/results/report.xlsx
tests/results/report.pptx
```

Do not create a sibling `results/` folder. Treat generated screenshots, traces, logs, JUnit XML, temporary workbooks, and previews as support evidence, not source domains. Ignore generated output in Git unless the repo explicitly versions reviewed baselines or example artifacts. Keep fixtures and examples separate from mutable run output.

The standard target is exactly one workbook and one PowerPoint per repository under `tests/results/`. Group workbook rows and slides by domain; key them by stable test identity. A partial run updates only observed identities and retains unexecuted rows. Store the selected retry number, not retry chronology. Embed selected screenshots in the relevant slide; do not leave image files or JSON sidecars behind. The Standards reporter keeps its merge ledger in a hidden workbook worksheet. Never create per-suite or per-date reports.

The example workbook shows the reader-facing result: stable test identities, domain grouping, status, duration, and links to visual evidence. The sample is documentation input, not a live run artifact.

![Example test results workbook grouped by domain](../assets/workbook-output.png)

Download the [example results workbook](../assets/example-results.xlsx) to inspect its filters and domain rows. Compare it with the [stimulus map test input](../assets/test-input.svg); together they show the path from a concrete test contract to its reported row.

Repository-specific artifact paths and run counts change. Check the current output root and actual run identities in the owning repository before claiming conformance. New repositories must prove that partial runs preserve unexecuted domains. See [Coverage and evidence](../2-coverage/guide/) for the output model and reconciliation rules.

See [Test imports and results placement](test-imports-and-results.md) for the cross-repository import and persistent-results contract.
