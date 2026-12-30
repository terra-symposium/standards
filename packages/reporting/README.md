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
