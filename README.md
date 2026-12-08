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
