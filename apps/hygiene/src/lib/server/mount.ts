/**
 * apps/hygiene/src/lib/server/mount.ts
 * Selects the explicit supported dashboard deployment mount.
 */

/**
 * Resolves the dashboard mount without accepting arbitrary redirect destinations.
 *
 * @param val Deployment mount from trusted server configuration.
 *
 * @returns Standalone root or the supported Portfolio dashboard mount.
 */
export function resDashboardBase(val = process.env.HYGIENE_DASHBOARD_BASE_PATH): '/' | '/standards-hygiene/' {
	if (val === undefined || val === '/') return '/';
	if (val === '/standards-hygiene/') return val;
	throw new Error('HYGIENE_DASHBOARD_BASE_PATH must be / or /standards-hygiene/.');
}
