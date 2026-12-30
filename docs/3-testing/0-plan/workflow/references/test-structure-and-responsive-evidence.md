# Test structure and responsive evidence

Use this reference when reorganizing a repository's test inventory or selecting browser viewports. The goal is one authoritative owner for each behavior, with the least expensive reliable proof and no duplicated execution.

## Assign ownership from the source tree

1. Inventory production source and routes, test files, runners, fixtures, package scripts, CI commands, consumers, and available duration data before moving or removing tests.
2. Use the source tree as the ownership map, including monorepo package and project boundaries. Mirror paths where that keeps ownership clear; a coherent product-domain tree takes precedence over literal path mirroring. Name files for the owning source module, route, or domain, not for a milestone or assertion style.
3. Give each behavior one authoritative test owner. A consumer test should cover only the integration boundary that consumer adds. Reusable components belong to their package; applications cover composition and product-specific behavior; demos cover only demo-specific behavior.
4. Keep separate files when the runner, role, initial state, service isolation, or failure-recovery boundary requires independent execution. Otherwise consolidate sister files into a coherent owner file and remove import-only aggregators.
5. Merge browser cases when they share a journey, fixture, role, and page setup. Use named Playwright steps for observable transitions such as create, edit, save, reload, duplicate, and delete. Keep authorization boundaries, persistence, accessibility, and independent failure recovery as distinct assertions or tests where an early failure would hide unrelated behavior.
6. Use unit or API tests for pure transformations and validation. Use real components, accessible controls, and public entrypoints for browser behavior; do not substitute source-text checks for observable interactions.

Before migration, build a case-level map: existing file/case, source owner, observable assertion, execution layer, dependencies, duration, destination scenario, and disposition. Derive the behavior inventory from the current routes, components, actions, roles, and failure paths, not just existing tests. Inspect current source and intended replacements before deleting tests; names, old plans, and apparent age do not prove functionality is defunct. For repeated or nested records, test duplicate child keys and invalid parent IDs; assert the mutation target and returned state resolve to the same record. For each material behavior record initial, empty, loading, valid, invalid, success, failure, retry, and cleanup states where applicable, plus authorization and responsive risks. Every assertion must map to a retained scenario or an explicit deletion reason. Retire an assertion only when its proof is redundant, temporary, or obsolete; document the reason and the surviving proof or accepted coverage gap. A request for exhaustive coverage is complete only when every material behavior has executable proof at a reliable layer; an unavailable external environment is a blocker, not proof.

## Domain layout

Name folders for the source or product owner, not test style. Nest each feature under the owner it serves.

| Domain                      | Example owner        |
| --------------------------- | -------------------- |
| Reader routes               | `public/articles`    |
| Authentication and security | `access`             |
| Sanity administration       | `sanity`             |
| Staff stimulus workflow     | `dashboard/stimulus` |
| Shared schemas              | `content`            |

Keep each behavior in one home. Place feature fixtures and harnesses beside that owner; centralize only support shared across domains. Keep filenames short in context, preserve runner suffixes, and remove empty or duplicate folders after moves. Support and generated output are not product domains.

When paths change, update manifests, runner configs, imports, fixtures, CI, and the focused test README together. Derive commands and suite claims from scripts and CI. Keep the README to ownership, canonical commands, CI and opt-in suites, and material limits.

## Manifest ownership

Use the canonical `config/tests.json`; do not maintain duplicate registries. Expand ownership patterns and require every discovered test file to have exactly one owner. Include entry specs and imported test modules.

| Check             | Evidence                                                                             |
| ----------------- | ------------------------------------------------------------------------------------ |
| File ownership    | Every discovered file maps to one manifest owner.                                    |
| Collection        | List every declared config and project; collection does not prove execution.         |
| Viewports         | Compare expected, collected, and executed test/viewport identities, including skips. |
| Auxiliary configs | Classify as runnable, diagnostic-only, or obsolete.                                  |
| CI and scripts    | Each canonical suite runs once; opt-in suites are explicit.                          |

Prefer direct specs over import-only aggregators. Replace hardcoded file-to-config routing with the manifest map. Share startup and authentication where safe; serialize only proven shared mutable resources. Use readiness assertions instead of sleeps or network-idle waits.

## Terra source ownership

| Repository | Owns                                                        | Consumer boundary                            |
| ---------- | ----------------------------------------------------------- | -------------------------------------------- |
| Docs       | Workspace, editor, rich blocks, simulated CRUD              | Host integration added by the consumer       |
| Website    | Authorization, Sanity operations, migrations, host adapters | Product workflow and host wiring             |
| Styling    | Reusable components, variants, responsive primitives        | Application composition and workflow         |
| Standards  | Hygiene, reporting, test runner, composite actions          | Public consumers call the package/action     |
| Portfolio  | Demo-specific and host composition behavior                 | Shared component behavior stays with Styling |

Treat architecture, integration, visual, and regression as proof descriptions, not domains. Retain a consumer test only when it proves a boundary the source package cannot.

## Choose viewports for each scenario

For each browser scenario, inspect the component's source media/container queries and measure the rendered UI in a real browser. Identify the failure mode a size can expose: wrapping, overflow, hidden controls, navigation changes, placement, keyboard reachability, or altered interaction. Record the relevant source rule or measured transition, the selected viewport names and dimensions, and why each size adds coverage.

Declare only the scenario's meaningful viewport combinations using native Playwright tags and a `viewport-reason` annotation. After all scenarios in a suite are annotated, set the shared Reporting helper to `viewportPolicy: 'declared'`; viewport selection must happen during collection, with no viewport-selection runtime skips. Project-level `grep` may separate site or role contexts when the Reporting helper combines it with viewport selection; verify the resulting collection instead of assuming either filter alone is complete. If a transition changes behavior, cover the affected interaction immediately below, at, and above the measured threshold; add narrow or wide extremes only when they expose another risk. Run layout-independent logic once at the canonical desktop size. Do not multiply every test by a standard viewport catalog. Explain each additional viewport.

The reporting helper may retain a legacy default for unmigrated consumers. Migrated suites declare their own selections through the supported catalog/configuration, and the runner must execute exactly those declared combinations. Report expected and executed test/viewport combinations so omissions are visible.

## Keep evidence programmatic and resumable

Capture screenshots from the test run with stable scenario and step identities. Persist each capture and its metadata to the repository's configured output folder as it is produced, so an interrupted run, rerun subsection, or repeated viewport can be reconciled without agent intervention. Generate screenshots, workbooks, and screenshot-only PowerPoints through the shared Reporting package. PowerPoints used as visual evidence contain captured test screenshots; they are not manually assembled from summaries.

Distinguish current-run captures from historical captures. A folder-based report may combine valid captures from completed subsets, but it must label expected versus executed combinations and preserve interruption or retry state. Historical captures for retired cases or viewports must not count as current coverage. A report is not proof that a test passed: pair it with runner results, retries, skips, diagnostics, and cleanup outcomes.

## Validate and measure the migration

Compare the same environment and cache conditions before and after: startup/build time, browser sessions, collected scenarios, viewport combinations, slow fixtures, and total runtime. Validate moved imports, test collection, manifest ownership, duplicate execution, focused behavior, and the complete declared inventory. Run relevant type, build, hygiene, and diff checks. Record assertion retirements and confirm expected and executed inventories match with no unexplained skips, retries, or cleanup leaks.
