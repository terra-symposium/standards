/**
 * apps/hygiene/config/astro.config.mjs
 * Configures the Hygiene dashboard site and its shared React error boundary.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { terraErrBoundaryIntegration as __terraErrorBoundaryIntegration } from '@terra-symposium/boundaries/astro-integration';
import react from '@astrojs/react';
import { defineConfig } from 'astro/config';
import { fileURLToPath } from 'node:url';

/*//////////////////////////////////////////////////
CONFIG
//////////////////////////////////////////////////*/

export default defineConfig({ outDir: fileURLToPath(new URL('../../../dist/apps/hygiene/', import.meta.url)), integrations: [__terraErrorBoundaryIntegration(), react()] });
