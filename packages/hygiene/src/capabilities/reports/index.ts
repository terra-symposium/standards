/**
 * packages/hygiene/src/capabilities/reports/index.ts
 * Exports report generation APIs for local and CI use.
 */

export * from './lib/github-report.js';
export * from './lib/history-report.js';
export * from './lib/node-reporter.js';
export * from './lib/playwright-reporter.js';
export { default as HygienePlaywrightReporter } from './lib/playwright-reporter.js';
export { default as defaultHygieneNodeReporter } from './lib/node-reporter.js';
