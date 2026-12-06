---
title: Get started
description: Install, configure, and run Terra Hygiene locally and in CI.
---

Terra Hygiene checks changed and untracked files by default. `--all` scans the configured source scope; `--warn` disables autofixes. Builds and functional tests remain separate.

For agent-led repository validation, use the [Hygiene skill](/1-hygiene/2-additional-skills/hygiene/_SKILL/). The [skill catalog](https://github.com/Terra-Symposium/standards/blob/development/.agents/README.md) lists other workflows and their owners.

## How the package is organised

The Hygiene package is the shared runner and distribution; its capabilities are focused check families inside that package. Install it once, then choose the aggregate command for CI or a focused command when working on one family. This keeps one configuration and one source scope without treating each capability as a separately installed package.

| Layer                    | Owns                                                                | Use it for                                                                                                                                                |
| ------------------------ | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Aggregate runner         | Configuration loading, phase order, progress, and combined reports. | `pnpm exec hygiene quality --all --warn` in CI.                                                                                                           |
| Focused capability       | One check family and its supported fixer.                           | `pnpm exec documentation --all --warn`, `pnpm exec security --all --warn`, or another command from the [capability map](/1-hygiene/1-packages/packages/). |
| Consumer build and tests | Compilation, runtime behavior, and functional scenarios.            | Separate build and test jobs after the Hygiene checks.                                                                                                    |

Core provides shared configuration and source scope. Each focused capability owns its checks. The aggregate runner sequences those capabilities; it is not another capability page in the package map.

## Install and run

Requires Node.js `>=18.18`. Install the aggregate runner with your repository's package manager:

|||[pnpm]

```sh
pnpm add -D @terra-symposium/hygiene
```

|||

|||[npm]

```sh
npm install --save-dev @terra-symposium/hygiene
```

|||

For a first scan in a Git checkout that has not configured its own tools yet, add this minimal `quality.json` at the repository root or in `config/`. It limits checks that require separately installed tools; it is a bootstrap example, not the recommended long-term policy:

```json
{
  "$schema": "./node_modules/@terra-symposium/hygiene/quality.schema.json",
  "sourceRoots": ["src"],
  "extensions": [".js", ".jsx", ".ts", ".tsx"],
  "enabledChecks": {
    "format": false,
    "lint": false,
    "knip": false,
    "dead-code": false
  }
}
```

Adjust `$schema` relative to the file. Enable Prettier, ESLint, Knip, and TypeScript checks only after installing and configuring those tools in the consumer repository. Hygiene does not supply their native configuration. Run from the repository root so the default config lookup selects `quality.json` or `config/quality.json`; `--all` checks the configured source roots even when the checkout has no changed files:

```sh
pnpm exec hygiene quality --all --warn
```

The run summary reports the selected files and completed checks. A missing or invalid config fails before checks begin. Once the repository configures native tools, remove temporary disabled-check entries and enable the intended checks.

A root `quality.json` uses its directory as the project root and `<root>/config` as `configRoot`. A `config/quality.json` uses its parent as the project root and its own directory as `configRoot`. Set `root` or `configRoot` explicitly to override these defaults.

## Configure quality.json

| Field                                                                   | Purpose                                                                             |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `sourceRoots`, `includeRoots`, `extensions`                             | Select source files.                                                                |
| `aliases`, `externalPrefixes`                                           | Classify internal and external imports.                                             |
| `frameworkEntryExports`                                                 | Keep framework-discovered exports in Knip.                                          |
| `protectedIdentifiers`, `renameExports`                                 | Control naming maintenance. Export renames default to off.                          |
| `tools.prettier`, `tools.eslint`, `tools.knip`, `tools.tsc`             | Select installed executables. Local `node_modules/.bin` takes priority over `PATH`. |
| `tsconfig`, `typecheckRoots`, `typecheckExtensions`, `typecheckCommand` | Configure TypeScript checks.                                                        |
| `enabledChecks`, `autofix`                                              | Enable checks and individual safe fixers.                                           |
| `qualityCommands`, `recommendationCommands`                             | Run repository-owned static checks without a native equivalent.                     |
| `github`                                                                | Include read-only repository health analytics.                                      |

The [capability map](/1-hygiene/1-packages/packages/) identifies each capability and command. The installed `quality.schema.json` lists all fields and valid values. Hygiene excludes dependencies and generated output through its shared classifier. Do not add consumer-specific skipped directories, files, or single-use exclusions; correct the classifier or generation boundary instead.

### Checks and fixes

Most checks are enabled unless `enabledChecks.<name>` is `false`. `accessibility`, `display-name`, and `documented-cmds` require an explicit `true` during rollout. `error-boundaries` is mandatory. `performance-patterns` is advisory and runs only when `performancePatterns` is configured.

Normal runs apply eligible fixes; `--warn` is read-only. Set `autofix.<name>` to `false` to disable one fixer. Fixer keys use camel case (`displayName`, `documentedCmds`, `repeatedClasses`, `regexDedup`, `tailwindCanonical`); check keys use kebab case. Ambiguous changes remain findings for review. See the owning [Documentation](/1-hygiene/1-packages/documentation/), [Formatting](/1-hygiene/1-packages/formatting/), [Imports](/1-hygiene/1-packages/imports/), [Naming](/1-hygiene/1-packages/naming/), [Patterns](/1-hygiene/1-packages/patterns/), [Refactoring](/1-hygiene/1-packages/refactoring/), [Security](/1-hygiene/1-packages/security/), or [UI](/1-hygiene/1-packages/ui/) page for behavior and policy examples.

For source documentation, `documentation.required` supports `types`, `functions`, `exportedFunctions`, `noInlineFunctions`, and `importSection`. The last option requires an `IMPORTS` block heading before import declarations. Documentation findings are read-only; Hygiene does not invent descriptions. Set `documentation.cmdRoots` to check Markdown command examples.

### Repository commands

Use `qualityCommands` only for static checks without a native Hygiene equivalent. Keep builds and functional tests in separate scripts and CI steps. Each entry has a unique lowercase `name`, a `command`, and optional string-array `args`:

```json
{
  "qualityCommands": [
    { "name": "c-doc-params", "command": "make", "args": ["check-doc-params"] }
  ],
  "enabledCommands": { "c-doc-params": true }
}
```

`recommendationCommands` uses the same shape and `enabledRecommendations` toggle. Commands run from `root`, inherit the environment, and are not limited to changed files. A nonzero exit fails Hygiene. Use `--skip-commands` or `--skip-recommendations` for one run; `enabledChecks.command` and `enabledChecks.recommend` disable those categories.

### GitHub analytics and load timing

`github.repositories` accepts `owner/name` slugs. With authenticated `gh` read access, the report checks issues, pull requests, alerts, and available repository settings. `github.requiredFeatures` can require `dependencyGraph`, `dependabotAlerts`, `malwareAlerts`, `securityUpdates`, `versionUpdates`, `groupedUpdates`, `secretScanning`, `pushProtection`, or `codeScanning`. Unavailable data is reported as unknown, never zero. The check reads but does not change GitHub state.

`loadTesting` belongs to `@terra-symposium/reporting`. Its default warning and failure budgets are 2,000 ms and 5,000 ms. Override with `defaultBudget`, `testBudgets` keyed by `<file>::<full title>`, or `operationBudgets` keyed by measurement name. Test-local overrides take precedence. See [load testing](/4-reporting/0-getting-started/load-testing/) for examples.

## Run locally and in CI

| Command                                  | Scope                       | Writes?        |
| ---------------------------------------- | --------------------------- | -------------- |
| `pnpm exec hygiene`                      | Changed and untracked files | Eligible fixes |
| `pnpm exec hygiene quality --warn`       | Changed and untracked files | No             |
| `pnpm exec hygiene quality --all`        | Full configured scope       | Eligible fixes |
| `pnpm exec hygiene quality --all --warn` | Full configured scope       | No             |

Changed-file mode needs a Git worktree. Use `--all` for archives and complete CI scans. Configured commands still run under `--warn` and may have their own side effects. Hygiene runs **Format → Static quality → Framework and type checks → Repository health**. Findings fail the command after all enabled checks finish. Review autofixes and the full diff; run builds and functional tests separately.

In a Git checkout, repositories can add scripts that resolve the shared runner from the Git root:

```json
{
  "scripts": {
    "hygiene": "node \"$(git rev-parse --show-toplevel)/scripts/hygiene-runner.mjs\" quality",
    "hygiene:all": "node \"$(git rev-parse --show-toplevel)/scripts/hygiene-runner.mjs\" quality --all"
  }
}
```

In CI, run `pnpm exec hygiene quality --all --warn`. If static commands already run in separate workflow steps, add `--skip-commands --skip-recommendations`. `--report-json <path>` writes a versioned report without changing the exit status. Upload it even on failure; the Hygiene dashboard expects a `hygiene` artifact with `hygiene.json` and available JUnit files. Run history reporting only from a full Git checkout and outside pull requests.

The repository-local `git rev-parse` scripts above require a Git worktree. For an exported source archive without `.git`, run the installed CLI directly from its project root with `pnpm exec hygiene quality --all --warn`.

For a failure, record the command, scope, exit status, findings, warnings, and fixes. Fix the owning source or policy, rerun the affected check, then follow the repository's instructions for its build and tests. See [Hygiene troubleshooting](/1-hygiene/2-additional-skills/hygiene/_SKILL/#troubleshooting).
