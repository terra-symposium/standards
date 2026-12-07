/**
 * apps/hygiene/netlify/functions/callback.mts
 * Completes GitHub OAuth sign-in and creates the authenticated session.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { createSession as defaultCreateSession, equalSecret as defaultEqualSecret, sessionCookie as defaultSessionCookie } from '../../src/lib/server/auth.js';

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

// @terra-test-source hygiene.oauth.callback.factory
/**
 * Completes GitHub OAuth after validating the one-time state cookie.
 *
 * @param req Callback request containing the OAuth code, state, and matching state cookie.
 *
 * @return A redirect with a session cookie, or an error response when OAuth validation or lookup fails.
 */
export default async function handler(req: Request): Promise<Response> {
	const url = new URL(req.url);
	const state = url.searchParams.get('state') ?? '';
	// hygiene-ignore single-use -- Read the cookie before the short-circuit check, even when the state parameter is absent.
	const saved =
		req.headers
			.get('cookie')
			?.split(';')
			.map(/* @terra-test-source hygiene.oauth.callback.cookie-trim */ p => p.trim())
			.find(/* @terra-test-source hygiene.oauth.callback.state-cookie */ p => p.startsWith('terra_hygiene_state='))
			?.split('=')[1] ?? '';
	if (!state || !compareSecret(state, saved)) return new Response('Invalid sign-in state', { status: 400 });
	const code = url.searchParams.get('code');
	if (!code) return new Response('Missing sign-in code', { status: 400 });
	const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
		method: 'POST',
		headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
		body: JSON.stringify({ client_id: process.env.GITHUB_CLIENT_ID, client_secret: process.env.GITHUB_CLIENT_SECRET, code }),
	});
	const tokenData = (await tokenRes.json().catch(() => null)) as { access_token?: string; refresh_token?: string; expires_in?: number; error?: string } | null;
	if (!tokenRes.ok || !tokenData?.access_token) {
		console.error('GitHub OAuth token exchange failed', { status: tokenRes.status, error: tokenData?.error ?? 'missing_access_token' });
		return new Response('GitHub sign-in failed', { status: 502 });
	}
	const userRes = await fetch('https://api.github.com/user', { headers: { Authorization: `Bearer ${tokenData.access_token}`, Accept: 'application/vnd.github+json' } });
	if (!userRes.ok) {
		console.error('GitHub OAuth user lookup failed', { status: userRes.status });
		return new Response('GitHub user lookup failed', { status: 502 });
	}
	const user = (await userRes.json()) as { id: number; login: string };
	return new Response(null, {
		status: 302,
		headers: { Location: '/', 'Set-Cookie': makeCookie(await makeSession(user.id, user.login, tokenData.access_token, tokenData.refresh_token, tokenData.expires_in)) },
	});
	};
	return handler;
}

export default createHandler();
