/**
 * apps/hygiene/netlify/functions/login.mts
 * Starts the package-owned GitHub OAuth sign-in flow.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { startGitHubSignIn } from '@terra-symposium/auth/github';
import { getAuth } from '../../src/lib/server/auth.js';
import { resDashboardBase } from '../../src/lib/server/mount.js';

/**
 * Starts GitHub OAuth for eligible GET requests.
 *
 * @param req Incoming Netlify HTTP request.
 *
 * @returns The OAuth redirect, method rejection, or sanitized unavailable response.
 */
export default async function handler(req: Request): Promise<Response> {
	if (req.method !== 'GET') return new Response('Method not allowed', { status: 405 });
	try {
		return await startGitHubSignIn(getAuth(), req, resDashboardBase());
	} catch (err) {
		console.error('GitHub sign-in could not start', err instanceof Error ? err.message : 'unknown error');
		return new Response('GitHub sign-in is unavailable.', { status: 503 });
	}
}
