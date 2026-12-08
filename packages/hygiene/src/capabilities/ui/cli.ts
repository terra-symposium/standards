#!/usr/bin/env node

/**
 * packages/hygiene/src/capabilities/ui/cli.ts
 * Runs UI hygiene checks and supported component recommendations.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import {
	accessibilityFindings,
	displayNameFindings,
	errBoundaryFindings,
	fixAccessibleNames,
	fixDisplayNames,
	fixErrBoundaries,
	mappedFormFieldsFindings,
	uiComponentRecommendations,
} from './index.js';
import { capabilityAutofixEnabled, capabilityCheckEnabled, runCapabilityCli } from '@terra-symposium/hygiene/core';

/*//////////////////////////////////////////////////
CLI
//////////////////////////////////////////////////*/

runCapabilityCli('ui-quality', (c, o) => {
	if (capabilityCheckEnabled(c, 'accessibility') && capabilityAutofixEnabled(c, 'accessibility', o.fix)) fixAccessibleNames(c);
	if (capabilityCheckEnabled(c, 'display-name') && capabilityAutofixEnabled(c, 'displayName', o.fix)) fixDisplayNames(c);
	if (capabilityCheckEnabled(c, 'error-boundaries') && capabilityAutofixEnabled(c, 'errorBoundaries', o.fix)) fixErrBoundaries(c);
	// prettier-ignore
	return [
    ...(capabilityCheckEnabled(c, "accessibility") ? accessibilityFindings(c) : []),
    ...(capabilityCheckEnabled(c, "display-name") ? displayNameFindings(c) : []),
    ...(capabilityCheckEnabled(c, "error-boundaries") ? errBoundaryFindings(c) : []),
    ...(capabilityCheckEnabled(c, "ui-recommendations") ? uiComponentRecommendations(c) : []),
    ...(capabilityCheckEnabled(c, "mapped-form-fields") ? mappedFormFieldsFindings(c) : []),
  ];
});
