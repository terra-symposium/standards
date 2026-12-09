---
name: test
description: Create, order, run, repair, and report Terra tests.
metadata:
  related-files:
    - config/tests.json
    - packages/hygiene/package.json
    - packages/testing/src/coverage.mjs
    - packages/testing/tests/coverage-expect.test.mjs
    - packages/reporting/src/lib/playwright.ts
    - packages/reporting/tests/reporting.test.mjs
    - packages/reporting/src/lib/spreadsheet.ts
    - docs/3-testing/0-getting-started/guide.md
    - docs/3-testing/1-structure/guide.md
    - docs/3-testing/2-coverage/guide.md
skill: true
---

# Test

Use this skill to create, expand, organize, repair, run, or report Terra tests. Follow these three policy leaves in order:

1. [Infrastructure](/3-testing/0-getting-started/guide/) — test levels, source ownership, manifests, and the domain tree.
2. [Test file structure](/3-testing/1-structure/guide/) — names, file shape, comments, imports, fixtures, and `tests/`-root output rules.
3. [Coverage and evidence](/3-testing/2-coverage/guide/) — function-to-assertion mapping, reporting contracts, and rerun reconciliation.

For a cross-repository change, assign one owner per repository. Inspect source, exports, tests, manifests, configs, result artifacts, CI, and current Git changes before editing. Preserve existing work. Move tests with their fixtures and configs, map every in-scope runtime function to an assertion-bearing case or an explicit, justified exclusion, and update each repository's `tests/README.md` with verified conventions. When runs are part of the task, record the exact command, scope, timestamp, counts, skips, exclusions, blockers, and failures there; do not present collection or a partial run as a passing execution.

When the user explicitly requests Cloud browser execution, also read [Cloud Playwright](references/cloud-playwright.md) and follow its access, usage, environment, and network gates. For ordinary local work, the three policy leaves contain the complete workflow.

- [Test structure and responsive evidence](references/test-structure-and-responsive-evidence.md) — scenarios, fixtures, selectors, and visible-state assertions.
- [Ordering](references/ordering.md) — commands, dependencies, workers, and rerun scope.
- [Fixing](references/fixing.md) — diagnosis and repair at the owning boundary.
- [Playwright evidence](/4-reporting/0-getting-started/playwright-evidence/) — screenshots, test reports, and review evidence.
- [Cloud Playwright](references/cloud-playwright.md) — verified Cloud browser execution.

## Test hierarchy

Mirror the source and route tree beneath the test root, and assign each behavior one authoritative owner. Use the repository's `config/tests.json` as the canonical suite and test-file ownership manifest; migrate legacy manifest paths when changing a suite. Keep runner-specific files separate only when the execution boundary requires it. Before restructuring, capture the discovered files, collected cases and projects, viewport combinations, skips, and runtime. Afterward compare the same inventory and record every merged, moved, added, or retired assertion. Follow the linked reference for the migration map and ownership checks.

## Coverage contract

Map each material behavior to an observable assertion or a documented gap. Track:

- Behavior/route and risk: correctness, authorization, integrity, security, accessibility, responsive layout, diagnostics, or performance.
- Lifecycle states that apply: initial, valid, invalid, loading, empty, partial, success, failure, retry, cleanup.
- Proof context: source, unit/integration, public/authenticated browser, mutation fixture, or deployed target.
- Viewport for rendered behavior and fixture owner/isolation/cleanup.

Exhaustiveness means each material state and risk has an owner at the cheapest reliable layer, not merely many assertions. Every render function also needs a source-owned Playwright assertion; the writing reference defines how one journey can cover multiple renderers without repeating a test.

## Choose the layer

1. The cheapest reliable layer that proves the contract, from unit or source checks through integration and browser coverage.
2. Unit/fast integration for transformations, validation, ranking, state changes, and errors.
3. API/fixture integration for persistence, authorization, and cross-module contracts.
4. Browser tests for visible behavior, navigation, accessibility, diagnostics, and real integration seams.
5. Responsive visual runs for composition, geometry, wrapping, overflow, and scenario-relevant breakpoint behavior. Select and declare viewports per scenario from source rules and measured layout risk; see the linked reference.
6. Workbook/PowerPoint evidence for auditability, never as a replacement for assertions.

Avoid duplicating lower-level contracts in expensive browser tests unless they prove an additional user or integration boundary. Add source-contract tests when they provide the cheapest reliable proof, not as a blanket prerequisite for every change. Assert observable outcomes rather than incidental implementation details.

For a Hygiene public API test, build its package before running focused Node tests such as `node --test packages/hygiene/tests/runner/hygiene.test.mjs`. Verify `packages/hygiene/package.json` runtime and types exports and use an isolated package-name consumer import and type-resolution fixture; a direct `dist` import or TypeScript alias alone does not prove the published interface.
