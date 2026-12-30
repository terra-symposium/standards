/**
 * apps/hygiene/netlify/functions/auth.mts
 * Routes all Better Auth endpoints through the shared Terra Auth package.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { getAuth } from '../../src/lib/server/auth.js';

/**
 * Routes Netlify function URLs to the shared Better Auth endpoint.
 *
 * @param req Incoming Netlify HTTP request.
 *
 * @returns The package-owned authentication response.
 */
export default async function handler(req: Request): Promise<Response> {
	const url = new URL(req.url);
	const fnPrefix = '/.netlify/functions/auth';
	if (url.pathname.startsWith(fnPrefix)) url.pathname = `/api/auth${url.pathname.slice(fnPrefix.length)}`;
	return getAuth().handler(new Request(url, req));
}
