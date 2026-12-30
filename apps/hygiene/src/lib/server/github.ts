/**
 * apps/hygiene/src/lib/server/github.ts
 * Checks GitHub access and administrator permissions for repositories.
 */

/*//////////////////////////////////////////////////
TYPES
//////////////////////////////////////////////////*/

/**
 * GitHub repository fields used by the dashboard's installation and repository sync.
 */
export type GithubRepo = { id: number; name: string; private: boolean; owner?: { login: string }; full_name?: string };

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

// @terra-test-source hygiene.github.repo-admin
/**
 * Checks whether a GitHub account has administrator permission on a repository.
 *
 * @param owner Repository owner login.
 * @param name Repository name.
 * @param login GitHub login whose collaborator permission should be checked.
 * @param token Access token used for the GitHub API request.
 *
 * @return Whether GitHub reports administrator permission; a 404 is treated as `false`.
 *
 * @throws {Error} If the permission request fails for a reason other than a missing resource.
 */
export async function repoAdmin(owner: string, name: string, login: string, token: string): Promise<boolean> {
	try {
		return (
			(
				await (async function github<T>(path: string, token: string): Promise<T> {
					const res = await fetch(`${'https://api.github.com'}${path}`, {
						headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28' },
					});
					if (!res.ok) throw new Error(`GitHub ${res.status}: ${path}`);
					return (await res.json()) as T;
				})<{ permission: string }>(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/collaborators/${encodeURIComponent(login)}/permission`, token)
			).permission === 'admin'
		);
	} catch (err) {
		if (String(err).includes('GitHub 404:')) return false;
		throw err;
	}
}

/**
 * Checks that a shared Terra Auth session's GitHub identity administers the selected repository.
 *
 * @param user Authenticated GitHub login and access token.
 * @param repo Repository owner and name.
 *
 * @return Whether the user has administrator permission on the repository.
 */
export async function canReadRepo(user: { github_login: string; access_token: string }, repo: { owner: string; name: string }): Promise<boolean> {
	return repoAdmin(repo.owner, repo.name, user.github_login, user.access_token);
}
