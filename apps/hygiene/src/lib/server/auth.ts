/**
 * apps/hygiene/src/lib/server/auth.ts
 * Lazily configures the shared Terra Auth package for the Hygiene dashboard.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { readFileSync } from 'node:fs';
import { createDocsAuth, resolveDocsAuthConfig } from '@terra-symposium/auth/docs';
import { getGitHubSession } from '@terra-symposium/auth/github';

// COMPONENTS
import { Pool } from '@neondatabase/serverless';

// TYPES
import type { TerraGitHubSession } from '@terra-symposium/auth/github';

/*//////////////////////////////////////////////////
TYPES
//////////////////////////////////////////////////*/

const settings = (JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')) as { terra?: { auth?: Record<string, unknown> } }).terra?.auth ?? {};
let authInstance: ReturnType<typeof createDocsAuth>['auth'] | undefined;

/**
 * Creates the configured Better Auth instance on the first request that needs it.
 *
 * @returns The cached or newly configured authentication instance.
 */
export function getAuth(): ReturnType<typeof createDocsAuth>['auth'] {
	if (authInstance) return authInstance;
	const cfg = resolveDocsAuthConfig(settings);
	const urlEnv = typeof cfg.database.urlEnv === 'string' ? cfg.database.urlEnv : 'DATABASE_URL';
	const databaseUrl = process.env[urlEnv] ?? process.env.NETLIFY_DATABASE_URL;
	if (!databaseUrl) throw new Error(`Set ${urlEnv} or NETLIFY_DATABASE_URL for dashboard authentication.`);
	const baseURL = process.env.APP_ORIGIN;
	const secret = process.env.BETTER_AUTH_SECRET ?? process.env.SESSION_SECRET;
	if (!baseURL || !secret) throw new Error('APP_ORIGIN and BETTER_AUTH_SECRET are required for dashboard authentication.');
	authInstance = createDocsAuth({ settings, database: new Pool({ connectionString: databaseUrl }), baseURL, trustedOrigins: [baseURL], secret }).auth;
	return authInstance;
}

/**
 * Reads the signed-in GitHub identity and refreshed API token from Terra Auth.
 *
 * @param req Request carrying the Better Auth session cookie.
 *
 * @returns The verified GitHub session or null when unauthenticated.
 */
export async function session(req: Request): Promise<TerraGitHubSession | null> {
	return getGitHubSession(getAuth(), req);
}
