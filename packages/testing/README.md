# Testing

## Overview

Testing helps teams run a repository’s checks in a predictable order.

The `test-runner` runner executes Standards shared checks and the suites declared in a repository test plan. It checks that each test file has one owning suite and rejects duplicate suite commands.

## Get started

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

`--suites unit,contracts` selects named local suites while retaining shared checks. `--shared-only` runs Standards checks without local suites. The runner prefers `config/tests.json`, then accepts legacy `config/terra-tests.json`, followed by `tests/tests.json`, `tests/terra-tests.json`, `.tests.json`, and `.terra-tests.json` when no manifest is specified. A repository with no custom suites may omit the manifest.

Each suite declares one command and an `owns` list of repository-relative test globs. Review commands and working directories before running a plan from an unfamiliar repository. Do not place secrets in the manifest.

## Source-function coverage

Test-file ownership proves that every test file belongs to a suite. It does not prove that source behavior has tests. To require that for a source scope, add a repository-relative coverage manifest to `config/tests.json`:

Set `coverage` alongside `version` and `suites` in the same test plan. The suite list and test ownership rules remain unchanged.

The coverage manifest lists production source globs and accounts for every runtime function-like declaration in those files, including private helpers and callbacks. Add `// @terra-test-source <id>` to each declaration, then map that ID to one or more test references. Put `// @terra-test-id <id>` immediately before each corresponding `test()` or `it()` case. The validator parses JavaScript, JSX, TypeScript, and TSX with the correct syntax mode and requires a recognized `assert.*` or `expect(...).to*()` call directly inside the registered test callback.

Classify a declaration as tested behavior when the case asserts its contract. Use an `excluded` item only for a concrete reason, such as a callback whose output is observed through its owning public behavior; callback and owner-covered exclusions still need linked assertion-bearing cases. Type-only declarations and source files with no runtime functions need no function item. Every production source root must be included in the declared globs; the validator cannot find files outside those globs.

This enforces an auditable source-to-test map, not a coverage percentage or assertion-quality score. Review that each expected value and scenario meaningfully proves the intended behavior. Braces is the reference scope: its manifest covers all runtime declarations in the public API, parser, compiler, expander, stringifier, utilities, and build script, with public-boundary assertions for private callbacks where direct testing would couple to implementation details.

## Configuration

Each suite declares one command and exactly one ownership form: `owns` for repository-relative test globs, or `files` for an explicit repository-relative test-file list. `modules` lists imported support files when the manifest format requires an exact inventory. The validator discovers runnable `*.test.*` and `*.spec.*` files, verifies exact entries exist, and checks that every discovered case file has one suite owner. Review commands and working directories before running a plan from an unfamiliar repository. Do not place secrets in the manifest.

Ownership is not execution proof. If a suite command delegates to a fixed package list, make sure every package whose files it owns is actually in that list, or give the package a separate suite command. The validator cannot infer which files a command executes.

## Source behavior coverage

The coverage validator is implemented in this Standards worktree but is not in the currently published `@terra-symposium/testing@0.3.3`; consumers can enable it only after the pending Changeset is released. After release, add `"coverage": "config/test-coverage.json"` to `config/tests.json`. The coverage manifest declares source globs, then inventories every runtime function-like declaration in those files as tested behavior or a specific exclusion. Every discovered runtime function must link to one or more assertion-bearing tests, including functions classified as callbacks, framework hooks, generated adapters, or owner-covered helpers. Non-runtime declarations such as types do not need function items. Each item maps a stable source ID to one or more stable test IDs and, for exclusions, a category and specific reason:

```json
{
	"version": 1,
	"sources": ["src/**/*.ts"],
	"items": [
		{
			"id": "accounts.create",
			"source": "src/accounts.ts",
			"kind": "behavior",
			"tests": [
				{
					"id": "accounts.create.invalid-input",
					"file": "tests/accounts.test.ts"
				}
			]
		},
		{
			"id": "accounts.id-type",
			"source": "src/accounts.ts",
			"kind": "excluded",
			"category": "type-only",
			"reason": "Compile-time alias with no runtime behavior."
		}
	]
}
```

Put `// @terra-test-source <id>` in the leading comments of every runtime function-like declaration in the declared source globs, including private functions and callbacks. Put `// @terra-test-id <id>` immediately before each corresponding `test()` or `it()` case under `tests/`. The validator parses JavaScript, TypeScript (`.ts`, `.mts`, `.cts`), JSX, and TSX using the matching TypeScript syntax mode. Keep file extensions accurate: parsing a typed test as JavaScript can corrupt its syntax tree and hide a real assertion. A regression fixture covers a typed test callback. TSX JSX attribute calls such as `cn(...)` are not mistaken for method declarations. It rejects unmarked or unlisted functions, stale links, test references outside `tests/`, and IDs that do not mark a runnable `test()` or `it()` case containing a recognized `assert.*` or `expect(...).to*()` assertion directly in its callback body. Test paths are normalized and resolved before acceptance, so `tests/../src/example.test.ts` and a symlink inside `tests/` pointing elsewhere cannot satisfy the boundary. Disabled, focused, describe, and step calls (`skip`, `todo`, `fixme`, `only`, `describe`, `step`, and `fails`) do not count as cases. Assertions found only inside nested function definitions do not qualify. `callback` and `owner-covered` exclusions still require a linked case and a concrete reason. A source behavior may link to multiple tests, and one test may demonstrate multiple related behaviors.

