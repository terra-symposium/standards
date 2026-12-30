---
title: Ordering
---

# Ordering

Use this skill when deciding what to run, in which order, against which branch or deployment, or when a suite is expensive, stateful, or responsive.

Follow [`test-structure-and-responsive-evidence.md`](test-structure-and-responsive-evidence.md) for ownership inventories, consolidation, and responsive coverage. Inspect source media rules and measure UI for each scenario; do not run a blanket viewport matrix.

## Boundary

Read the Playwright config, package scripts, test README, selected tests, fixture setup, and reporter settings. Record the run context:

| Field     | Record                                              |
| --------- | --------------------------------------------------- |
| Revision  | Branch, commit, worktree, or deployment URL         |
| Command   | Exact command and environment/profile               |
| Selection | Projects, files, groups, workers, retries, timeouts |
| Viewports | Selected names and actual dimensions                |
| Services  | Auth, database, CMS, storage, external dependencies |
| Evidence  | Expected inventory and artifact directory           |

Use the runtime pinned by the repository (`.nvmrc`, Volta, or equivalent) and run its setup verifier before interpreting suite results. In the same shell used for tests, record `node --version`, `command -v node`, `pnpm --version`, and `command -v pnpm`; confirm subprocesses inherit that runtime. A passing run on an unsupported runtime is not repository verification. If the pinned runtime is unavailable, inspect installed runtime managers and versions before treating the environment as blocked.

Never switch a dirty worktree between branches. Use a separate clean worktree or an explicit deployed target when comparing refs. A missing server, expired session, or unavailable dependency is a context blocker, not a passing result.

## Dependencies

Use manifest order if the runner orchestrates it. Otherwise follow this dependency sequence:

<Nodes nodes={`[     {"id":"static","type":"origin","data":{"title":"Diff and static checks"}},     {"id":"focused","type":"process","data":{"title":"Focused unit and integration"}},     {"id":"owner","type":"process","data":{"title":"Owning domain"}},     {"id":"consumers","type":"process","data":{"title":"Dependent consumers"}},     {"id":"browser","type":"process","data":{"title":"Public and authenticated browser"}},     {"id":"viewport","type":"process","data":{"title":"Scenario viewports"}},     {"id":"complete","type":"terminator","data":{"title":"Full suite and evidence"}} ]`} edges={`[     {"id":"static-focused","source":"static","target":"focused"},     {"id":"focused-owner","source":"focused","target":"owner"},     {"id":"owner-consumers","source":"owner","target":"consumers"},     {"id":"consumers-browser","source":"consumers","target":"browser"},     {"id":"browser-viewport","source":"browser","target":"viewport"},     {"id":"viewport-complete","source":"viewport","target":"complete"} ]`} />

Use the README and CI workflow to distinguish CI suites, separate browser runners, and opt-in suites.

The order is a dependency graph, not a way to hide failures. If an earlier gate fails, report later gates as unexecuted or blocked. Do not skip earlier contracts because a later browser test happens to pass. Treat Playwright `--list` as collection evidence only; it does not execute browser assertions. Inspect wrapper and config behavior to determine which secrets or services collection needs and which are execution-only prerequisites.

## Execution

### Parallel work

- Use the narrowest command that answers the question.
- Parallelize only when suites share no mutable services.
- Keep configured workers unless a run proves a resource limit.
- Serialize only when a shared resource requires it.

### Run context

- Isolate stateful Sanity, database, auth, and mutation suites.
- Reuse auth state only with isolation and expiry handling.
- Use headed mode only for sign-in, capture, or diagnosis.

### Viewports

- Start with the affected size and nearby measured thresholds.
- Avoid blanket matrices; one pass proves only that scenario and size.

Use `config/tests.json` and configured scripts rather than inventing runners. Validate ownership before execution. Read package scripts and Playwright config for exact commands; projects and build scripts differ by repository. Record the command actually run and finish with the configured hygiene gate.

Set `PLAYWRIGHT_ASTRO_URL` for an explicit target; do not replace required context silently. Select viewports during collection from scenario tags and reasons. Use `PW_VIEWPORTS` only for declared selections and record dimensions and rationale. Do not select `all` by default.

## Policy

After a failure, rerun the smallest reproducible test with the same project, fixture, viewport, and target. Then run adjacent sizes required by the same source media rule or measured transition, and any dependent domain. Preserve the first failure and every later retry in the ledger; retries do not erase flakiness.

## Completion accounting

Baseline collection must precede reorganization; compare the same environment and cache state afterward. Check for:

- missing tests, projects, groups, or viewports;
- unexpected skips, retries, timeouts, or interruptions;
- browser or terminal errors, even on passed cases;
- missing screenshots, workbook rows, slides, or diagnostics;
- cleanup failures or leaked run-scoped data.

:::caution[Do not call a partial run green]

Report every unexecuted context explicitly. Completion requires matching expected, collected, and executed identities, including intentional skips and setup failures.

:::

For detailed ownership mapping, test consolidation, file naming, viewport selection, evidence persistence, and migration validation, follow [`test-structure-and-responsive-evidence.md`](test-structure-and-responsive-evidence.md).
