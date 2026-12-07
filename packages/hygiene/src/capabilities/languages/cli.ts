#!/usr/bin/env node

/**
 * packages/hygiene/src/capabilities/languages/cli.ts
 * Runs configured language profile checks from the command line.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { runCapabilityCli } from '@terra-symposium/hygiene/core';
import { runLangChecks } from './index.js';

/*//////////////////////////////////////////////////
CLI
//////////////////////////////////////////////////*/

runCapabilityCli('language-checks', (c, o) => runLangChecks(c, o));
