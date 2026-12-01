#!/usr/bin/env node

/**
 * packages/hygiene/src/capabilities/formatting/cli.ts
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { capabilityAutofixEnabled, capabilityCheckEnabled, runCapabilityCli } from '@terra-symposium/hygiene/core';
import { runFmt } from './index.js';
runCapabilityCli('formatting', (c, o) => {
	if (!capabilityCheckEnabled(c, 'format')) return;
	const status = runFmt(c, { fix: capabilityAutofixEnabled(c, 'format', o.fix) });
	if (status) process.exitCode = status;
});
