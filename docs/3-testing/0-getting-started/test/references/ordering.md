---
title: Ordering
---

# Ordering

Use this skill when deciding what to run, in which order, against which branch or deployment, or when a suite is expensive, stateful, or responsive.

Follow [`test-structure-and-responsive-evidence.md`](test-structure-and-responsive-evidence.md) for ownership inventories, consolidation, and responsive coverage. Inspect source media rules and measure UI for each scenario; do not run a blanket viewport matrix.

## Boundary

Read the Playwright config, package scripts, test README, selected test files, fixture setup, and reporter configuration. Record:

- branch, commit, worktree, or deployment URL;
- exact command and environment/profile;
- selected projects, files, groups, workers, retries, and timeout settings;
- selected viewport names and actual dimensions;
- authentication, database, CMS, storage, and external-service prerequisites;
- expected test inventory and artifact directory.

Use the runtime pinned by the repository (`.nvmrc`, Volta, or equivalent) and run its setup verifier before interpreting suite results. In the same shell used for tests, record `node --version`, `command -v node`, `pnpm --version`, and `command -v pnpm`; confirm subprocesses inherit that runtime. A passing run on an unsupported runtime is not repository verification. If the pinned runtime is unavailable, inspect installed runtime managers and versions before treating the environment as blocked.

Never switch a dirty worktree between branches. Use a separate clean worktree or an explicit deployed target when comparing refs. A missing server, expired session, or unavailable dependency is a context blocker, not a passing result.

## Dependencies

Use the canonical manifest's suite order when it declares one. Check whether the runner actually orchestrates that order; if it accepts one suite at a time, invoke declared suites manually in order. Distinguish suites selected by CI from browser suites with separate runners and opt-in suites, using the README and CI workflow as evidence. Otherwise, use this order unless repository configuration proves a different dependency graph:

1. diff hygiene and static/source-contract checks;
2. focused unit and fast integration tests for the changed owner;
3. the owning domain suite;
4. adjacent domains that consume the changed contract;
5. public browser checks;
6. authenticated and mutation-backed browser checks;
7. browser checks at the scenario-specific viewports justified by its layout risks;
8. full configured suite and evidence artifacts.

The order is a dependency graph, not a way to hide failures. If an earlier gate fails, report later gates as unexecuted or blocked. Do not skip earlier contracts because a later browser test happens to pass. Treat Playwright `--list` as collection evidence only; it does not execute browser assertions. Inspect wrapper and config behavior to determine which secrets or services collection needs and which are execution-only prerequisites.

## Execution

- Use the narrowest command that answers the current question.
- Run independent source and unit suites in parallel when they do not share mutable services.
- Keep the repository's configured worker limits. Reduce workers only after a focused run demonstrates a shared service or fixture limit, and record the reason.
- Keep stateful Sanity, database, auth, and mutation projects isolated. Use serial execution only for a documented shared resource.
- Reuse one prepared authenticated state only when the owning fixture guarantees isolation and expiry handling.
- Use headless mode for ordinary regression coverage. Use headed mode only for sign-in, visual capture, or a diagnosis that needs a real browser surface.
- Run the affected viewport first while fixing, then nearby widths that exercise the same source breakpoint or measured transition. Do not expand to a blanket matrix; a single passing viewport proves only that selected scenario and size.

Use the repository's canonical manifest (`config/tests.json`) and configured scripts rather than inventing alternate runners. Validate file ownership before execution. Read the owning package scripts and Playwright config for exact commands; project names and build scripts differ by repository. Record the command actually run and finish with the repository's configured hygiene gate.

Set `PLAYWRIGHT_ASTRO_URL` for an explicit target instead of silently replacing a required context. Configure viewport selection at collection time from the scenarios' native tags and reasons. Use `PW_VIEWPORTS` only when it represents the declared selections for that run; record selected dimensions and scenario rationale. Do not select `all` by default.

## Policy

After a failure, rerun the smallest reproducible test with the same project, fixture, viewport, and target. Then run adjacent sizes required by the same source media rule or measured transition, and any dependent domain. Preserve the first failure and every later retry in the ledger; retries do not erase flakiness.

## Completion accounting

A run is complete only when the expected inventory matches the collected and executed inventories, including intentional skips and setup failures. Baseline collection must precede reorganization; compare the same environment and cache state after changes. Check for:

- missing test files, projects, groups, or viewports;
- unexpected skips, retries, timeouts, and interruptions;
- browser console/page/request errors and terminal errors on passed tests;
- missing screenshots, workbook rows, slides, or diagnostics;
- fixture cleanup failures and leaked run-scoped data.

Report unexecuted contexts explicitly. Never summarize a partial matrix as “green”.

For detailed ownership mapping, test consolidation, file naming, viewport selection, evidence persistence, and migration validation, follow [`test-structure-and-responsive-evidence.md`](test-structure-and-responsive-evidence.md).
