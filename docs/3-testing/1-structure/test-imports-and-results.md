---
title: Test imports and results placement
description: Keep test imports local and retain one canonical results workbook and deck per repo.
---

# Test imports and results placement

Keep test-only imports and persistent test evidence inside the repository's `tests/` tree. This keeps ownership visible, prevents test artifacts from becoming production inputs, and gives every repository one stable place for review.

## Imports

- Import the behavior from its owning source module or the package's public export. Use package names and exported subpaths when testing a published package contract.
- Keep shared test helpers under `tests/harness/` (or the repository's established equivalent). Import them by an explicit relative path from the owning test.
- Keep fixtures and harnesses beside the domain that owns their shape and lifecycle. Promote a helper only when multiple domains actually share its contract.
- Do not import another test's private helper or production implementation through `dist/` when the assertion is about a package export.
- Use aliases only when Node, the test runner, and the type checker all resolve them. An editor-only alias is insufficient.
- Declare imported test modules and helpers in the canonical test manifest when the repository's runner requires explicit ownership.

## Persistent results

Each repository keeps exactly this canonical pair:

```text
tests/
└── results/
    ├── report.xlsx
    └── report.pptx
```

The workbook and deck are the only persistent run results. Group workbook rows and slides by test domain, and use stable identities that include the file and any project or viewport dimensions needed to distinguish cases.

| Run type              | Required update                                                                           |
| --------------------- | ----------------------------------------------------------------------------------------- |
| Full run              | Reconcile all executed cases and preserve identities that were not collected or executed. |
| Partial run           | Update only the applicable rows and slides; retain all unrelated domain evidence.         |
| Renamed or moved test | Retire the prior identity only after the replacement emits actual test cases.             |

Keep raw screenshots, traces, logs, JUnit or TAP files, temporary workbooks, and temporary decks under `tests/results/.staging/` or a narrower staging folder beneath it. Remove staging output after merging the run into the canonical pair, including after failed or interrupted runs where cleanup can safely complete. Do not keep per-suite, per-run, per-domain, or dated report files beside the canonical pair.

## Audit the output

After a run, check the filesystem rather than trusting the reporter's summary:

1. Confirm `tests/results/` contains only `report.xlsx` and `report.pptx` as persistent run artifacts.
2. Confirm both files open and contain results grouped by domain.
3. For partial runs, verify one affected identity changed while an unexecuted domain stayed intact.
4. Confirm staging files were removed and no sibling `results/` directory was created.

Standards keeps its incremental merge ledger in a hidden worksheet inside `report.xlsx`; that worksheet is part of the canonical workbook, not a third artifact. Repositories may use a different internal merge method, but must preserve the same two-file contract.
