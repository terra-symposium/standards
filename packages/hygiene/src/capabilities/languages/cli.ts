#!/usr/bin/env node

/**
 * packages/hygiene/src/capabilities/languages/cli.ts
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { runCapabilityCli } from '@terra-symposium/hygiene/core';
import { runLangChecks } from './index.js';
runCapabilityCli('language-checks', (c, o) => runLangChecks(c, o));
