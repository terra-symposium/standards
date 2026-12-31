# Reporting

## Overview

Reporting helps teams collect useful evidence from browser tests.

Reporting normalizes Playwright results and writes review artifacts. The consuming repository owns its scenarios, authentication, browser setup, uploads, and retention policy.

- **Features:**
  - Normalize Playwright results into reviewable reports.
  - Capture responsive screenshots and browser evidence.
  - Generate spreadsheet and slideshow artifacts from test results.
- **Limitations:** Consumers provide scenarios, authentication, and retention.

## Configuration

### Installation

Node.js `>=18.18` and `@playwright/test >=1.52.0 <2` for Playwright integration.

```sh
pnpm add -D @terra-symposium/reporting @playwright/test
```

### Usage

Add the responsive project helper to an existing Playwright config:

```ts
import { defineConfig } from '@playwright/test';
import { withResponsivePlaywright } from '@terra-symposium/reporting/viewports';

export default withResponsivePlaywright(defineConfig({ projects: [{ name: 'chromium' }] }));
```

Automatic screenshots are full-page by default. Pass `{ fullPageScreenshots: false }` as the second argument to capture the actual viewport in all six responsive projects instead; explicit screenshot attachments are unaffected.

The package exports `/playwright`, `/load-testing`, `/spreadsheet`, `/slideshow`, and `/core`. See the [reporting guide](../../docs/4-reporting/0-test-evidence/overview.mdx) for options and examples.

`loadTest` reads `loadTesting` from `hygiene.json` by default. Configure Playwright authentication and storage in the consuming repository. Review screenshots and diagnostics before sharing them because they may contain application data.

## Development

### Structure

- `src/`: public reporting, viewport, load-test, and artifact helpers.
- `tests/`: unit and integration coverage for exported helpers.
- `docs/`: project documentation.

### Checks

| Command                | Checks                        |
| ---------------------- | ----------------------------- |
| `pnpm run hygiene:all` | Full configured Hygiene scope |
| `pnpm run test`        | Unit or project tests         |
| `pnpm run build`       | Build output                  |

Hygiene can apply safe fixes; review the diff before committing. No separate browser or Playwright test command is defined here.

### Contributing

`src/` owns the public helpers; `tests/` covers their behavior. Visual artifacts are written under `tests/results/visual`; Playwright output defaults to `tests/results/playwright-output`.

Update the relevant guide and focused tests with changes to artifact formats or public helpers. Add a Changeset for a published behavior change.

Open changes through the repository pull-request workflow; see the [root README](../../README.md).

### Documentation

Keep public package guidance aligned with current exports and behavior. Record consequential architectural decisions as concise, source-controlled shared project memory with context, rationale, trade-offs, and consequences. Publish package changes through the Standards Changesets workflow.

## License

Maintained by Terra Symposium. See the repository [LICENSE](../../LICENSE).

### Named viewport acceptance

See [Responsive acceptance runs](../../docs/4-reporting/0-test-evidence/playwright-evidence.mdx) for the complete discovery, execution and PowerPoint review workflow.

Use the testing package's `prepareAcceptanceRun` to reserve a fresh root. A dirty worktree is valid input: preserve its edits and record a source fingerprint in the consumer's run metadata when reproducibility matters. Exclude generated artifacts from that fingerprint or keep the output root outside the checkout, then compare the fingerprint after execution. Pass only the corresponding phase's environment overrides into each pre-authorized local Playwright process. The consumer remains responsible for the target, account state, request restrictions and fixture isolation. Do not reuse phase folders, override reporters from the CLI or run multiple processes in one phase.

A prepared phase expands each responsive project across exactly the six standard viewports, preserving project filters other than the generated viewport tag filter. Setup and single-run projects remain outside the responsive matrix and should run separately. Ordinary runs retain their declared viewport policy. A phase writes its own `playwright.json`, HTML report, native output, captures, timestamped reports and redacted outcome inventory. The reporter records collection completion after writing artifacts. A completed collection may contain failed, skipped or interrupted tests.

After every phase finishes, use `collectAcceptanceRun(root)` from the testing package and pass its `results` to `writeSlideshow(file, results, { allAttempts: true })` from `@terra-symposium/reporting/slideshow`. This mode shows up to six attempts per slide, including retries, outcome labels and reasons when no screenshot can be displayed. Keep process exit codes and native reports alongside the deck. Compare a fresh discovery inventory against the intended test files and projects before accepting completeness. A scenario excluded from discovery everywhere cannot be inferred from results.

A standard acceptance phase uses exactly `xs` (390×844), `sm` (640×800), `md` (768×900), `lg` (1024×768), `xl` (1280×720), and `2xl` (1536×864). Ordinary runs retain their configurable viewport catalog and selection; standard acceptance rejects a custom matrix. An explicit supplemental acceptance plan (`matrix: 'supplement'` in Testing's prepare options) uses its exact separately named and validated catalog. Supply that same catalog as Reporting's `viewportCatalog`; mismatch is rejected before launch. Supplemental cells remain separately labelled and are paginated at six per slide, never counted as standard viewport coverage. The separate `incrementalWorkspace: true` reporter option updates an explicitly selected workbook and deck with retained cases marked historical. It cannot be combined with acceptance. Do not use historical workspaces as evidence for a new run.
