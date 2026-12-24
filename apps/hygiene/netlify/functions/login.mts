/**
 * apps/hygiene/netlify/functions/login.mts
 * Starts the package-owned GitHub OAuth sign-in flow.
 */

import { startGitHubSignIn } from '@terra-symposium/auth/github';
import { getAuth } from '../../src/lib/server/auth.js';

export default async function handler(request: Request): Promise<Response> {
	if (request.method !== 'GET') return new Response('Method not allowed', { status: 405 });
	try {
		return await startGitHubSignIn(getAuth(), request, '/');
	} catch (error) {
		console.error('GitHub sign-in could not start', error instanceof Error ? error.message : 'unknown error');
		return new Response('GitHub sign-in is unavailable.', { status: 503 });
	}
}
