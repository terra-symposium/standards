#!/usr/bin/env node

/**
 * packages/hygiene/src/capabilities/documentation/cli.ts
 * Runs source documentation checks and supported documentation fixes.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { capabilityAutofixEnabled, capabilityCheckEnabled, runCapabilityCli } from '@terra-symposium/hygiene/core';
import { docFindings, docCmdFindings, fixDocCmds } from './index.js';

/*//////////////////////////////////////////////////
CLI
//////////////////////////////////////////////////*/

runCapabilityCli('documentation', (c, o) => {
	const cmdsEnabled = capabilityCheckEnabled(c, 'documented-cmds');
	if (cmdsEnabled && capabilityAutofixEnabled(c, 'documentedCmds', o.fix) && c.documentation?.cmdRoots?.length) fixDocCmds(c);
	return [...(capabilityCheckEnabled(c, 'document') ? docFindings(c) : []), ...(cmdsEnabled && c.documentation?.cmdRoots?.length ? docCmdFindings(c) : [])];
});