For example, `expect(createAccount()).toEqual({ id: 1 })` is recognized as a direct test assertion. Keep at least one executable assertion in the registered case; assertions hidden only in a helper do not establish coverage.

The parser makes function accounting exhaustive within the declared source globs, but the globs still define the repository boundary. Include every production-owned source root and keep generated or vendored code out through deliberate scope choices. The syntax check proves that a recognized assertion call appears directly in the marked callback, not that the callback runs it conditionally, that its expected value is correct, or that the scenario meaningfully proves the contract; review each test body. Assertions delegated to nested helpers need a direct assertion in the case or a future explicit helper-aware contract. Repositories without the `coverage` field receive only test-file ownership checks and must not claim function coverage.

Include data-only and public re-export modules in `sources` when auditing whether a package boundary is complete. They may correctly produce no function items; constants and exports are verified through behavior tests on their consuming API, while the validator's one-to-one inventory applies to runtime function-like declarations only. A passing validator proves completeness only for the listed files, so compare those files with each package's production source tree before reporting repository-wide function coverage.

For a concrete mapping, `config/test-coverage.json` links Hygiene's formatter entry point and its generated-file filter, configuration search, and rollback callbacks to the direct assertions in `tests/capabilities/formatting/run-formatting.test.mjs` and `tests/runner/runner.test.mjs`. Callback declarations are independently inventoried; map each to the case that exercises its observable result instead of grouping every declaration under the exported function's row.

Put a `@terra-test-source` marker before a function's TSDoc block. A marker between the TSDoc and declaration detaches the documentation under the repository's source checks.

## Validation

### Checks

| Command                | Checks                        |
| ---------------------- | ----------------------------- |
| `pnpm run hygiene:all` | Full configured Hygiene scope |
| `pnpm run test`        | Unit or project tests         |
| `pnpm run build`       | Build output                  |

Hygiene can apply safe fixes; review the diff before committing. No separate browser or Playwright test command is defined here.

### Contributing

`src/` owns the CLI and public API. `action.yml` exposes the GitHub Action. Standards is the source of truth; update the public Action mirror when publishing an implementation change.

`src/` owns the CLI and public API. `action.yml` exposes the GitHub Action. Standards is the source of truth; update the public Action mirror when publishing an implementation change.

Keep the manifest as the single suite inventory. When reorganizing tests, account for moved, merged, or retired assertions and update the guide. Add a Changeset for a published behavior change.

Open changes through the repository pull-request workflow; see the [root README](../../README.md).

### Documentation

Keep usage guidance aligned with package behavior and the public Action contract. Record consequential architectural decisions as concise, source-controlled shared project memory with context, rationale, trade-offs, and consequences. Publish package changes through the Standards Changesets workflow.

## License

Apache-2.0. See the repository [LICENSE](../../LICENSE).

### Collect a responsive acceptance run

For the complete consumer workflow, including discovery, phase execution, dirty-worktree provenance and PowerPoint review, see [Responsive acceptance runs](../../docs/4-reporting/0-test-evidence/playwright-evidence.mdx).

For standard acceptance, use only the fixed `xs`, `sm`, `md`, `lg`, `xl`, and `2xl` catalog and the dimensions exported by `@terra-symposium/reporting/viewports`. The standard acceptance helper rejects extra names, missing names, and changed dimensions. For separately reported application-specific boundaries, explicitly pass `{ matrix: "supplement" }` with nonstandard names and positive integer sizes. Duplicate dimensions are allowed only as distinct names, and the native collector validates each identity. The standard contract remains unchanged; a supplemental matrix cannot replace it. Derive the project list and source revision from the same checkout. A dirty worktree is valid test input; do not stash, reset or discard the user's edits to satisfy an evidence workflow. Use disjoint project groups and a fresh root. The helpers prepare output locations and validate evidence. They do not start servers, obtain credentials, authorize network access or launch tests.

```js
import { join } from 'node:path';
import { prepareAcceptanceRun, collectAcceptanceRun } from '@terra-symposium/testing';
import { writeSlideshow } from '@terra-symposium/reporting/slideshow';
import { VISUAL_VIEWPORTS } from '@terra-symposium/reporting/viewports';

const plan = prepareAcceptanceRun(outputParent, { public: ['screens'], local: ['members'] }, VISUAL_VIEWPORTS, revision);
// Run the repository's approved local profiles serially, each with its own plan.environments entry.
// Await both processes and retain their original exit statuses before collecting evidence.
const { results } = collectAcceptanceRun(plan.root);
await writeSlideshow(join(plan.root, 'combined.pptx'), results, {
	allAttempts: true,
});
```

The optional `htmlReport` setting defaults to `true`. Set it to `false` when disk space is constrained; native Playwright JSON, structured outcomes, screenshots, traces, and the combined slideshow remain required. The collector verifies the configured native reports, run identity, phase completion, named dimensions, screenshot provenance, project membership and native JSON attempt statuses. Missing matrix cells and duplicate attempts are errors. Coverage is measured against discovered scenarios. Check discovery against the intended source inventory independently. `revision` identifies the checkout revision; it does not fingerprint dirty or untracked files. A consumer that needs reproducible evidence from a dirty worktree should record a separate source fingerprint in its run metadata, computed before execution and checked again after execution. Exclude generated artifacts from that fingerprint or keep the output root outside the checkout. Use one Playwright process per phase and isolate mutable data for each viewport in the consuming application's fixtures.
