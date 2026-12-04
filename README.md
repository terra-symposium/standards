# Standards

## Purpose

Standards gives project teams shared tools and guidance for reliable development.

This repository publishes four packages:

| Package                                           | Purpose                             |
| ------------------------------------------------- | ----------------------------------- |
| [Hygiene](packages/hygiene/README.md)             | Repository checks and focused APIs. |
| [Boundaries](packages/error-boundaries/README.md) | React error boundaries.             |
| [Reporting](packages/reporting/README.md)         | Playwright evidence and artifacts.  |
| [Testing](packages/testing/README.md)             | Test-plan orchestration.            |

Hygiene provides the repository checker and focused APIs through named subpath exports; the other packages provide React error boundaries, Playwright evidence, and test orchestration.

## Environment

Use Node.js 22.23.4 and pnpm 10.30.3 for workspace development. Individual package runtime requirements are documented in their READMEs.

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm run build
pnpm run test
```

The repository is organised around `packages/` (publishable code), `config/` (workspace scripts and tool settings), `docs/` (this site and agent guidance), `tests/` (the shared test plan and integration coverage), and `dist/` (generated output).

## Usage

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
pnpm exec hygiene quality --all
pnpm exec hygiene quality --all --warn
```

Consumers own their `quality.json`, native tool settings, application policy, credentials, and test services. Keep secrets in the consuming environment. See the [Hygiene setup guide](docs/1-hygiene/0-getting-started/get-started.md) and the [package migration guide](docs/1-hygiene/2-additional-skills/package/references/migration.md).

### Validation

| Command                | Checks                                                     |
| ---------------------- | ---------------------------------------------------------- |
| `pnpm run hygiene`     | Changed and untracked files                                |
| `pnpm run hygiene:all` | Full configured Hygiene scope                              |
| `pnpm run test`        | Project test plan                                          |
| `pnpm run build`       | Workspace packages                                         |
| `pnpm run docs:build`  | Documentation site                                         |
| `pnpm run verify`      | Hygiene, tests, build, and documentation build in sequence |

Hygiene can apply supported safe fixes; inspect its diff before committing. `pnpm run verify` uses Hygiene's default fix behavior. See the [Hygiene workflow guide](docs/1-hygiene/0-getting-started/get-started.md) for scopes and skip controls. Consumers should also run their application builds and functional checks.

For documentation changes, edit the owning page under `docs/`, build the site, and inspect the changed route:

```sh
pnpm run docs:build
pnpm exec docs preview --port 2050
```

Use [Hygiene](docs/1-hygiene/0-getting-started/get-started.md) for repository checks, [Boundaries](docs/2-boundaries/0-concepts/boundary-model.mdx) for failure handling, [Testing](docs/3-testing/0-getting-started/test-plan.md) for test plans, and [Reporting](docs/4-reporting/0-getting-started/overview.mdx) for evidence.

## Documentation

### Docs

Run `pnpm run docs` for the local site and `pnpm run docs:build` for static output. The site is built from `docs/`.

### Skills

