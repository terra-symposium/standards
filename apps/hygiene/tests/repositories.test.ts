/**
 * apps/hygiene/tests/repositories.test.ts
 * Exercises repository-list and report-token HTTP contracts with isolated adapters.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { createHandler as createReposHandler } from "../netlify/functions/repos.mts";
import { createHandler as createTokenHandler } from "../netlify/functions/report-token.mts";
import type { db } from "../src/lib/server/db.js";

const user = { github_user_id: 7, github_login: "kai", access_token: "access" };

async function withOrigin(run: () => Promise<void>) {
  const previous = process.env.APP_ORIGIN;
  process.env.APP_ORIGIN = "https://app.test";
  try {
    await run();
  } finally {
    if (previous === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = previous;
  }
}

function database(respond: (query: string, values: unknown[]) => unknown[]) {
  const calls: { query: string; values: unknown[] }[] = [];
  const sql = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.join("?");
    calls.push({ query, values });
    return Promise.resolve(respond(query, values));
  };
  return { db: (() => sql) as unknown as typeof db, calls };
}

// @terra-test-id hygiene.repos.filter-and-project
test("repository list requires a session and returns only readable active repositories", async () => {
  const empty = database(() => []);
  const anonymous = createReposHandler({
    session: async () => null,
    db: empty.db,
    canReadRepo: async () => true,
  });
  assert.equal(
    (await anonymous(new Request("https://app.test/api/repos"))).status,
    401,
  );
  assert.equal(empty.calls.length, 0);

  const rows = [
    {
      id: 1,
      owner: "terra",
      name: "docs",
      private: false,
      installation_id: 10,
    },
    {
      id: 2,
      owner: "terra",
      name: "internal",
      private: true,
      installation_id: 10,
    },
  ];
  const state = database(() => rows);
  const checked: {
    userId: number;
    owner: string;
    name: string;
    installationId: number;
  }[] = [];
  const handler = createReposHandler({
    session: async () => user,
    db: state.db,
    canReadRepo: async (checkedUser, repo) => {
      checked.push({
        userId: checkedUser.github_user_id,
        owner: repo.owner,
        name: repo.name,
        installationId: repo.installation_id,
      });
      return repo.name === "docs";
    },
  });
  const response = await handler(new Request("https://app.test/api/repos"));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await response.json(), {
    user: "kai",
    repositories: [{ id: 1, owner: "terra", name: "docs", private: false }],
  });
  assert.deepEqual(checked, [
    { userId: 7, owner: "terra", name: "docs", installationId: 10 },
    { userId: 7, owner: "terra", name: "internal", installationId: 10 },
  ]);
  assert.match(state.calls[0].query, /WHERE active ORDER BY owner, name/u);
});

// @terra-test-id hygiene.report-token.generated-token
test("report token route generates a URL-safe token when no issuer is injected", async () => {
  const previousOrigin = process.env.APP_ORIGIN;
  process.env.APP_ORIGIN = "https://app.test";
  try {
    const state = database((query) =>
      query.includes("SELECT id")
        ? [{ id: 3, owner: "terra", name: "docs", installation_id: 10 }]
        : [],
    );
    const handler = createTokenHandler({
      session: async () => user,
      db: state.db,
      canReadRepo: async () => true,
    });
    const response = await handler(
      new Request("https://app.test/api/report-token", {
        method: "POST",
        headers: {
          origin: "https://app.test",
          "content-type": "application/json",
        },
        body: JSON.stringify({ id: 3 }),
      }),
    );
    assert.equal(response.status, 200);
    const body = (await response.json()) as { token: string };
    assert.match(body.token, /^[A-Za-z0-9_-]{43}$/u);
    assert.equal(state.calls.length, 2);
    assert.notEqual(state.calls[1].values[0], body.token);
  } finally {
    if (previousOrigin === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = previousOrigin;
  }
});

// @terra-test-id hygiene.report-token.factory-method-guard
test("report token handler factory returns a handler that rejects unsupported methods", async () => {
  const handler = createTokenHandler({
    session: async () => user,
    db: () => {
      throw new Error("unsupported methods must not open the database");
    },
    canReadRepo: async () => true,
    issueToken: () => "fixed-token",
  });
  assert.equal(typeof handler, "function");
  const response = await handler(
    new Request("https://app.test/api/report-token"),
  );
  assert.equal(response.status, 405);
});

test("report token route checks method, origin, session, repository ID, and repository access", async () => {
  await withOrigin(async () => {
    const state = database(() => [
      { id: 3, owner: "terra", name: "docs", installation_id: 10 },
    ]);
    const options = {
      session: async () => user,
      db: state.db,
      canReadRepo: async () => false,
      issueToken: () => "fixed-token",
    };
    const handler = createTokenHandler(options);
    const request = (body: unknown, headers: Record<string, string> = {}) =>
      new Request("https://app.test/api/report-token", {
        method: "POST",
        headers: {
          origin: "https://app.test",
          "content-type": "application/json",
          ...headers,
        },
        body: JSON.stringify(body),
      });

    assert.equal(
      (await handler(new Request("https://app.test/api/report-token"))).status,
      405,
    );
    assert.equal(
      (await handler(request({ id: 3 }, { origin: "https://evil.test" })))
        .status,
      403,
    );
    const anonymous = createTokenHandler({
      ...options,
      session: async () => null,
    });
    assert.equal((await anonymous(request({ id: 3 }))).status, 401);
    assert.equal((await handler(request({ id: 0 }))).status, 400);
    assert.equal((await handler(request({ id: 3 }))).status, 404);
    assert.equal(state.calls.length, 1);
  });
});

test("report token route returns a non-cacheable token and stores only its hash", async () => {
  await withOrigin(async () => {
    const state = database((query) =>
      query.includes("SELECT id")
        ? [{ id: 3, owner: "terra", name: "docs", installation_id: 10 }]
        : [],
    );
    const handler = createTokenHandler({
      session: async () => user,
      db: state.db,
      canReadRepo: async () => true,
      issueToken: () => "fixed-token",
    });
    const response = await handler(
      new Request("https://app.test/api/report-token", {
        method: "POST",
        headers: {
          origin: "https://app.test",
          "content-type": "application/json",
        },
        body: JSON.stringify({ id: 3 }),
      }),
    );
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(await response.json(), { token: "fixed-token" });
    assert.equal(state.calls.length, 2);
    assert.match(
      state.calls[1].query,
      /UPDATE repositories SET report_token_hash/u,
    );
    assert.notEqual(state.calls[1].values[0], "fixed-token");
    assert.equal(state.calls[1].values[1], 3);
  });
});
