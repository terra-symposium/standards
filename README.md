# Standards

## Overview

Standards gives project teams shared tools and guidance for reliable development.

- **Features:**
  - Check and safely fix repository source with Hygiene.
  - Add React and Astro error boundaries.
  - Collect browser test evidence and reporting artifacts.
  - Run ordered test plans with file ownership checks.

This repository publishes four packages and keeps one private Braces fork for internal tooling:

| Package                                           | Purpose                                  | Status    |
| ------------------------------------------------- | ---------------------------------------- | --------- |
| [Hygiene](packages/hygiene/README.md)             | Repository checks and focused APIs.      | Published |
| [Boundaries](packages/error-boundaries/README.md) | React error boundaries.                  | Published |
| [Reporting](packages/reporting/README.md)         | Playwright evidence and artifacts.       | Published |
| [Testing](packages/testing/README.md)             | Test-plan orchestration.                 | Published |
| [Braces](packages/braces/README.md)               | Internal fork used by workspace tooling. | Private   |

## Configuration

### Environment

Use Node.js 22.23.4 and pnpm 10.30.3 for workspace development. Individual package runtime requirements are documented in their READMEs.

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm run build
pnpm run test
```

`dist/` contains generated output.

### Usage

### Installation

Install only the packages a consuming project needs:

```sh
pnpm add -D @terra-symposium/hygiene
pnpm add @terra-symposium/boundaries
pnpm add -D @terra-symposium/reporting @playwright/test
pnpm add -D @terra-symposium/testing
```

Hygiene runs on changed and untracked files by default. Use `--all` for the configured full scope and `--warn` for a read-only run:

```sh
pnpm exec hygiene
pnpm exec hygiene hygiene --all
pnpm exec hygiene hygiene --all --warn
```

Consumers own their `hygiene.json`, native tool settings, application policy, credentials, and test services. Keep secrets in the consuming environment. See the [Hygiene setup guide](docs/1-hygiene/0-getting-started/get-started.md) and the [package migration guide](docs/1-hygiene/2-additional-skills/package/references/migration.md).

### Checks

| Command                | Checks                                                     |
| ---------------------- | ---------------------------------------------------------- |
| `pnpm run hygiene`     | Changed and untracked files                                |
| `pnpm run hygiene:all` | Full configured Hygiene scope                              |
| `pnpm run test`        | Project test plan                                          |
| `pnpm run build`       | Workspace packages                                         |
| `pnpm run docs:build`  | Documentation site                                         |
| `pnpm run verify`      | Hygiene, tests, build, and documentation build in sequence |

Hygiene can apply supported safe fixes; inspect its diff before committing. `pnpm run verify` uses Hygiene's default fix behavior. See the [Hygiene workflow guide](docs/1-hygiene/0-getting-started/get-started.md) for scopes and skip controls. Consumers should also run their application builds and functional checks.

For documentation changes, edit the source under `docs/`, build the site, and preview the affected route before review.

## Development

### Local servers

Start the Standards Docs site and open it in your browser:

```sh
pnpm run docs
```

For a built-site preview, run `pnpm run docs:build` first, then start the preview and open it:

```sh
pnpm exec docs preview --port 2050 --open
```

### Documentation

Keep source-controlled documentation aligned with implementation and record consequential architectural decisions as concise shared project memory. Include the context, rationale, trade-offs, and expected consequences; link the record from affected code or guidance. Canonical agent skill instructions live in Docs, while generated copies in `.agents/skills/` are maintained from this repository.

### Publishing

### Agent skills

<!-- SKILLS CATALOG START -->

### Catalog

This inventory is generated from repository Docs pages marked `skill: true`.

| Skill | Use it for |
| --- | --- |
| [docs / css-compact](https://github.com/terra-symposium/docs/blob/development/docs/1-developer/5-agent-tooling/0-css-compact/SKILL.md) | Compact CSS and DOM styling hooks with utilities, pruning, and audited renames. |
| [docs / docs-tree-hygiene](https://github.com/terra-symposium/docs/blob/development/docs/1-developer/5-agent-tooling/2-tree-hygiene/SKILL.md) | Audit and standardise Docs navigation and attachment names before renaming. |
| [docs / readme-standardisation](https://github.com/terra-symposium/docs/blob/development/docs/1-developer/5-agent-tooling/3-readme/SKILL.md) | Write reader-focused repository, package, and folder READMEs. |
| [salesphere / salesphere-standup](https://github.com/salesphere-vh/salesphere/blob/development/docs/agents/skills/standup/SKILL.md) | Review the previous seven calendar days of Salesphere Git activity across every local and remote branch, then create a verified standup deck and an atomic feature register. |
| [scraping / canvas](https://github.com/terra-symposium/scraping/blob/development/docs/agents/skills/canvas/SKILL.md) | Collect authorized Canvas course materials and transcripts with source provenance. |
| [scraping / syllabus](https://github.com/terra-symposium/scraping/blob/development/docs/agents/skills/syllabus/SKILL.md) | Collect and verify public curriculum source records for local scraping projects. |
| [standards / ci](https://github.com/Terra-Symposium/standards/blob/development/docs/1-hygiene/2-additional-skills/ci/SKILL.md) | Triage failing CI runs and repair the owning check or workflow. |
| [standards / compact](https://github.com/Terra-Symposium/standards/blob/development/docs/1-hygiene/2-additional-skills/compact/SKILL.md) | Compact source structure, shared UI classes, and generated files safely. |
| [standards / deploy](https://github.com/Terra-Symposium/standards/blob/development/docs/1-hygiene/2-additional-skills/deploy/SKILL.md) | Deploy Terra changes and verify remote behavior. |
| [standards / git](https://github.com/Terra-Symposium/standards/blob/development/docs/1-hygiene/2-additional-skills/git/SKILL.md) | Review and manage Git commits, issues, pull requests, branches, and worktrees. |
| [standards / hygiene](https://github.com/Terra-Symposium/standards/blob/development/docs/1-hygiene/2-additional-skills/hygiene/SKILL.md) | Review repository health, security, UI, source, browser, and workflow with Hygiene. |
| [standards / port](https://github.com/Terra-Symposium/standards/blob/development/docs/1-hygiene/2-additional-skills/port/SKILL.md) | Assign and safely acquire Terra development ports. |
| [standards / pruning](https://github.com/Terra-Symposium/standards/blob/development/docs/1-hygiene/2-additional-skills/pruning/SKILL.md) | Prune repository files, output, refs, worktrees, Codex storage, and duplicate skills. |
| [standards / repo](https://github.com/Terra-Symposium/standards/blob/development/docs/1-hygiene/2-additional-skills/repo/SKILL.md) | Structure Terra Astro repos; place routes, actions, features, and shared UI. |
| [standards / repos](https://github.com/Terra-Symposium/standards/blob/development/docs/1-hygiene/2-additional-skills/repos/SKILL.md) | Coordinate a requested workflow across multiple repositories. |
| [standards / review](https://github.com/Terra-Symposium/standards/blob/development/docs/4-reporting/skills/review/SKILL.md) | Review Terra repository health or weekly contributor progress. |
| [standards / sanitymigration](https://github.com/Terra-Symposium/standards/blob/development/docs/1-hygiene/2-additional-skills/sanitymigration/SKILL.md) | Plan and run safe Sanity schema and content migrations with delayed cleanup. |
| [standards / security](https://github.com/Terra-Symposium/standards/blob/development/docs/1-hygiene/2-additional-skills/security/SKILL.md) | Review source security policy and remediate dependency alerts. |
| [standards / storage](https://github.com/Terra-Symposium/standards/blob/development/docs/1-hygiene/2-additional-skills/storage/SKILL.md) | Audit local disk usage and reclaim space from caches and generated files while preserving user data. |
| [standards / test](https://github.com/Terra-Symposium/standards/blob/development/docs/3-testing/0-getting-started/test/SKILL.md) | Create, order, run, repair, and report Terra tests. |
| [standards / typecentralization](https://github.com/Terra-Symposium/standards/blob/development/docs/1-hygiene/2-additional-skills/typecentralization/SKILL.md) | Group, merge, name, and document shared TypeScript contracts after Hygiene centralization. |
| [styling / presentation-template](https://github.com/Terra-Symposium/styling/blob/development/docs/styling/2-documents/presentation/_SKILL.md) | Create and revise editable PowerPoint templates and a narrative demo deck. |
| [styling / ui](https://github.com/Terra-Symposium/styling/blob/development/docs/styling/1-colouring/ui/SKILL.md) | Review Terra UI clarity, accessibility, and responsiveness. |
| [uni / uni-canvas-scraping](https://github.com/kaimacann/uni/blob/development/docs/agents/skills/uni-canvas-scraping/SKILL.md) | Reconcile authorized Canvas captures with existing Uni course notes. |
| [website / generation-syllabus-alignment](https://github.com/terra-symposium/website/blob/development/docs/agents/skills/generation-syllabus-alignment/SKILL.md) | Run and test Syllabus Analysis, which splits an uploaded syllabus into units and recommends arcs for each one. Use when testing the /dashboard/syllabus page, changing segmentation or matching, or adding a new curriculum authority. |
| [website / sanity](https://github.com/terra-symposium/website/blob/development/docs/agents/skills/sanity/SKILL.md) | Maintain Website Sanity schemas, query accessors, and field-use audits. |

26 discoverable skills across 7 repositories.

<!-- SKILLS CATALOG END -->

Build the local marketplace and add it to Codex:

```sh
pnpm run skills:package
codex plugin marketplace add /absolute/path/to/standards
codex plugin add terra-skills@terra-skills-local
```

The marketplace uses the generated skill bundle in `dist/`. Rebuild it after changing a skill. To make the plugin available to others, publish it to a workspace or a reachable marketplace.

### Packages

Published package changes use Changesets and the development-branch release workflow. For a public behavior or metadata change, update implementation, declarations, README, tests, and package metadata together. Build and test the package, run the workspace build and test plan, then create and review a Markdown file under `.changeset/`. Choose patch for a compatible fix, minor for a compatible public addition, and major for a breaking change. Documentation-only changes that do not change the published contract do not need a Changeset.

Review the package as a consumer: confirm its exports resolve to shipped declarations, required files are included, each CLI runs without monorepo-only imports, and consumers install the required runtime and peer dependencies. A workspace build alone does not prove that a tarball is self-contained.

### Integration

Fetch current remote state, rebase the pull-request branch onto its target, run relevant validation and history checks, then push a rewritten branch with `--force-with-lease` when required. Merge into `development` with Rebase and merge; use Squash and merge only for one indivisible change. Promote `development` to `main` through a separate reviewed pull request; do not merge `main` back into `development`.

Open pull requests against `development` and review the results of [`hygiene.yml`](https://github.com/Terra-Symposium/standards/blob/development/.github/workflows/hygiene.yml) before merging. Keep unrelated changes out of the pull request. Before discarding changes or rewriting history, inspect the working tree and preserve wanted work.

## Repo

### Structure

- `packages/`: published tools and private Braces fork.
- `apps/hygiene/`: Hygiene reporting dashboard.
- `config/`: workspace scripts and tool configuration.
- `scripts/`: repository checks and skill-catalog generation.
- `docs/`: project documentation.
- `tests/`: shared test plan and integration coverage.

## License

Maintained by Terra Symposium. See the repository [LICENSE](https://github.com/Terra-Symposium/standards/blob/development/LICENSE) for license terms.
