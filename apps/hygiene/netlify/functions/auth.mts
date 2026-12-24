/**
 * apps/hygiene/netlify/functions/auth.mts
 * Routes all Better Auth endpoints through the shared Terra Auth package.
 */

import { getAuth } from '../../src/lib/server/auth.js';

export default async function handler(request: Request): Promise<Response> {
	const url = new URL(request.url);
	const functionPrefix = '/.netlify/functions/auth';
	if (url.pathname.startsWith(functionPrefix)) url.pathname = `/api/auth${url.pathname.slice(functionPrefix.length)}`;
	return getAuth().handler(new Request(url, request));
}
