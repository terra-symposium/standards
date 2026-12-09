#!/usr/bin/env node

/**
 * packages/hygiene/src/capabilities/formatting/cli.ts
 * Runs source formatting checks and safe formatting fixes.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { capabilityAutofixEnabled, capabilityCheckEnabled, runCapabilityCli } from '@terra-symposium/hygiene/core';
import { runFmt } from './index.js';

/*//////////////////////////////////////////////////
CLI
//////////////////////////////////////////////////*/

runCapabilityCli('formatting', (c, o) => {
	if (!capabilityCheckEnabled(c, 'format')) return;
	const status = runFmt(c, { fix: capabilityAutofixEnabled(c, 'format', o.fix) });
	if (status) process.exitCode = status;
});
