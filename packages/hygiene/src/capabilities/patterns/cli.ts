#!/usr/bin/env node

/**
 * packages/hygiene/src/capabilities/patterns/cli.ts
 * Runs configured source-pattern checks and their supported fixes.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { capabilityAutofixEnabled, capabilityCheckEnabled, loadHygieneCfg, runCapabilityCli } from '@terra-symposium/hygiene/core';
import {
	cssArchitectureFindings,
	fixRegexDedup,
	fixRepeatedClasses,
	nonNativeArchitectureFindings,
	performancePatternFindings,
	regexFindings,
	repeatedClassFindings,
	runTailwindCanonical,
	uiPatternFindings,
} from './index.js';

/*//////////////////////////////////////////////////
CLI
//////////////////////////////////////////////////*/

runCapabilityCli('patterns', async (c, o) => {
	if (capabilityCheckEnabled(c, 'repeated-classes') && capabilityAutofixEnabled(c, 'repeatedClasses', o.fix)) fixRepeatedClasses(c);
	if (capabilityCheckEnabled(c, 'regex-dedup') && capabilityAutofixEnabled(c, 'regexDedup', o.fix)) fixRegexDedup(c);
	let tailwindFindings: { message: string }[] = [];
	if (c.tailwindCanonical && capabilityCheckEnabled(c, 'tailwind-canonical')) {
		try {
			await runTailwindCanonical(c, capabilityAutofixEnabled(c, 'tailwindCanonical', o.fix), { quiet: true });
		} catch (err) {
			tailwindFindings = [{ message: err instanceof Error ? err.message : String(err) }];
		}
	}
	const architectureCfg = o.files && (c.cssArchitecture || c.nonNativeArchitecture) ? loadHygieneCfg(o.configPath) : c;
	const uiWarnings = capabilityCheckEnabled(c, 'ui-patterns') ? uiPatternFindings(c) : [];
	for (const finding of uiWarnings) console.warn(`[warning] ${finding.file}: ${finding.pattern} — ${finding.recommendation}`);
	return [
		...(c.cssArchitecture && capabilityCheckEnabled(c, 'css-architecture') ? cssArchitectureFindings(architectureCfg) : []),
		...(c.nonNativeArchitecture && capabilityCheckEnabled(c, 'non-native-architecture')
			? nonNativeArchitectureFindings(architectureCfg, Boolean(c.cssArchitecture && capabilityCheckEnabled(c, 'css-architecture')))
			: []),
		...tailwindFindings,
		...(capabilityCheckEnabled(c, 'performance-patterns') ? performancePatternFindings(c) : []),
		...(capabilityCheckEnabled(c, 'repeated-classes') ? repeatedClassFindings(c) : []),
		...(capabilityCheckEnabled(c, 'regex-dedup') ? regexFindings(c) : []),
	];
});
