/**
 * apps/hygiene/netlify/functions/repos.mts
 * Lists the repositories available to the signed-in account.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import {
  canReadRepo as defaultCanReadRepo,
  session as defaultSession,
} from "../../src/lib/server/auth.js";
import { db } from "../../src/lib/server/db.js";

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

/**
 * Lists the active repositories the signed-in GitHub user can read.
 *
 * @param req Repository-list request carrying the user's session cookie.
 *
 * @return A private no-store JSON response containing the user login and accessible repositories.
 */
export default async function handler(req: Request): Promise<Response> {
	const user = await session(req);
	if (!user) return Response.json({ error: 'Sign in required' }, { status: 401 });
	// hygiene-ignore single-use -- Finish the repository query before starting per-repository permission checks.
	const rows = await database()`SELECT id, owner, name, private, installation_id FROM repositories WHERE active ORDER BY owner, name`;
	// hygiene-ignore single-use -- Complete every permission check before constructing the JSON response.
	const allowed = await Promise.all(rows.map(/* @terra-test-source hygiene.repos.permission-filter */ async r => ((await canRead(user, r as { owner: string; name: string; installation_id: number })) ? r : null)));
	return Response.json(
		{ user: user.github_login, repositories: allowed.filter(Boolean).map(/* @terra-test-source hygiene.repos.response-projection */ r => ({ id: r?.id, owner: r?.owner, name: r?.name, private: r?.private })) },
		{ headers: { 'Cache-Control': 'private, no-store' } },
	);
	};
	return handler;
}

export default createHandler();
