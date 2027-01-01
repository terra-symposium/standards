/**
 * apps/hygiene/config/astro.config.mjs
 * Configures the Hygiene dashboard site and its shared React error boundary.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { terraErrBoundaryIntegration as __terraErrBoundaryIntegration } from '@terra-symposium/boundaries/astro-integration';
import react from '@astrojs/react';
import { defineConfig } from 'astro/config';
import { fileURLToPath } from 'node:url';
import { resDashboardBase } from '../src/lib/server/mount.ts';

/*//////////////////////////////////////////////////
CONFIG
//////////////////////////////////////////////////*/

export default defineConfig({
	base: resDashboardBase(),
	outDir: fileURLToPath(new URL('../../../dist/apps/hygiene/', import.meta.url)),
	integrations: [__terraErrBoundaryIntegration(), react()],
});
