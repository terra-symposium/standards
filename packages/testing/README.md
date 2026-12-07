# Testing

## Overview

Testing helps teams run a repository’s checks in a predictable order.

The `test-runner` runner executes Standards shared checks and the suites declared in a repository test plan. It checks that each test file has one owning suite and rejects duplicate suite commands.

- **Features:**
  - Run named suites from a repository test plan in order.
  - Check that every discovered test file has one owning suite.
  - Run shared Standards checks with or without local suites.
- **Limitations:** Consumers provide the commands, tools, and test services.

## Configuration

### Installation

Node.js `>=20`. The runner invokes the tools named in the consumer's manifest; install them in that repository.

```sh
pnpm add -D @terra-symposium/testing
```

Create `config/tests.json`:

```json
{
	"version": 1,
	"suites": [
		{
			"name": "unit",
			"command": "pnpm",
			"args": ["run", "test:unit"],
			"owns": ["tests/unit/**/*.test.ts"]
		}
	]
}
```

### Usage

Run the plan from the consuming repository root:

```sh
pnpm exec test-runner run --manifest config/tests.json
```

`--suites unit,contracts` selects named local suites while retaining shared checks. `--shared-only` runs Standards checks without local suites. The runner prefers `config/tests.json`, then accepts legacy `config/terra-tests.json`, followed by `tests/tests.json`, `tests/terra-tests.json`, `.tests.json`, and `.terra-tests.json` when no manifest is specified. A repository with no custom suites may omit the manifest.

Each suite declares one command and an `owns` list of repository-relative test globs. Review commands and working directories before running a plan from an unfamiliar repository. Do not place secrets in the manifest.

## Development

### Structure

- `src/`: test plan runner and public CLI.
- `action.yml`: GitHub Action interface.
- `tests/`: runner and ownership validation coverage.
- `docs/`: project documentation.

### Checks

| Command                | Checks                        |
| ---------------------- | ----------------------------- |
| `pnpm run hygiene:all` | Full configured Hygiene scope |
| `pnpm run test`        | Unit or project tests         |
| `pnpm run build`       | Build output                  |

Quality can apply safe fixes; review the diff before committing. No separate browser or Playwright test command is defined here.

### Contributing

`src/` owns the CLI and public API. `action.yml` exposes the GitHub Action. Standards is the source of truth; update the public Action mirror when publishing an implementation change.

Keep the manifest as the single suite inventory. When reorganizing tests, account for moved, merged, or retired assertions and update the guide. Add a Changeset for a published behavior change.

Open changes through the repository pull-request workflow; see the [root README](../../README.md).

### Documentation

Keep usage guidance aligned with package behavior and the public Action contract. Record consequential architectural decisions as concise, source-controlled shared project memory with context, rationale, trade-offs, and consequences. Publish package changes through the Standards Changesets workflow.

## License

Apache-2.0. See the repository [LICENSE](../../LICENSE).
