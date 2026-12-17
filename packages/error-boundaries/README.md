# Boundaries

## Overview

`@terra-symposium/boundaries` provides a React render boundary, Astro hydration recovery, framework error-page helpers, and optional client-side report delivery. Applications own recovery copy, route behavior, consent, receivers, persistence, and retention.

- **React:** Catch supported descendant render failures and display a fallback.
- **Astro:** Replace a failed island with an accessible fallback.
- **Route helpers:** Reuse status copy and read a Next.js error digest.
- **Reporting:** Send bounded message and stack fields when an endpoint and site are configured.

A failed or unavailable collector does not block the fallback UI. Configured delivery sends the message up to 500 characters and optional stack up to 4,000 characters. The receiving host must validate and filter those client values before storage.

## Installation

React and React DOM `>=18` are peer dependencies when using the React entry point.

```sh
pnpm add @terra-symposium/boundaries
```

## Usage

Choose an entry point for the framework feature:

```tsx
import { ErrBoundary } from "@terra-symposium/boundaries/react";
```

```astro
---
import AstroErrorBoundary from '@terra-symposium/boundaries/astro-boundary';
---

<AstroErrorBoundary title='Workspace unavailable' description='Reload to try again.'>
	<Workspace client:load />
</AstroErrorBoundary>
```

The package root exports `ErrBoundary`, its React types and wrapper, Astro status copy (`ErrStatus`, `ErrStatusCopy`, `ERR_STATUS_COPY`, `errStatusCopy`), and Next.js helpers (`NextRouteErr`, `NextRouteErrProps`, `errDigest`). The `/astro-integration`, `/astro-boundary`, and `/report` features are subpath-only. The report subpath exports `BoundaryReport`, `BoundaryReportingCfg`, and `reportBoundaryErr`.

Configure reporting with `window.__terraBoundaryReporting = { endpoint, site, delivery? }` before sending, or pass endpoint and site to `terraErrBoundaryIntegration`. Do not include raw message or stack in visible fallback UI. The Website collector filters those fields before persistence; another host must choose its own policy.

## Development

### Structure

- `src/components/`: React and Astro boundaries.
- `src/lib/`: status and digest helpers, integration, and report sender.
- `config/`: TypeScript build configuration.

See the [Package API guide](../../docs/2-boundaries/4-packages/package-api.mdx) for public exports and the [Package source map](../../docs/2-boundaries/4-packages/package-source-map.mdx) for the complete tracked source inventory.

### Build and contribution

| Command                | Purpose                           |
| ---------------------- | --------------------------------- |
| `pnpm run build`       | Compile package output.           |
| `pnpm run hygiene:all` | Run the configured Hygiene scope. |

Hygiene can apply safe fixes; review the diff before committing. From the Standards repository root, install workspace dependencies before changing the package. Keep public guidance aligned with exports and runtime behavior, and add a Changeset for a published behavior change. Open changes through the repository pull-request workflow; see the [root README](../../README.md).

## License

Maintained by Terra Symposium. See the repository [LICENSE](../../LICENSE).
