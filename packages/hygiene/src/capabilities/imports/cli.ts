#!/usr/bin/env node

/**
 * packages/hygiene/src/capabilities/imports/cli.ts
 * Runs import validation and optional safe import-group fixes from the command line.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { capabilityCheckEnabled, runCapabilityCli, srcFiles } from '@terra-symposium/hygiene/core';
import { checkImports, duplicateImportFindings, fixImportGroups, importGroupFindings } from './index.js';

/*//////////////////////////////////////////////////
CLI
//////////////////////////////////////////////////*/

runCapabilityCli('imports', (c, opts) => {
	if (!capabilityCheckEnabled(c, 'import')) return [];
	if (opts.fix) fixImportGroups(c);
	return [...checkImports(c), ...duplicateImportFindings(srcFiles(c)), ...importGroupFindings(c)];
});
