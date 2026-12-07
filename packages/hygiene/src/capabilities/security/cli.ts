#!/usr/bin/env node

/**
 * packages/hygiene/src/capabilities/security/cli.ts
 * Runs configured security checks from the command line.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { capabilityCheckEnabled, runCapabilityCli } from '@terra-symposium/hygiene/core';
import { securityFindings } from './index.js';

/*//////////////////////////////////////////////////
CLI
//////////////////////////////////////////////////*/

runCapabilityCli('security', c => (capabilityCheckEnabled(c, 'security') ? securityFindings(c) : []));
