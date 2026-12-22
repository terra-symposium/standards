/**
 * apps/hygiene/postcss.config.cjs
 * Loads the Tailwind plugin for dashboard utility generation.
 */

module.exports = {
	plugins: [require('@tailwindcss/postcss')({ config: './tailwind.config.mjs' })],
};
