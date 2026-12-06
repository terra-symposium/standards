/**
 * apps/hygiene/tests/github.test.ts
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from "node:assert/strict";
import test from "node:test";

// LOCAL
import { repoAdmin } from "../src/lib/server/github.js";
import { canReadRepo } from "../src/lib/server/auth.js";

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

// @terra-test-id hygiene.github.repo-admin
test("repository permission distinguishes admin from lower collaborator roles", async () => {
  let requestUrl = "";
  let requestHeaders = new Headers();
  const isAdmin = await withFetch(
    async (input, init) => {
      requestUrl = String(input);
      requestHeaders = new Headers(init?.headers);
      return Response.json({ permission: "admin" });
    },
    () => repoAdmin("terra", "standards", "alice", "token"),
  );
  assert.equal(isAdmin, true);
  assert.equal(
    requestUrl,
    "https://api.github.com/repos/terra/standards/collaborators/alice/permission",
  );
  assert.equal(requestHeaders.get("authorization"), "Bearer token");
  assert.equal(requestHeaders.get("accept"), "application/vnd.github+json");
  assert.equal(requestHeaders.get("x-github-api-version"), "2022-11-28");

  assert.equal(
    await withFetch(
      async () => Response.json({ permission: "write" }),
      () => repoAdmin("terra", "standards", "alice", "token"),
    ),
    false,
  );
});

// @terra-test-id hygiene.github.permission-failures
test("repository permission treats missing access as false and propagates other API failures", async () => {
  assert.equal(
    await withFetch(
      async () => new Response("", { status: 404 }),
      () => repoAdmin("terra", "private", "alice", "token"),
    ),
    false,
  );
  await assert.rejects(
    withFetch(
      async () => new Response("", { status: 403 }),
      () => repoAdmin("terra", "standards", "alice", "token"),
    ),
    /GitHub 403/,
  );
  await assert.rejects(
    withFetch(
      async () => {
        throw new TypeError("network unavailable");
      },
      () => repoAdmin("terra", "standards", "alice", "token"),
    ),
    /network unavailable/,
  );
});

// @terra-test-id hygiene.github.request-contract
test("GitHub request encodes each path segment before making an authenticated fetch", async () => {
  let requestUrl = "";
  let authorization = "";
  const isAdmin = await withFetch(
    async (input, init) => {
      requestUrl = String(input);
      authorization = new Headers(init?.headers).get("authorization") ?? "";
      return Response.json({ permission: "admin" });
    },
    () => repoAdmin("terra/team", "repo name", "alice/admin", "token"),
  );
  assert.equal(
    requestUrl,
    "https://api.github.com/repos/terra%2Fteam/repo%20name/collaborators/alice%2Fadmin/permission",
  );
  assert.equal(authorization, "Bearer token");
  assert.equal(isAdmin, true);
});

// @terra-test-id hygiene.github.can-read-repo
test("authenticated repository access delegates the session identity and token", async () => {
  let requestUrl = "";
  let authorization = "";
  const canRead = await withFetch(
    async (input, init) => {
      requestUrl = String(input);
      authorization = new Headers(init?.headers).get("authorization") ?? "";
      return Response.json({ permission: "admin" });
    },
    () =>
      canReadRepo(
        {
          github_user_id: 4,
          github_login: "bob",
          access_token: "session-token",
        },
        { owner: "acme", name: "repo" },
      ),
  );
  assert.equal(
    requestUrl,
    "https://api.github.com/repos/acme/repo/collaborators/bob/permission",
  );
  assert.equal(authorization, "Bearer session-token");
  assert.equal(canRead, true);
});

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

async function withFetch<T>(
  mock: typeof fetch,
  run: () => Promise<T>,
): Promise<T> {
  const previousFetch = globalThis.fetch;
  globalThis.fetch = mock;
  try {
    return await run();
  } finally {
    globalThis.fetch = previousFetch;
  }
}
