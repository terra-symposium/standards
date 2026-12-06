/**
 * apps/hygiene/tests/oauth.test.ts
 * Covers dashboard OAuth route request boundaries without calling GitHub or a database.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { createHandler as createCallbackHandler } from "../netlify/functions/callback.mts";
import login from "../netlify/functions/login.mts";
import logout from "../netlify/functions/logout.mts";

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

async function withEnvironment(
  values: Record<string, string | undefined>,
  run: () => Promise<void>,
) {
  const previous = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(values)) {
    previous.set(key, process.env[key]);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    await run();
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

// @terra-test-id hygiene.login.redirect
test("login validates configuration and creates a state-bound GitHub redirect", async () => {
  const previousOrigin = process.env.APP_ORIGIN;
  const previousClientId = process.env.GITHUB_CLIENT_ID;
  try {
    delete process.env.APP_ORIGIN;
    delete process.env.GITHUB_CLIENT_ID;
    await assert.rejects(
      login(),
      /APP_ORIGIN and GITHUB_CLIENT_ID are required/,
    );

    process.env.APP_ORIGIN = "http://127.0.0.1:8888";
    process.env.GITHUB_CLIENT_ID = "local-client";
    const response = await login();
    assert.equal(response.status, 302);
    const target = new URL(response.headers.get("location") ?? "");
    assert.equal(target.origin, "https://github.com");
    assert.equal(target.pathname, "/login/oauth/authorize");
    assert.equal(target.searchParams.get("client_id"), "local-client");
    assert.equal(
      target.searchParams.get("redirect_uri"),
      "http://127.0.0.1:8888/api/callback",
    );
    const state = target.searchParams.get("state");
    assert.match(state ?? "", /^[A-Za-z0-9_-]{32}$/u);
    assert.equal(
      response.headers.get("set-cookie"),
      `terra_hygiene_state=${state}; Path=/api/callback; HttpOnly; SameSite=Lax; Max-Age=600`,
    );
  } finally {
    if (previousOrigin === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = previousOrigin;
    if (previousClientId === undefined) delete process.env.GITHUB_CLIENT_ID;
    else process.env.GITHUB_CLIENT_ID = previousClientId;
  }
});

// @terra-test-id hygiene.oauth.callback.state-validation
test("callback rejects missing or mismatched state and missing code before provider access", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error("GitHub must not be called for invalid callback input");
  };
  try {
    const callback = createCallbackHandler({
      createSession: async () => "session-token",
      equalSecret: (a, b) => a === b,
      sessionCookie: (token) => `session=${token}`,
      fetch: globalThis.fetch,
    });
    const noState = await callback(
      new Request("https://dashboard.example/api/callback?code=secret"),
    );
    assert.equal(noState.status, 400);
    assert.equal(await noState.text(), "Invalid sign-in state");

    const mismatch = await callback(
      new Request(
        "https://dashboard.example/api/callback?state=wrong&code=secret",
        {
          headers: { cookie: "theme=light; terra_hygiene_state=right" },
        },
      ),
    );
    assert.equal(mismatch.status, 400);
    assert.equal(await mismatch.text(), "Invalid sign-in state");

    const missingCode = await callback(
      new Request("https://dashboard.example/api/callback?state=right", {
        headers: { cookie: "theme=light; terra_hygiene_state=right" },
      }),
    );
    assert.equal(missingCode.status, 400);
    assert.equal(await missingCode.text(), "Missing sign-in code");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

// @terra-test-id hygiene.oauth.callback.session-success
test("callback exchanges the code, loads the GitHub identity, and persists the session", async () => {
  const calls: { url: string; init?: RequestInit }[] = [];
  const stored: unknown[][] = [];
  const callback = createCallbackHandler({
    equalSecret: (a, b) => a === b,
    sessionCookie: (token) => `session=${token}; HttpOnly`,
    createSession: async (...args) => {
      stored.push(args);
      return "stored-session";
    },
    fetch: async (input, init) => {
      calls.push({ url: String(input), init });
      if (calls.length === 1)
        return Response.json({
          access_token: "access",
          refresh_token: "refresh",
          expires_in: 3600,
        });
      return Response.json({ id: 42, login: "kai" });
    },
  });
  const response = await callback(
    new Request("https://app.test/api/callback?state=safe&code=oauth-code", {
      headers: { cookie: "terra_hygiene_state=safe" },
    }),
  );
  assert.equal(response.status, 302);
  assert.equal(response.headers.get("location"), "/");
  assert.equal(
    response.headers.get("set-cookie"),
    "session=stored-session; HttpOnly",
  );
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, "https://github.com/login/oauth/access_token");
  assert.equal(calls[1].url, "https://api.github.com/user");
  assert.equal(
    (calls[1].init?.headers as Record<string, string>).Authorization,
    "Bearer access",
  );
  assert.deepEqual(stored, [[42, "kai", "access", "refresh", 3600]]);
});

// @terra-test-id hygiene.oauth.callback.provider-failures
test("callback converts token-exchange and GitHub-user failures to gateway responses", async () => {
  const originalError = console.error;
  console.error = () => {};
  try {
    const request = () =>
      new Request("https://app.test/api/callback?state=safe&code=oauth-code", {
        headers: { cookie: "terra_hygiene_state=safe" },
      });
    const deps = {
      equalSecret: (a: string, b: string) => a === b,
      sessionCookie: (token: string) => `session=${token}`,
      createSession: async () => "session-token",
    };
    const tokenFailure = createCallbackHandler({
      ...deps,
      fetch: async () =>
        Response.json({ error: "bad_verification_code" }, { status: 400 }),
    });
    assert.equal((await tokenFailure(request())).status, 502);
    const malformedToken = createCallbackHandler({
      ...deps,
      fetch: async () => new Response("not-json"),
    });
    assert.equal((await malformedToken(request())).status, 502);
    const userFailure = createCallbackHandler({
      ...deps,
      fetch: async () =>
        calls++ === 0
          ? Response.json({ access_token: "access" })
          : new Response("unavailable", { status: 503 }),
    });
    let calls = 0;
    assert.equal((await userFailure(request())).status, 502);
  } finally {
    console.error = originalError;
  }
});

// @terra-test-id hygiene.logout.method-cookie
test("logout rejects other methods and clears a session cookie without requiring storage", async () => {
  const previousAppOrigin = process.env.APP_ORIGIN;
  const previousDatabaseUrl = process.env.DATABASE_URL;
  const previousNetlifyDatabaseUrl = process.env.NETLIFY_DATABASE_URL;
  process.env.APP_ORIGIN = "https://dashboard.example";
  delete process.env.DATABASE_URL;
  delete process.env.NETLIFY_DATABASE_URL;
  try {
    const get = await logout(
      new Request("https://dashboard.example/api/logout"),
    );
    assert.equal(get.status, 405);

    const post = await logout(
      new Request("https://dashboard.example/api/logout", { method: "POST" }),
    );
    assert.equal(post.status, 204);
    assert.equal(
      post.headers.get("set-cookie"),
      "terra_hygiene_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0",
    );
  } finally {
    if (previousAppOrigin === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = previousAppOrigin;
    if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousDatabaseUrl;
    if (previousNetlifyDatabaseUrl === undefined)
      delete process.env.NETLIFY_DATABASE_URL;
    else process.env.NETLIFY_DATABASE_URL = previousNetlifyDatabaseUrl;
  }
});

// @terra-test-id hygiene.logout.delete-session
test("logout deletes the hash of the presented session and clears its cookie", async () => {
  const originalFetch = globalThis.fetch;
  const previousAppOrigin = process.env.APP_ORIGIN;
  const previousDatabaseUrl = process.env.DATABASE_URL;
  const previousNetlifyDatabaseUrl = process.env.NETLIFY_DATABASE_URL;
  const token = "session-token-for-logout";
  let request: { query: string; params: unknown[] } | undefined;
  process.env.APP_ORIGIN = "https://dashboard.example";
  process.env.DATABASE_URL = "postgresql://fixture:fixture@127.0.0.1/fixture";
  delete process.env.NETLIFY_DATABASE_URL;
  try {
    globalThis.fetch = async (_input, init) => {
      request = JSON.parse(String(init?.body)) as {
        query: string;
        params: unknown[];
      };
      return new Response(JSON.stringify({ fields: [], rows: [] }), {
        headers: { "content-type": "application/json" },
      });
    };
    const response = await logout(
      new Request("https://dashboard.example/api/logout", {
        method: "POST",
        headers: { cookie: `terra_hygiene_session=${token}` },
      }),
    );

    assert.equal(response.status, 204);
    assert.equal(
      response.headers.get("set-cookie"),
      "terra_hygiene_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0",
    );
    assert.ok(request);
    assert.match(request.query, /^DELETE FROM sessions WHERE token_hash = \$/u);
    assert.deepEqual(request.params, [
      createHash("sha256").update(token).digest("hex"),
    ]);
    assert.notEqual(request.params[0], token);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousAppOrigin === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = previousAppOrigin;
    if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousDatabaseUrl;
    if (previousNetlifyDatabaseUrl === undefined)
      delete process.env.NETLIFY_DATABASE_URL;
    else process.env.NETLIFY_DATABASE_URL = previousNetlifyDatabaseUrl;
  }
});
