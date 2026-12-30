/**
 * apps/hygiene/netlify/functions/report-token.mts
 * Creates or rotates a repository report-ingestion token.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { session } from '../../src/lib/server/auth.js';
import { canReadRepo } from '../../src/lib/server/github.js';
import { db } from '../../src/lib/server/db.js';
import { hashReportToken } from '../../src/lib/server/report-auth.js';
import { randomBytes } from 'node:crypto';

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

/**
 * Issues a new report-upload token to a signed-in user who can access the repository.
 *
 * @param deps Optional server dependencies for controlled fixtures; production defaults remain unchanged.
 *
 * @returns A request handler enforcing the documented access and response contract.
 */
export function createHandler(deps: { session?: typeof session; db?: typeof db; canReadRepo?: typeof canReadRepo; issueToken?: () => string } = {}): (req: Request) => Promise<Response> {
	return async function handler(req: Request): Promise<Response> {
		if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
		if (req.headers.get('origin') !== process.env.APP_ORIGIN || !req.headers.get('content-type')?.startsWith('application/json'))
			return Response.json({ error: 'Invalid request origin' }, { status: 403 });
		const user = await (deps.session ?? session)(req);
		if (!user) return Response.json({ error: 'Sign in required' }, { status: 401 });
		const id = Number(((await req.json()) as { id?: number }).id);
		if (!Number.isSafeInteger(id) || id <= 0) return Response.json({ error: 'Invalid repository' }, { status: 400 });
		const sql = (deps.db ?? db)();
		const repo = (await sql`SELECT id, owner, name, installation_id FROM repositories WHERE id = ${id} AND active`)[0] as
			{ id: number; owner: string; name: string; installation_id: number } | undefined;
		if (!repo || !(await (deps.canReadRepo ?? canReadRepo)(user, repo))) return new Response('Repository not found', { status: 404 });
		const token = (deps.issueToken ?? (() => randomBytes(32).toString('base64url')))();
		await sql`UPDATE repositories SET report_token_hash = ${hashReportToken(token)}, updated_at = now() WHERE id = ${id}`;
		return Response.json({ token }, { headers: { 'Cache-Control': 'no-store' } });
	};
}

export default createHandler();
