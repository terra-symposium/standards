---
title: Infrastructure
description: Test levels, ownership, manifests, and result storage.
---

# Infrastructure

A test system has four separate maps: **what behavior exists**, **where its proof lives**, **which runner executes it**, and **where that run's evidence is kept**. Keep those maps explicit. A directory name does not select a runner, a manifest does not prove coverage, and an artifact does not prove a test passed.

## 1. Levels

Choose the least expensive proof that can observe the contract. Add another level only when it checks a distinct boundary.

| Level                | Proves                                                                         | Typical location                      | Example                                                        |
| -------------------- | ------------------------------------------------------------------------------ | ------------------------------------- | -------------------------------------------------------------- |
| Contract / inventory | Exports, ownership, route maps, manifests, migration invariants                | `tests/<domain>/`                     | The manifest owns every discovered test exactly once           |
| Unit                 | A deterministic function's input/output, boundaries, and errors                | Owning domain beside related behavior | Stimulus map label and fallback behavior                       |
| Integration          | Persistence, authorization, adapters, transactions, module seams               | Owning domain with isolated fixtures  | Invitation mutation leaves no partial record on invalid input  |
| Browser              | A user can navigate, operate accessible controls, and observe rendered results | Owning product domain                 | Staff can edit stimulus and see the saved state                |
| Responsive / visual  | Geometry, wrapping, overflow, placement, focus, and breakpoint transitions     | Same browser domain and test identity | The stimulus panel remains usable at its declared narrow width |
| Deployed             | Hosting, external service wiring, production redirects and configuration       | Owning app's opt-in or release suite  | A deployed route reaches the configured Sanity dataset         |

A browser screenshot is evidence of pixels; a Playwright assertion is evidence of behavior. A successful source check is evidence of a source contract; it is not runtime proof. Unit plus browser coverage is often appropriate for a renderer: one test checks transformation logic, another reaches and asserts the actual output.

## 2. Ownership

Start with the source, route, package, or product workflow that owns the behavior. Keep the assertion there. A consumer repository tests only the integration boundary it adds; do not copy a package's full test suite into every app.

| Repository  | Test domains follow                                                               | Example owner boundaries                                    |
| ----------- | --------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `docs`      | Editor, document workspace, authored blocks, package exports                      | Workspace CRUD; Markdown rendering; Docs package API        |
| `scraping`  | Canvas, browser workflows, collections, transcripts, syllabus extraction, tooling | Canvas normalization; browser scrape; CLI/package contracts |
| `standards` | Hygiene, Testing, Reporting, actions, standards tooling                           | Reporter workbook; suite manifest; quality runner           |
| `styling`   | UI components, theme, generated documents, tooling and package surface            | Form controls; hue utilities; spreadsheet export            |
| `systems`   | Systems-owned content, route integration, repository tooling                      | Content-domain rendering; quality/config helpers            |
| `website`   | Product domains and host-only integration                                         | `dashboard/stimulus`, `public/articles`, `access`, `sanity` |

Within each repository, use folders for **product/source domains**, then subfolders for meaningful feature boundaries. Do not create a directory solely to say `unit`, `integration`, `visual`, `regression`, or to contain one file. Keep test files, fixtures, harnesses, and focused configs with their domain when they serve only that domain. Put genuinely shared runner support under `tests/harness/` (or the established equivalent), not in a second peer copy of a domain. Remove empty folders and merge duplicate peers after a move.

### Website domain example

This tree is representative: it shows the ownership pattern and current dashboard domains; other feature and support subfolders are abbreviated.

```text
tests/
├── access/                       # authentication, identity, authorization, security
├── activities/                   # learner-facing activity workflows
│   ├── fallacies/
│   └── power-source/
├── content/                      # schema and reusable content contracts
│   └── terra-content/
├── dashboard/
│   ├── authoring/
│   ├── billing/
│   ├── classes/
│   ├── create/
│   ├── identity/
│   ├── plans/
│   ├── partners/
│   ├── problems/
│   ├── rooms/
│   ├── schedule/
│   ├── sourcing/
│   ├── stimulus/                 # map, paths, towns, staff browser journey
│   └── workshops/
├── infrastructure/              # Netlify and scheduled functions
├── media/                        # media APIs and processing
├── public/
│   ├── contact/
│   └── articles/                 # reader-facing routes and rendering
├── sanity/                       # Studio, admin, diagnostics, analytics
├── socials/
├── platform/                     # app-wide platform contracts
├── shared/                       # cross-domain errors, queries, and text helpers
├── tooling/                      # cloud, generation, quality, runner, and setup
├── harness/                      # shared test runtime only
├── results/                      # generated evidence, never a source domain
├── README.md
└── types.ts
```

This is an ownership example, not a mandatory identical tree for every repository. For example, `scraping` should have a Canvas domain only if Canvas is a source/product owner there. Avoid vague `shared` or `utilities` buckets when a source domain is known. A utility used by only one feature belongs to that feature; a genuinely reusable package contract belongs with the package.

## 3. Manifests

The test tree answers **who owns this behavior**. The canonical manifest answers **how it runs**. Keep those maps separate:

```text
tests/dashboard/stimulus/map.test.ts       # owner and behavior
config/tests.json                          # suite, command, file, project/config
```

