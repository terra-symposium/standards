/**
 * apps/hygiene/netlify/functions/webhook.mts
 * Validates and handles GitHub repository webhooks.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { createHmac, timingSafeEqual } from "node:crypto";
import { db } from "../../src/lib/server/db.js";

// TYPES
import type { GithubRepo } from "../../src/lib/server/github.js";

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

/**
 * Resolves the canonical owner name supplied by a GitHub repository webhook.
 *
 * @param repo Repository payload whose nested owner or full name may identify the owner.
 * @param installationOwner Installation account login used only when the repository payload omits its owner.
 *
 * @return The repository owner's login; throws when no owner can be resolved.
 */
// @terra-test-source hygiene.webhook.repo-owner
export function repoOwner(
  repo: GithubRepo,
  installationOwner?: string,
): string {
  const fullNameOwner = repo.full_name?.split("/");
  const owner =
    repo.owner?.login ??
    (fullNameOwner?.length === 2 ? fullNameOwner[0] : undefined) ??
    installationOwner;
  if (!owner) throw new Error(`Repository ${repo.id} is missing an owner`);
  return owner;
}

/**
 * Verifies GitHub's HMAC signature before a webhook payload is processed.
 *
 * @param body Exact request bytes decoded as text, before JSON parsing.
 * @param signature Value of the `x-hub-signature-256` header.
 * @param secret Configured GitHub webhook secret used to compute the expected digest.
 *
 * @return `true` only when the supplied signature matches the body digest.
 */
// @terra-test-source hygiene.webhook.signature
export function verifySignature(
  body: string,
  signature: string,
  secret: string,
): boolean {
  const expected = Buffer.from(
    `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`,
  );
  const actual = Buffer.from(signature);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/**
 * Claims a webhook delivery once and releases the claim if processing fails.
 *
 * @param delivery GitHub delivery identifier, or `null` when the request lacks one.
 * @param claim Operation that records the delivery and reports whether this request owns it.
 * @param process Work to perform for a newly claimed delivery.
 * @param release Operation that removes a failed delivery claim so GitHub can retry it.
 *
 * @return `true` when the delivery was processed, `false` when an existing claim suppresses it.
 */
// @terra-test-source hygiene.webhook.accept-delivery
export async function acceptDelivery(
  delivery: string | null,
  claim: () => Promise<boolean>,
  process: () => Promise<void>,
  release: () => Promise<void>,
): Promise<boolean> {
  if (delivery && !(await claim())) return false;
  try {
    await process();
    return true;
  } catch (err) {
    if (delivery) await release();
    throw err;
  }
}

/**
 * Processes signed GitHub installation webhooks and updates repository access state.
 *
 * @param req POST webhook request containing the signed event and delivery headers.
 *
 * @return A 202 response after handling the event, or an error response for invalid requests.
 */
export default async function handler(req: Request): Promise<Response> {
	if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
	const body = await req.text();
	if (!process.env.GITHUB_WEBHOOK_SECRET || !verifySignature(body, req.headers.get('x-hub-signature-256') ?? '', process.env.GITHUB_WEBHOOK_SECRET))
		return new Response('Invalid signature', { status: 401 });
	const event = JSON.parse(body) as {
		action?: string;
		installation?: { id: number; account?: { login?: string } };
		repositories?: GithubRepo[];
		repositories_added?: GithubRepo[];
		repositories_removed?: GithubRepo[];
	};
	const kind = req.headers.get('x-github-event');
	const installationId = event.installation?.id;
	if (!installationId) return new Response('Missing installation', { status: 400 });
	const sql = db();
	const delivery = req.headers.get('x-github-delivery');
	await acceptDelivery(
		delivery,
		// @terra-test-source hygiene.webhook.claim-callback
		async () =>
			(
				await sql`INSERT INTO deliveries (id) VALUES (${delivery}) ON CONFLICT (id) DO UPDATE SET received_at = now()
      WHERE deliveries.received_at < now() - INTERVAL '15 minutes' RETURNING id`
        ).length > 0,
      // @terra-test-source hygiene.webhook.process-callback
      async () => {
        if (kind === "installation" || kind === "installation_repositories") {
          for (const repo of event.repositories ??
            event.repositories_added ??
            []) {
            await sql`INSERT INTO repositories (id, installation_id, owner, name, private, active) VALUES (${repo.id}, ${installationId}, ${repoOwner(repo, event.installation?.account?.login)}, ${repo.name}, ${repo.private}, true)
            ON CONFLICT (id) DO UPDATE SET installation_id = excluded.installation_id, owner = excluded.owner, name = excluded.name, private = excluded.private, active = true, updated_at = now()`;
            for (const branch of ["main", "development"])
              await sql`INSERT INTO branches (repository_id, name) VALUES (${repo.id}, ${branch}) ON CONFLICT DO NOTHING`;
          }
          for (const repo of event.repositories_removed ?? [])
            await sql`UPDATE repositories SET active = false, updated_at = now() WHERE id = ${repo.id}`;
          if (event.action === "deleted")
            await sql`UPDATE repositories SET active = false, updated_at = now() WHERE installation_id = ${installationId}`;
        }
      },
      // @terra-test-source hygiene.webhook.release-callback
      async () => {
        await sql`DELETE FROM deliveries WHERE id = ${delivery}`;
      },
    );
    return new Response(null, { status: 202 });
  };
  return handler;
}

export default createWebhookHandler();
