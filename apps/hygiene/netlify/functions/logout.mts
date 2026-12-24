/**
 * apps/hygiene/netlify/functions/logout.mts
 * Ends the package-owned Better Auth session.
 */

import { removeSession } from '../../src/lib/server/auth.js';

export default async function handler(request: Request): Promise<Response> {
	if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
	return removeSession(request);
}
