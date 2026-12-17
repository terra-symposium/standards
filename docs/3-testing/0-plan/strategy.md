---
title: Strategy
description: Decide how to prove each behavior and where its assertion belongs.
---

Behavior, owner, runner, and evidence need separate maps.

## Proof layer

Inventory checks prove structure and assignment, not behavior. Add another proof level only when it checks a distinct boundary.

| Level                | Proves                                                                         | Typical location                      | Example                                                        |
| -------------------- | ------------------------------------------------------------------------------ | ------------------------------------- | -------------------------------------------------------------- |
| Contract / inventory | Exports, ownership, route maps, manifests, migration invariants                | `tests/<domain>/`                     | The manifest owns every discovered test exactly once           |
| Unit                 | A deterministic function's input/output, boundaries, and errors                | Owning domain beside related behavior | Stimulus map label and fallback behavior                       |
| Integration          | Persistence, authorization, adapters, transactions, module seams               | Owning domain with isolated fixtures  | Invitation mutation leaves no partial record on invalid input  |
| Browser              | A user can navigate, operate accessible controls, and observe rendered results | Owning product domain                 | Staff can edit stimulus and see the saved state                |
| Responsive / visual  | Geometry, wrapping, overflow, placement, focus, and breakpoint transitions     | Same browser domain and test identity | The stimulus panel remains usable at its declared narrow width |
| Deployed             | Hosting, external service wiring, production redirects and configuration       | Owning app's opt-in or release suite  | A deployed route reaches the configured Sanity dataset         |

Screenshots show pixels; assertions prove behavior. A renderer may need unit coverage for transformation logic and browser coverage for its output.

## Owner

### Repositories

Test each behavior with its source, route, package, or product owner. Consumers test only the integration boundary they add; do not copy package suites.

| Repository  | Test domains follow                                                               | Example owner boundaries                                    |
| ----------- | --------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `docs`      | Editor, document workspace, authored blocks, package exports                      | Workspace CRUD; Markdown rendering; Docs package API        |
| `scraping`  | Canvas, browser workflows, collections, transcripts, syllabus extraction, tooling | Canvas normalization; browser scrape; CLI/package contracts |
| `standards` | Hygiene, Testing, Reporting, actions, standards tooling                           | Reporter workbook; suite manifest; hygiene runner           |
| `styling`   | UI components, theme, generated documents, tooling and package surface            | Form controls; hue utilities; spreadsheet export            |
| `systems`   | Systems-owned content, route integration, repository tooling                      | Content-domain rendering; hygiene/config helpers            |
| `website`   | Product domains and host-only integration                                         | `dashboard/stimulus`, `public/articles`, `access`, `sanity` |

## Test tree

### Domain folders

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
├── tooling/                      # cloud, generation, hygiene, runner, and setup
├── harness/                      # shared test runtime only
├── results/                      # generated evidence, never a source domain
├── README.md
└── types.ts
```

This is an ownership example, not a mandatory identical tree for every repository. For example, `scraping` should have a Canvas domain only if Canvas is a source/product owner there. Avoid vague `shared` or `utilities` buckets when a source domain is known. A utility used by only one feature belongs to that feature; a genuinely reusable package contract belongs with the package.

### Support files

Keep test files, fixtures, harnesses, and focused configs with their source domain when they serve only that domain. Put genuinely shared runner support under `tests/harness/` (or the established equivalent). Do not create folders solely for `unit`, `integration`, `visual`, or `regression`, or to contain one file. Treat generated output as support data, not a product domain; remove empty folders and duplicate peers after moves.

## Keep cases

Keep cases separate when they prove different:

- actors or permissions;
- states or failure boundaries;
- cleanup guarantees.

Merge only when one assertion-bearing case still proves each distinct contract. Test counts do not show coverage.

For cases, browser behavior, suite runs, coverage, and evidence, see [Test files](/3-testing/1-design/file-structure/), [Browser tests](/3-testing/1-design/browser-tests/), [Suite runs](/3-testing/2-execute/suites/), [Coverage](/3-testing/2-execute/coverage/), and [Results](/3-testing/2-execute/results/).
