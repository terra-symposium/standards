/**
 * apps/hygiene/netlify/functions/repos.mts
 * Lists the repositories available to the signed-in account.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { session } from '../../src/lib/server/auth.js';
import { canReadRepo } from '../../src/lib/server/github.js';
import { db } from '../../src/lib/server/db.js';

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

/**
 * Lists the active repositories the signed-in GitHub user can read.
 *
 * @param deps Optional server dependencies for controlled fixtures; production defaults remain unchanged.
 *
 * @returns A request handler enforcing the documented access and response contract.
 */
export function createHandler(deps: { session?: typeof session; db?: typeof db; canReadRepo?: typeof canReadRepo } = {}): (req: Request) => Promise<Response> {
	return async function handler(req: Request): Promise<Response> {
		const user = await (deps.session ?? session)(req);
		if (!user) return Response.json({ error: 'Sign in required' }, { status: 401 });
		// hygiene-ignore single-use -- Finish the repository query before starting per-repository permission checks.
		const rows = await (deps.db ?? db)()`SELECT id, owner, name, private, installation_id FROM repositories WHERE active ORDER BY owner, name`;
		// hygiene-ignore single-use -- Complete every permission check before constructing the JSON response.
		const allowed = await Promise.all(rows.map(async r => ((await (deps.canReadRepo ?? canReadRepo)(user, r as { owner: string; name: string; installation_id: number })) ? r : null)));
		return Response.json(
			{ user: user.github_login, repositories: allowed.filter(Boolean).map(r => ({ id: r?.id, owner: r?.owner, name: r?.name, private: r?.private })) },
			{ headers: { 'Cache-Control': 'private, no-store' } },
		);
	};
}

export default createHandler();
