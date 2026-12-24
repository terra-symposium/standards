/**
 * apps/hygiene/src/lib/server/auth.ts
 * Lazily configures the shared Terra Auth package for the Hygiene dashboard.
 */

import { readFileSync } from 'node:fs';
import { Pool } from '@neondatabase/serverless';
import { createDocsAuth, resolveDocsAuthConfig } from '@terra-symposium/auth/docs';
import { getGitHubSession, signOutTerraAuth, type TerraGitHubSession } from '@terra-symposium/auth/github';

const manifest = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')) as { terra?: { auth?: Record<string, unknown> } };
const settings = manifest.terra?.auth ?? {};
const config = resolveDocsAuthConfig(settings);
let authInstance: ReturnType<typeof createDocsAuth>['auth'] | undefined;
let database: Pool | undefined;

/** Creates the configured Better Auth instance on the first request that needs it. */
export function getAuth(): ReturnType<typeof createDocsAuth>['auth'] {
	if (authInstance) return authInstance;
	const urlEnv = typeof config.database.urlEnv === 'string' ? config.database.urlEnv : 'DATABASE_URL';
	const databaseUrl = process.env[urlEnv] ?? process.env.NETLIFY_DATABASE_URL;
	if (!databaseUrl) throw new Error(`Set ${urlEnv} or NETLIFY_DATABASE_URL for dashboard authentication.`);
	const baseURL = process.env.APP_ORIGIN;
	const secret = process.env.BETTER_AUTH_SECRET ?? process.env.SESSION_SECRET;
	if (!baseURL || !secret) throw new Error('APP_ORIGIN and BETTER_AUTH_SECRET are required for dashboard authentication.');
	database = new Pool({ connectionString: databaseUrl });
	authInstance = createDocsAuth({ settings, database, baseURL, trustedOrigins: [baseURL], secret }).auth;
	return authInstance;
}

/** GitHub identity and access token supplied by the shared Terra Auth package. */
export type Session = TerraGitHubSession;

/** Reads the signed-in GitHub identity and refreshed API token from Terra Auth. */
export async function session(req: Request): Promise<Session | null> {
	return getGitHubSession(getAuth(), req);
}

/** Signs out the request's Better Auth session and returns its clearing cookie response. */
export async function removeSession(req: Request): Promise<Response> {
	return signOutTerraAuth(getAuth(), req);
}

/** Closes the lazily opened project database pool when a host shutdown hook is available. */
export async function closeAuthDatabase(): Promise<void> {
	if (database) await database.end();
	database = undefined;
	authInstance = undefined;
}
