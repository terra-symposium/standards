#!/usr/bin/env node

/**
 * packages/hygiene/src/capabilities/refactoring/cli.ts
 * Runs conservative source refactoring checks and autofixes.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { capabilityAutofixEnabled, capabilityCheckEnabled, runCapabilityCli } from '@terra-symposium/hygiene/core';
import { fixObjectForwarding, fixSingleUseDecs, objectForwardingFindings, singleUseFindings } from './index.js';

/*//////////////////////////////////////////////////
CLI
//////////////////////////////////////////////////*/

runCapabilityCli('refactoring', (c, o) => {
	if (capabilityCheckEnabled(c, 'forward') && capabilityAutofixEnabled(c, 'forward', o.fix)) fixObjectForwarding(c);
	if (capabilityCheckEnabled(c, 'dead-code') && capabilityAutofixEnabled(c, 'dead-code', o.fix)) fixSingleUseDecs(c);
	return [...(capabilityCheckEnabled(c, 'forward') ? objectForwardingFindings(c) : []), ...(capabilityCheckEnabled(c, 'dead-code') ? singleUseFindings(c) : [])];
});