Organise documentation around reader tasks and keep package facts aligned with source. The [Docs leaf guide](https://github.com/Terra-Symposium/docs/blob/main/docs/0-consumer/1-authoring/1-leaf.md) covers audience, hierarchy, and rendered-page review.

Agent skills provide focused workflows for recurring repository tasks. Their canonical instructions live in Docs; generated `.agents/skills/` files make them available to coding agents. Edit the owning Docs page, then regenerate the catalog and executable files from Standards.

This inventory is generated from repository Docs pages marked `skill: true`.

<!-- SKILLS CATALOG START -->

### Catalog

This inventory is generated from repository Docs pages marked `skill: true`.

| Skill                                                                                                                                                                            | Use it for                                                                                                                                                                                                                             |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [docs / css-compact](https://github.com/Terra-Symposium/docs/blob/development/docs/1-developer/5-agent-tooling/0-css-compact/SKILL.md)                                           | Compact CSS and DOM styling hooks with utilities, pruning, and audited renames.                                                                                                                                                        |
| [docs / docs-tree-hygiene](https://github.com/Terra-Symposium/docs/blob/development/docs/1-developer/5-agent-tooling/2-tree-hygiene/SKILL.md)                                    | Audit and standardise Docs navigation and attachment names before renaming.                                                                                                                                                            |
| [docs / readme-standardisation](https://github.com/Terra-Symposium/docs/blob/development/docs/1-developer/5-agent-tooling/3-readme/SKILL.md)                                     | Write reader-focused repository, package, and folder READMEs.                                                                                                                                                                          |
| [standards / ci](https://github.com/terra-symposium/standards/blob/development/docs/1-hygiene/2-additional-skills/ci/_SKILL.md)                                                  | Triage failing CI runs and repair the owning check or workflow.                                                                                                                                                                        |
| [standards / deploy](https://github.com/terra-symposium/standards/blob/development/docs/1-hygiene/2-additional-skills/deploy/_SKILL.md)                                          | Deploy Terra changes and verify remote behavior.                                                                                                                                                                                       |
| [standards / git](https://github.com/terra-symposium/standards/blob/development/docs/1-hygiene/2-additional-skills/git/_SKILL.md)                                                | Review and manage Git commits, issues, pull requests, branches, and worktrees.                                                                                                                                                         |
| [standards / port](https://github.com/terra-symposium/standards/blob/development/docs/1-hygiene/2-additional-skills/port/_SKILL.md)                                              | Assign and safely acquire Terra development ports.                                                                                                                                                                                     |
| [standards / pruning](https://github.com/terra-symposium/standards/blob/development/docs/1-hygiene/2-additional-skills/pruning/_SKILL.md)                                        | Prune repository files, output, refs, worktrees, Codex storage, and duplicate skills.                                                                                                                                                  |
| [standards / quality](https://github.com/terra-symposium/standards/blob/development/docs/1-hygiene/2-additional-skills/quality/_SKILL.md)                                        | Run Quality, audit repository hygiene, and repair source safely.                                                                                                                                                                       |
| [standards / repos](https://github.com/terra-symposium/standards/blob/development/docs/1-hygiene/2-additional-skills/repos/_SKILL.md)                                            | Coordinate a requested workflow across multiple repositories.                                                                                                                                                                          |
| [standards / review](https://github.com/terra-symposium/standards/blob/development/docs/4-reporting/skills/review/SKILL.md)                                                      | Review Terra repository health or weekly contributor progress.                                                                                                                                                                         |
| [standards / security](https://github.com/terra-symposium/standards/blob/development/docs/1-hygiene/2-additional-skills/security/_SKILL.md)                                      | Review source security policy and remediate dependency alerts.                                                                                                                                                                         |
| [standards / test](https://github.com/terra-symposium/standards/blob/development/docs/3-testing/0-getting-started/test/SKILL.md)                                                 | Create, order, run, repair, and report Terra tests.                                                                                                                                                                                    |
| [styling / presentation-template](https://github.com/Terra-Symposium/styling/blob/development/docs/styling/2-documents/presentation/_SKILL.md)                                   | Create and revise editable PowerPoint templates and a narrative demo deck.                                                                                                                                                             |
| [styling / ui](https://github.com/Terra-Symposium/styling/blob/development/docs/styling/1-colouring/ui/SKILL.md)                                                                 | Review Terra UI clarity, accessibility, and responsiveness.                                                                                                                                                                            |
| [website / generation-syllabus-alignment](https://github.com/Terra-Symposium/terra-symposium-website/blob/development/docs/agents/skills/generation-syllabus-alignment/SKILL.md) | Run and test Syllabus Analysis, which splits an uploaded syllabus into units and recommends arcs for each one. Use when testing the /dashboard/syllabus page, changing segmentation or matching, or adding a new curriculum authority. |
| [website / sanity](https://github.com/Terra-Symposium/terra-symposium-website/blob/development/docs/agents/skills/sanity/SKILL.md)                                               | Maintain Website Sanity schemas, query accessors, and field-use audits.                                                                                                                                                                |

17 discoverable skills across 4 repositories.

<!-- SKILLS CATALOG END -->

From this repository, build the local marketplace and add it to Codex:

```sh
pnpm run skills:package
codex plugin marketplace add /absolute/path/to/standards
codex plugin add terra-skills@terra-skills-local
```

The marketplace uses the generated skill bundle in `dist/`. Rebuild it after changing a skill. To make the plugin available to others, publish it to a workspace or a reachable marketplace.

## Publishing

### Packages

Published package changes use Changesets and the development-branch release workflow. For a public behavior or metadata change, update implementation, declarations, README, tests, and package metadata together. Build and test the package, run the workspace build and test plan, then create and review a Markdown file under `.changeset/`. Choose patch for a compatible fix, minor for a compatible public addition, and major for a breaking change. Documentation-only changes that do not change the published contract do not need a Changeset.

Review the package as a consumer: confirm its exports resolve to shipped declarations, required files are included, each CLI runs without monorepo-only imports, and consumers install the required runtime and peer dependencies. A workspace build alone does not prove that a tarball is self-contained.

## Integration

Fetch current remote state, rebase the pull-request branch onto its target, run relevant validation and history checks, then push a rewritten branch with `--force-with-lease` when required. Merge into `development` with Rebase and merge; use Squash and merge only for one indivisible change. Promote `development` to `main` through a separate reviewed pull request; do not merge `main` back into `development`.

Open pull requests against `development` and review the results of [`quality.yml`](https://github.com/Terra-Symposium/standards/blob/development/.github/workflows/quality.yml) before merging. Keep unrelated changes out of the pull request. Before discarding changes or rewriting history, inspect the working tree and preserve wanted work.

## License

Maintained by Terra Symposium. See the repository [LICENSE](https://github.com/Terra-Symposium/standards/blob/development/LICENSE) for license terms.
