# Hygiene

## Overview

Hygiene helps maintainers review test and Hygiene reports in one dashboard.

- **Features:**
  - Review repository checks, test reports, and local analysis together.
  - Track `main` and `development` repository health.
  - Import reports from local repository checkouts.
- **Limitations:** Requires configured GitHub, Neon, and Netlify services.

## Configuration

### Installation

Use the Netlify CLI to run the dashboard and Functions together. Connect a dedicated Neon database and configure the GitHub App and server variables before opening the local site. See [operations](OPERATIONS.md) for callback URLs, permissions, and the local emulator setup.

### Usage

The dashboard tracks `main` and `development` by default. GitHub Actions reports are distinct from **Local analysis** imported from a checkout. The score combines test and Hygiene rates only when both reports exist; unavailable data stays unavailable.

For a local checkout, the importers are `history:import` and `reports:import`. The [operations guide](OPERATIONS.md) gives copyable commands and describes branch and remote checks.

The standalone dashboard uses `/`. Portfolio hosting can set `HYGIENE_DASHBOARD_BASE_PATH=/standards-hygiene/` for both the Astro build and the Functions runtime, so generated assets and the post-login destination use the same mount. Authentication and repository API routes remain at `/api/`; the host must route `/api/auth/*` to the shared auth function before its general API mapping. This setting does not configure credentials or enable the provider.

Keep database, GitHub App, OAuth, webhook, and report credentials in the linked environment or a local ignored `.env` file. The [environment example](../../config/.env.example) lists required variables. Repository queries recheck the user's current GitHub admin permission; stored report and session tokens are hashed.

## Development

### Structure

- `src/`: dashboard routes, views, and server functions.
- `netlify/`: local and deployed function adapters.
- `tests/`: dashboard, API, and integration coverage.
- `OPERATIONS.md`: setup, provider configuration, and import procedures.

### Checks

| Command                | Checks                        |
| ---------------------- | ----------------------------- |
| `pnpm run hygiene:all` | Full configured Hygiene scope |
| `pnpm run test`        | Unit or project tests         |
| `pnpm run build`       | Build output                  |

Hygiene can apply safe fixes; review the diff before committing. No separate browser or Playwright test command is defined here.

Run the dashboard test and build scripts from this package or via the workspace filter.

From the Standards root, run:

```sh
pnpm --filter @terra-symposium/hygiene-dashboard test
pnpm --filter @terra-symposium/hygiene-dashboard build
```

From `apps/hygiene/`, use `pnpm run test` and `pnpm run build`.

### Contributing

The UI-only `dev` script starts Astro without Netlify Functions. Use the local emulator to check OAuth, report ingestion, and API routes. See [operations](OPERATIONS.md) for deployment and imports.

Open changes through the repository pull-request workflow; see the [root README](../../README.md).