Use `config/tests.json` where the repository's runner supports it. The shared `@terra-symposium/testing` plan uses ordered suites with repository-relative command arguments and an optional working directory. Assign test cases with either `owns` globs or an exact `files` list; use `modules` for imported support files when the manifest uses explicit inventories. The Website runner adds configs, projects, config routes, and opt-in suites while keeping its `files` and `modules` inventory. Read each repository's schema and runner; validate the actual manifest instead of copying a superficially similar format.

Require every discovered test, spec, fixture, helper, harness, and imported test module to have exactly one manifest owner. Expand globs during the check. Browser entry specs and imported case files both need an explicit ownership story. A manifest proves assignment and execution setup; it does not prove the test contains a meaningful assertion.

Validate test references after normalizing separators and resolving them from the repository root. Reject traversal components and paths whose `realpath` escapes the repository or relevant nested `tests/` root; allow package-local roots such as `packages/example/tests/`. Include both `..` and symlink-escape regressions. Textual prefix checks alone are not a filesystem boundary.

Keep the execution graph visible: fast contracts and units first; isolated API/integration next; browser and responsive suites in their required role/service contexts; deployed or live-provider checks separately marked when they require external state. CI should invoke canonical suites once, in dependency order. A listing command proves collection only. Record actual execution, retries, skips, interruptions, and cleanup separately. Select the config that owns the domain server: Website Terra Content uses its own `content` project, while the isolated root runner collects only `root-astro-*` and `root-public-*`. `No tests found` means collection was misrouted; it is not a passing suite.

In Standards, the workspace runner keeps progress and package `spec` output visible. A package may emit JUnit into its own `tests/results/` during the run; the root aggregator consumes and deletes that temporary XML, leaving only the repository's maintained workbook and PowerPoint. Do not substitute screenshots or manually authored JUnit for executed case output.

## 4. Artifacts and imports

All test output belongs **inside the repository's `tests/` directory**. Never create a sibling `results/` next to `tests/`.

```text
tests/
├── results/
│   ├── report.xlsx       # canonical workbook, grouped by repository/domain
│   ├── report.pptx       # canonical deck, grouped by repository/domain
│   ├── report.xlsx       # domain rows and embedded incremental ledger
│   └── report.pptx       # domain sections and visual evidence
└── dashboard/stimulus/
```

The reporting contract is exactly one maintained workbook and one maintained PowerPoint per repository. Keep both under `tests/results/`; never create a sibling `results/` or persist per-suite, per-run, JSON, image, trace, or JUnit output there. Embed selected screenshots in the relevant PowerPoint slide and keep the workbook row linked to the same stable test identity. A run upserts only observed identities and preserves cases it did not execute. Stable identities include domain, file, project, test title, and viewport. Store the selected retry number, not per-attempt chronology. Stage captures and report files temporarily, validate the two Office files, atomically replace the applicable artifacts, then remove staging output.

Standards stores its incremental merge ledger in a hidden worksheet inside `report.xlsx`; it is not a third output file. Reconcile renamed tests through an explicit old-to-new file map, and retire an old identity only after the replacement emits real test cases. Partial runs preserve unexecuted identities. Cover successful moves, assertion failures, unexecuted suites, and unmigrated paths.

Artifact counts and paths are audit snapshots, not a permanent guarantee. Check the current filesystem and run metadata after each partial or full run; every consumer must prove its resolved output root and partial-update behavior before claiming conformance.

Use imports that make ownership and execution explicit:

- Test package contracts through the package name and exported subpath after building; importing `dist/...` bypasses the package `exports` map. Pair export-surface checks with behavior assertions, for example `@terra-symposium/docs` and `@terra-symposium/docs/datatable`.
- For a CLI that starts a package manager or other child process, put a deterministic executable shim first in a temporary `PATH`; assert the child's working directory, arguments, and success or failure result. Restore environment variables and remove the temporary directory in `finally`.
- For generated routes, create colliding source paths in a temporary consumer and run the real CLI. Assert the conflicting inputs and route appear in the diagnostic, and that failure happens before the downstream server/build tool starts.
- For authored metadata parsers, provide malformed frontmatter through the real content entry point. Assert the parse failure is surfaced before downstream rendering starts; this proves the consumer contract and early failure boundary together.
- For a multi-stage CLI that writes indexes or copies assets before invoking a host renderer, assert those intermediate artifacts directly for both inclusion and exclusion options. Keep the claim limited to the verified stage when the isolated temporary host cannot complete its downstream build.
- Import application code through its public package or source-owned module path; avoid reaching into another domain's private test helper.
- Keep test-only shared helpers under `tests/harness/`; import them by a stable relative path from the owning test.
- Keep fixtures close to the tests that create and clean them. Promote a fixture only after distinct domains truly reuse it.
- Avoid import-only aggregators that hide cases from discovery. If a runner needs an aggregator, declare both it and its imported test modules in the manifest and verify collection.
- Use the configured alias only when that alias exists in the actual test runner and type checker. Do not rely on editor-only path resolution.

## 5. Migration

Before restructuring, capture the files and cases collected by every command/config, including project, viewport, skip, retry, duration, and prerequisite. Map every old assertion to its new owner or state why it is removed. Afterward, compare the same inventory and environment. Update imports, manifests, configs, CI, fixtures, README, generated output rules, and redirects together. Never infer that a feature is defunct from a test name; confirm current source and replacement behavior first.

- Run README audits after path edits. Inspect the matched text before rewriting it: broad placeholder rules can flag literal directives or visible filenames. Fix an overbroad matcher and add a regression case instead of obscuring clear documentation to satisfy a false positive.
