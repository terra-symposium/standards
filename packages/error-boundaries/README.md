# Boundaries

## Overview

Boundaries helps applications recover gracefully when a screen fails to render.

The package exports a React render boundary, an Astro island hydration fallback, status-page copy, and a Next.js route-error digest helper. Applications own their fallback UI, telemetry, routing, and retry policy.

- **Features:**
  - Catch React render errors and show application-provided fallback UI.
  - Show a fallback when an Astro island fails during hydration.
  - Provide HTTP status copy and a Next.js route-error digest helper.
- **Limitations:** Applications own telemetry and server-side error handling.

## Configuration

### Installation

React and React DOM `>=18` are peer dependencies when using the React boundary.

```sh
pnpm add @terra-symposium/boundaries
```

### Usage

Import the entry point for your framework:

```tsx
import { ErrBoundary } from '@terra-symposium/boundaries/react';
```

```astro
---
import AstroErrorBoundary from '@terra-symposium/boundaries/astro-boundary';
---

<AstroErrorBoundary title='Workspace unavailable' description='Reload to try again.'>
	<Workspace client:load />
</AstroErrorBoundary>
```

`/astro` supplies status copy for 400, 401, 403, 404, 500, 502, and 503 responses. `/next` supplies `errorDigest(error)` and route-error types. `/astro-integration` supplies the Astro integration. The package root re-exports the public APIs.

Choose fallback text and telemetry in the consuming application. Keep private error details out of user-visible fallback content.

## Development

### Structure

- `src/components/`: React and Astro error boundaries.
- `src/lib/`: framework helpers and status-page copy.
- `tests/`: public API and framework behavior coverage.

### Checks

| Command                | Checks                        |
| ---------------------- | ----------------------------- |
| `pnpm run hygiene:all` | Full configured Hygiene scope |
| `pnpm run test`        | Unit or project tests         |
| `pnpm run build`       | Build output                  |

Hygiene can apply safe fixes; review the diff before committing. No separate browser or Playwright test command is defined here.

### Contributing

`src/components/` contains the React and Astro boundaries; `src/lib/` contains framework helpers. From the Standards repository root, install workspace dependencies before changing the package.

Update the public API guide and tests when changing a framework adapter. Add a Changeset for a published behavior change.

Open changes through the repository pull-request workflow; see the [root README](../../README.md).

### Documentation

Keep public package guidance aligned with current exports and behavior. Record consequential architectural decisions as concise, source-controlled shared project memory with context, rationale, trade-offs, and consequences. Publish package changes through the Standards Changesets workflow.

## License

Maintained by Terra Symposium. See the repository [LICENSE](../../LICENSE).
