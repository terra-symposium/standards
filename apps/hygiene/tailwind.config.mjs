/**
 * apps/hygiene/tailwind.config.mjs
 * Scans Hygiene dashboard components for utility classes.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import stylingPreset from '@terra-symposium/styling/tailwind-preset';

/*//////////////////////////////////////////////////
CONFIG
//////////////////////////////////////////////////*/

export default {
	presets: [stylingPreset],
	content: ['./src/**/*.{astro,html,js,jsx,md,mdx,ts,tsx}'],
};
