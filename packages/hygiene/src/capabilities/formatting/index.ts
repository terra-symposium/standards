/**
 * packages/hygiene/src/capabilities/formatting/index.ts
 * Exports the source formatting capability API.
 */

export * from './lib/collapse.js';
export * from './lib/inline-if.js';
export { maintainSrcFile, protectLongImports, removeNonCodeComments } from '@terra-symposium/hygiene/documentation';
export * from './lib/run-formatting.js';
