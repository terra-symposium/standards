# Hygiene

## Overview

Hygiene helps teams find and safely fix problems in their source code.

- **Features:**
  - Run configured source checks on changed files or the full repository.
  - Apply supported fixes and produce reviewable hygiene reports.
  - Import focused APIs for formatting, naming, security, and refactoring.
- **Limitations:** Consumers configure checks, tools, tests, and credentials.

## Configuration

### Installation

Use Node.js 18.18 or later. Install the package and create a `hygiene.json` at the repository root (or under `config/`):

```sh
pnpm add -D @terra-symposium/hygiene
```

```json
{
	"$schema": "./node_modules/@terra-symposium/hygiene/hygiene.schema.json",
	"sourceRoots": ["src"],
	"extensions": [".js", ".jsx", ".ts", ".tsx", ".astro"],
	"nonNativeArchitecture": { "stylesDirectory": "src/styles" },
	"enabledChecks": { "format": false, "lint": false, "knip": false, "dead-code": false }
}
```

Enable external checks after installing and configuring their native tools in the consuming repository. Run hygiene, then review any edits:

```sh
pnpm exec hygiene
git diff --check
git diff
```

### Usage

| Command                                  | Scope                       | Writes fixes? |
| ---------------------------------------- | --------------------------- | ------------- |
| `pnpm exec hygiene`                      | Changed and untracked files | Yes           |
| `pnpm exec hygiene hygiene --all`        | All configured files        | Yes           |
| `pnpm exec hygiene hygiene --all --warn` | All configured files        | No            |

The package exports focused APIs under `/core`, `/reports`, `/ui`, `/languages`, `/documentation`, `/formatting`, `/imports`, `/naming`, `/patterns`, `/refactoring`, and `/security`. See the [package guide](../../docs/1-hygiene/1-packages/packages.mdx) for contracts and CLI bins.

`hygiene.json` selects source roots, checks, autofixes, tools, and repository-owned static commands. Keep builds and functional tests in separate scripts. Put secrets in the consuming environment, never in config or Hygiene reports. The React and Astro error-boundary check is mandatory.

The `non-native-architecture` check requires authored stylesheets to live directly under the configured `stylesDirectory` (default `src/styles`), with no nested folders. It rejects inline `<style>`, `<script>`, and native `<dialog>` tags, and native `.html`/`.htm` pages. A required native tag needs an immediately preceding, reasoned `hygiene-ignore non-native-architecture -- ...` comment; a native HTML page needs the same directive in its file. Keep each stylesheet named for the component or feature it serves. Put interaction in React/Terra components, server behavior in Astro actions or API modules, and stylesheet files in the flat styles directory. See the [Non-native Architecture skill](../../docs/1-hygiene/2-additional-skills/non-native-architecture/SKILL.md).

For a specific declaration whose identity or evaluation order must remain, place a `// hygiene-ignore single-use -- <concrete reason>` comment immediately before it or its TSDoc. The exemption applies only to that declaration's single-use finding.

## Development

### Structure

- `src/capabilities/`: focused checks and core utilities.
- `src/lib/`: aggregate orchestration.
- `tests/`: behavior fixtures and package coverage.
- `config/`: package hygiene and test configuration.

### Checks

| Command                | Checks                                                                             |
| ---------------------- | ---------------------------------------------------------------------------------- |
| `pnpm run hygiene:all` | Full configured Hygiene scope, including `non-native-architecture` when configured |
| `pnpm run test`        | Unit or project tests                                                              |
| `pnpm run build`       | Build output                                                                       |

Run the focused architecture gate with `pnpm exec hygiene non-native-architecture --all --warn`.

Hygiene can apply safe fixes; review the diff before committing. No separate browser or Playwright test command is defined here.

### Contributing

`src/capabilities/` owns focused checks and core utilities; `src/lib/` owns aggregate orchestration. Add positive and negative fixtures for transforms, verify syntax and rollback behavior, and review autofix diffs. Published changes need a Changeset.

Open changes through the repository pull-request workflow; see the [root README](../../README.md).

### Documentation

Keep package guidance aligned with supported checks and configuration behavior. Record consequential architectural decisions as concise, source-controlled shared project memory with context, rationale, trade-offs, and consequences.

## License

See the repository [LICENSE](../../LICENSE).
