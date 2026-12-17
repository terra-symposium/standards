---
title: Suite runs
description: Configure suite ownership, execute in order, and diagnose failures.
---

## Suites

The test tree names the behavior owner; the manifest assigns suites and commands.

```text
tests/dashboard/stimulus/map.test.ts       # owner and behavior
config/tests.json                          # suite, command, file, project/config
```

Use `config/tests.json` where supported. Manifest formats differ; inspect each schema before reusing one.

|||[Shared testing package]

The `@terra-symposium/testing` plan stores ordered suites, repository-relative commands, and an optional working directory. Assign tests with `owns` globs or `files`; list imported support files under `modules` when inventories are explicit.

|||

|||[Website runner]

The Website runner adds configs, projects, config routes, and opt-in suites. Its `files` and `modules` inventory remains explicit.

|||

### Configs and projects

Require every discovered test, spec, fixture, helper, harness, and imported test module to have exactly one manifest owner. Expand globs during the check. Browser entry specs and imported case files both need an explicit ownership story. A manifest proves assignment and execution setup; it does not prove the test contains a meaningful assertion.

### Path ownership

Validate test references after normalizing separators and resolving them from the repository root. Reject traversal components and paths whose `realpath` escapes the repository or relevant nested `tests/` root; allow package-local roots such as `packages/example/tests/`. Include both `..` and symlink-escape regressions. Textual prefix checks alone are not a filesystem boundary.

## Runner examples

These repository details illustrate different runner boundaries.

===[Website project routing]

Select the config that owns the domain server. Website Terra Content uses its `content` project; the isolated root runner collects only `root-astro-*` and `root-public-*`. `No tests found` indicates routing or collection failed.

===

===[Standards output]

The workspace runner keeps progress and package `spec` output visible. Packages may emit temporary JUnit under their own `tests/results/`; the root aggregator consumes and removes it. Keep only the maintained workbook and PowerPoint. Screenshots and authored JUnit are not execution evidence.

===

## Context

### Runtime and prerequisites

Use the repository-pinned runtime and configured scripts. Record the exact command, target, project, environment, service prerequisites, and artifact root. A missing server, session, dependency, or external service blocks that context; it does not pass it.

### Collection and execution

List mode proves collection only. Record actual execution, retries, skips, interruptions, and cleanup. `No tests found` indicates a routing or collection problem.

## Execution

### Order

Follow the manifest order when the runner orchestrates it. Otherwise use this dependency sequence:

<Nodes nodes={`[
    {"id":"static","type":"origin","data":{"title":"Static and source checks"}},
    {"id":"unit","type":"process","data":{"title":"Focused unit and integration"}},
    {"id":"owner","type":"process","data":{"title":"Owning domain"}},
    {"id":"consumers","type":"process","data":{"title":"Dependent consumers"}},
    {"id":"browser","type":"process","data":{"title":"Browser and responsive"}},
    {"id":"full","type":"terminator","data":{"title":"Full suite and evidence"}}
]`} edges={`[
    {"id":"static-unit","source":"static","target":"unit"},
    {"id":"unit-owner","source":"unit","target":"owner"},
    {"id":"owner-consumers","source":"owner","target":"consumers"},
    {"id":"consumers-browser","source":"consumers","target":"browser"},
    {"id":"browser-full","source":"browser","target":"full"}
]`} />

Run authenticated or mutation-backed browser cases in their required contexts. Keep services isolated and preserve configured worker limits unless evidence shows a shared-resource constraint. CI should invoke canonical suites once.

### Rerun

After a failure, rerun the smallest reproducible case with the same project, fixture, viewport, and target. Do not mask failures with sleeps, broader selectors, skips, or timeout inflation. Report later unrun gates as unverified.

## Diagnosis

### Migrations

Before restructuring, capture the cases collected by every command and config, including project, viewport, skips, retries, duration, and prerequisites. Map every old assertion to a destination or document why it is retired. Compare the same inventory and environment afterward. Update imports, manifests, configs, CI, fixtures, README guidance, output rules, and redirects together. Never infer behavior is defunct from a test name; verify source and replacement behavior.

For behavior mapping, see [Coverage](/3-testing/2-execute/coverage/); for run reconciliation, see [Results](/3-testing/2-execute/results/).
