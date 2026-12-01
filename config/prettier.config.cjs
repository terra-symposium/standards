/**
 * config/prettier.config.cjs
 * Shared formatting style for this repository.
 */
const cfg = { arrowParens: 'avoid', jsxSingleQuote: true, printWidth: 200, proseWrap: 'never', singleQuote: true, useTabs: true };
cfg.plugins = [require.resolve('prettier-plugin-astro')];
cfg.overrides = [
	{ files: ['README.md', '**/README.md'], options: { printWidth: 100, proseWrap: 'always' } },
	{ files: ['**/*.md', '**/*.mdx'], options: { parser: 'mdx', objectWrap: 'collapse' } },
];
cfg.cfg = cfg;
