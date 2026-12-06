# Testing

## Overview

Testing helps teams run a repository’s checks in a predictable order.

The `test-runner` runner executes Standards shared checks and the suites declared in a repository
test plan. It checks that each test file has one owning suite and rejects duplicate suite commands.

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
	"coverage": "config/test-coverage.json",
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

`--suites unit,contracts` selects named local suites while retaining shared checks. `--shared-only`
runs Standards checks without local suites. The runner prefers `config/tests.json`, then accepts
legacy `config/terra-tests.json`, followed by `tests/tests.json`, `tests/terra-tests.json`,
`.tests.json`, and `.terra-tests.json` when no manifest is specified. A repository with no custom
suites may omit the manifest.

Each suite declares one command and an `owns` list of repository-relative test globs. Review
commands and working directories before running a plan from an unfamiliar repository. Do not place
secrets in the manifest.

## Source-function coverage

Test-file ownership proves that every test file belongs to a suite. It does not prove that source
behavior has tests. To require that for a source scope, add a repository-relative coverage manifest
to `config/tests.json`:

Set `coverage` alongside `version` and `suites` in the same test plan. The suite list and test
ownership rules remain unchanged.

The coverage manifest lists production source globs and accounts for every runtime function-like
declaration in those files, including private helpers and callbacks. Add
`// @terra-test-source <id>` to each declaration, then map that ID to one or more test references.
Put `// @terra-test-id <id>` immediately before each corresponding `test()` or `it()` case. The
validator parses JavaScript, JSX, TypeScript, and TSX with the correct syntax mode and requires a
recognized `assert.*` or `expect(...).to*()` call directly inside the registered test callback.

Classify a declaration as tested behavior when the case asserts its contract. Use an `excluded` item
only for a concrete reason, such as a callback whose output is observed through its owning public
behavior; callback and owner-covered exclusions still need linked assertion-bearing cases. Type-only
declarations and source files with no runtime functions need no function item. Every production
source root must be included in the declared globs; the validator cannot find files outside those
globs.

This enforces an auditable source-to-test map, not a coverage percentage or assertion-quality score.
Review that each expected value and scenario meaningfully proves the intended behavior. Braces is
the reference scope: its manifest covers all runtime declarations in the public API, parser,
compiler, expander, stringifier, utilities, and build script, with public-boundary assertions for
private callbacks where direct testing would couple to implementation details.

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

Quality can apply safe fixes; review the diff before committing. No separate browser or Playwright
test command is defined here.

### Contributing

`src/` owns the CLI and public API. `action.yml` exposes the GitHub Action. Standards is the source of truth; update the public Action mirror when publishing an implementation change.

`src/` owns the CLI and public API. `action.yml` exposes the GitHub Action. Standards is the source
of truth; update the public Action mirror when publishing an implementation change.

Keep the manifest as the single suite inventory. When reorganizing tests, account for moved, merged,
or retired assertions and update the guide. Add a Changeset for a published behavior change.

Open changes through the repository pull-request workflow; see the [root README](../../README.md).

### Documentation

Keep usage guidance aligned with package behavior and the public Action contract. Record consequential architectural decisions as concise, source-controlled shared project memory with context, rationale, trade-offs, and consequences. Publish package changes through the Standards Changesets workflow.

## License

Apache-2.0. See the repository [LICENSE](../../LICENSE).
