/**
 * apps/hygiene/tests/db.test.ts
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from "node:assert/strict";
import test from "node:test";
import { db } from "../src/lib/server/db.js";

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

// @terra-test-id hygiene.db.client-url
test("database client requires a configured URL and accepts the supported Netlify URL", () => {
  const previousDatabaseUrl = process.env.DATABASE_URL;
  const previousNetlifyDatabaseUrl = process.env.NETLIFY_DATABASE_URL;
  delete process.env.DATABASE_URL;
  delete process.env.NETLIFY_DATABASE_URL;
  try {
    assert.throws(
      () => db(),
      /DATABASE_URL or NETLIFY_DATABASE_URL is required/,
    );
    process.env.NETLIFY_DATABASE_URL = "postgres://127.0.0.1:5432/test";
    assert.equal(typeof db(), "function");
    process.env.DATABASE_URL = "postgres://127.0.0.1:5432/preferred";
    assert.equal(typeof db(), "function");
  } finally {
    if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousDatabaseUrl;
    if (previousNetlifyDatabaseUrl === undefined)
      delete process.env.NETLIFY_DATABASE_URL;
    else process.env.NETLIFY_DATABASE_URL = previousNetlifyDatabaseUrl;
  }
});
