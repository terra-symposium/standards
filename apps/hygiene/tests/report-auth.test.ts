/**
 * apps/hygiene/tests/report-auth.test.ts
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from "node:assert/strict";
import test from "node:test";

// LOCAL
import {
  hashReportToken,
  matchesReportToken,
} from "../src/lib/server/report-auth.js";

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

// @terra-test-id hygiene.report-auth.hash-contract
test("report tokens hash to deterministic lowercase SHA-256 hex", () => {
  assert.equal(
    hashReportToken("netlify-build-token"),
    "3b8cd3f035c08def65794143a3105a52fa4b9625d35721c74145bb098b3dee2e",
  );
  assert.equal(
    hashReportToken(""),
    "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  );
  assert.equal(hashReportToken("🔒").length, 64);
  assert.match(hashReportToken("🔒"), /^[0-9a-f]{64}$/u);
  assert.notEqual(
    hashReportToken("netlify-build-token"),
    "netlify-build-token",
  );
});

// @terra-test-id hygiene.report-auth.match-contract
test("report token matching rejects absent and malformed credentials safely", () => {
  const token = "netlify-build-token";
  const digest = hashReportToken(token);
  assert.equal(matchesReportToken(token, digest), true);
  assert.equal(matchesReportToken(token, digest.toUpperCase()), true);
  assert.equal(matchesReportToken("another-repository-token", digest), false);
  assert.equal(matchesReportToken("", digest), false);
  assert.equal(matchesReportToken(token, ""), false);
  assert.equal(matchesReportToken(token, null), false);
  assert.equal(matchesReportToken(token, "not-a-hex-digest"), false);
  assert.equal(matchesReportToken(token, "ab".repeat(31)), false);
  assert.equal(matchesReportToken(token, `${digest.slice(0, -1)}g`), false);
});
