---
title: Results
description: Reconcile executed outcomes and preserve reviewable run evidence.
---

## Run states

These are separate inventories. Preserve each state through reconciliation.

<Nodes nodes={`[
    {"id":"expected","type":"origin","data":{"title":"Expected"}},
    {"id":"collected","type":"process","data":{"title":"Collected"}},
    {"id":"executed","type":"process","data":{"title":"Executed"}},
    {"id":"captured","type":"process","data":{"title":"Visual capture (if needed)"}},
    {"id":"reconciled","type":"terminator","data":{"title":"Reconciled"}}
]`} edges={`[
    {"id":"expected-collected","source":"expected","target":"collected"},
    {"id":"collected-executed","source":"collected","target":"executed"},
    {"id":"executed-reconciled","source":"executed","target":"reconciled"},
    {"id":"executed-captured","source":"executed","target":"captured"},
    {"id":"captured-reconciled","source":"captured","target":"reconciled"}
]`} />

A manifest row is assigned; a collected case is discoverable; a runner result is executed. None alone proves coverage.

### Exceptions

Record skips, retries, setup failures, interruptions, and cleanup separately. A later passing run does not erase a failure retained from another project or earlier run.

## Identity

### Test, project, viewport

Use a stable identity that includes repository, domain, test ID, runner project, and viewport when layout matters. Group workbook rows and deck sections by repository and domain. Upsert only observed identities and preserve unexecuted cases. Store the selected retry number, not retry chronology.

### Ledger

Record the evidence needed to identify and review each case:

| Field group | Record                                                         |
| ----------- | -------------------------------------------------------------- |
| Owner       | Repository, domain, source path, behavior, test ID              |
| Run         | Suite, command, config/project, status, duration, retries       |
| Fixture     | Actor or target, fixture owner, cleanup                         |
| Viewport    | Selected size and rationale when layout matters                 |
| Outcome     | Expected and observed result, failure details, coverage state   |
| Artifacts   | Screenshots and diagnostics; reason for any gap                 |

## Captures

### Workbook and deck

Keep exactly one maintained workbook and PowerPoint under `tests/results/`:

```text
tests/results/
├── report.xlsx
└── report.pptx
```

| File          | Use                                                         |
| ------------- | ----------------------------------------------------------- |
| `report.xlsx` | Detailed case, run, error, and capture-link record           |
| `report.pptx` | Selected screenshots grouped by domain and test identity    |

Keep logic-only tests in the workbook; they should not create blank slides.

![Illustrative workbook layout with executed test rows](../assets/workbook-output.png)

The preview is illustrative, not proof of a current run. [Open the example workbook](../assets/example-results.xlsx) to inspect its filters and domain rows.

### Visual evidence

Capture screenshots only when visible state or layout is part of the contract. Tie each capture to an executed test, project, viewport, and run. Missing screenshots for expected visual cases remain visible as evidence gaps; do not borrow historical captures or describe a sample row as a passed test.

## Reconcile

Reconcile a run in order:

1. Inspect the manifest, scripts, CI, package exports, and artifact root.
2. Validate ownership and project collection before execution.
3. Compare expected, collected, executed, skipped, and captured identities.
4. Inspect rows, slides, screenshots, diagnostics, retries, and cleanup.
5. Repeat the smallest relevant gate after repairs.

For migrations, record old and new identities. Retire an old identity only after the replacement emits real cases. Partial runs update observed identities and preserve unexecuted domains.

:::caution[Collection is not execution]

Never infer execution from a manifest or expected inventory.

:::

## Artifacts

### Output and staging

Keep persistent results inside the repository's `tests/results/`; never create a sibling `results/`. Stage captures, traces, logs, JUnit/TAP, temporary workbooks, and decks beneath a staging directory, validate outputs, update the canonical pair, then remove staging output. Standards keeps its incremental merge ledger in a hidden workbook worksheet, not a third artifact.

### Audit and cleanup

After each run, inspect the filesystem rather than trusting a reporter summary. Confirm the canonical pair opens, partial updates preserve unexecuted cases, expected visual cases have captures or explicit gaps, staging files are removed, and no sibling output directory was created. Each repository must verify its own artifact root and merge behavior.

## Shared tools

| Package                      | Owns                                                   | Consumers own                         |
| ---------------------------- | ------------------------------------------------------ | -------------------------------------- |
| `@terra-symposium/testing`   | Suite-plan validation and execution                   | Tests, services, credentials, configs  |
| `@terra-symposium/reporting` | Result normalization and report generation            | Environments and artifact locations   |

Read current exports and declarations before relying on an API. A manifest does not prove assertions cover behavior. Keep missing or unreadable captures visible as evidence gaps.

For proof boundaries and source mapping, see [Test strategy](/3-testing/0-plan/strategy/) and [Coverage](/3-testing/2-execute/coverage/).
