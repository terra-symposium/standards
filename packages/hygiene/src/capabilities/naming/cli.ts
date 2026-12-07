#!/usr/bin/env node

/**
 * packages/hygiene/src/capabilities/naming/cli.ts
 * Runs configured identifier naming checks and safe renames.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { aliasFindings, fixNaming, namingFindings } from './index.js';
import { capabilityAutofixEnabled, capabilityCheckEnabled, runCapabilityCli } from '@terra-symposium/hygiene/core';

/*//////////////////////////////////////////////////
CLI
//////////////////////////////////////////////////*/

runCapabilityCli('naming', (c, o) => {
	if (capabilityCheckEnabled(c, 'name') && capabilityAutofixEnabled(c, 'name', o.fix)) fixNaming(c);
	if (capabilityCheckEnabled(c, 'alias') && capabilityAutofixEnabled(c, 'alias', o.fix)) aliasFindings(c, true);
	return [...(capabilityCheckEnabled(c, 'name') ? namingFindings(c) : []), ...(capabilityCheckEnabled(c, 'alias') ? aliasFindings(c) : [])];
});
