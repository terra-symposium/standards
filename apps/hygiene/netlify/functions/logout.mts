/**
 * apps/hygiene/netlify/functions/logout.mts
 * Ends the package-owned Better Auth session.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { signOutTerraAuth } from '@terra-symposium/auth/github';
import { getAuth } from '../../src/lib/server/auth.js';

/**
 * Ends the current session for eligible POST requests.
 *
 * @param req Incoming Netlify HTTP request.
 *
 * @returns The shared sign-out response or method rejection.
 */
export default async function handler(req: Request): Promise<Response> {
	if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
	return signOutTerraAuth(getAuth(), req);
}
