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
    - docs/3-testing/0-plan/strategy.md
    - docs/3-testing/1-design/file-structure.mdx
    - docs/3-testing/2-execute/coverage.md
skill: true
---

# Workflow

Preserve existing work and assign one authoritative owner per behavior.

<Nodes nodes={`[     {"id":"scope","type":"origin","data":{"title":"Scope"}},     {"id":"inventory","type":"process","data":{"title":"Inventory"}},     {"id":"proof","type":"process","data":{"title":"Map proof"}},     {"id":"change","type":"process","data":{"title":"Change"}},     {"id":"run","type":"process","data":{"title":"Run"}},     {"id":"reconcile","type":"terminator","data":{"title":"Reconcile"}} ]`} edges={`[     {"id":"scope-inventory","source":"scope","target":"inventory"},     {"id":"inventory-proof","source":"inventory","target":"proof"},     {"id":"proof-change","source":"proof","target":"change"},     {"id":"change-run","source":"change","target":"run"},     {"id":"run-reconcile","source":"run","target":"reconcile"} ]`} />

## Scope

### Source owner

For cross-repository changes, assign one owner per repository. Inspect source, exports, tests, manifests, configs, artifacts, CI, and current Git changes before editing. Keep a consumer test only for the integration boundary that consumer adds.

### Inventory

Before restructuring or claiming exhaustive coverage, record:

- discovered files and collected cases;
- projects and viewport combinations;
- skips, retries, prerequisites, and runtime.

Collection is discovery, not execution.

## Map proof

### Risks and states

Map each behavior to an assertion-bearing case or justified exclusion. Include relevant risks and states:

| Area        | Check                                                                     |
| ----------- | ------------------------------------------------------------------------- |
| Reliability | Correctness, integrity, diagnostics, performance                          |
| Access      | Authorization, permissions, security                                      |
| Experience  | Accessibility, responsive behavior                                        |
| Lifecycle   | Initial, empty, valid, invalid, loading, success, failure, retry, cleanup |

### Proof layer

Use the lowest-cost layer that observes the contract: source/unit for deterministic behavior, integration for persistence and adapters, browser for rendered and user behavior, deployed checks for live hosting or provider boundaries. Do not duplicate lower-level contracts in more expensive layers unless they prove another boundary.

## Work cycle

### Change

Keep tests with their source owner and move fixtures/configs with them. Update manifests, imports, CI, docs, and artifact rules together. Add only missing proof; retire an assertion only when obsolete or covered by the same contract elsewhere.

### Run and reconcile

Run requested gates in dependency order. Record:

- exact commands, scopes, and outcomes;
- skips, interruptions, and failures;
- expected, collected, executed, and captured identities;
- artifact and cleanup results.

:::caution[Keep partial runs explicit]

Do not describe blocked or unexecuted work as passing.

:::

## Specialist procedures

### Ordering and diagnosis

Use [Ordering](references/ordering.md) for suite dependencies and rerun scope, and [Fixing](references/fixing.md) to repair failures at their owning boundary. Use [Test structure and responsive evidence](references/test-structure-and-responsive-evidence.md) for migration maps, fixtures, selectors, and viewport selection.

### Cloud and multi-domain

For explicitly requested Cloud browser execution, read [Cloud Playwright](references/cloud-playwright.md) and follow its access, usage, environment, and network gates. Use [Cloud workflow](references/cloud-workflow.md) for multi-domain Cloud repair. See [Playwright evidence](/4-reporting/0-test-evidence/playwright-evidence/) for screenshot and report review.
