/**
 * PostgreSQL-compatible integration coverage for the GitHub webhook SQL.
 */

import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import test from "node:test";
import { createWebhookHandler } from "../netlify/functions/webhook.mts";

const secret = "isolated-webhook-integration-secret";

function signedRequest(delivery: string, event: object): Request {
	const body = JSON.stringify(event);
	const signature = createHmac("sha256", secret).update(body).digest("hex");
	return new Request("https://example.test/webhook", {
		method: "POST",
		headers: {
			"content-type": "application/json",
			"x-github-event": "installation",
			"x-github-delivery": delivery,
			"x-hub-signature-256": `sha256=${signature}`,
		},
		body,
	});
}

async function createWebhookDatabase() {
	const root = fileURLToPath(new URL("..", import.meta.url));
	const database = new PGlite();
	const previousSecret = process.env.GITHUB_WEBHOOK_SECRET;
	process.env.GITHUB_WEBHOOK_SECRET = secret;
	await database.exec(await readFile(join(root, "migrations/001_initial.sql"), "utf8"));
	const sql = async (strings: TemplateStringsArray, ...values: unknown[]) => {
		const query = strings.reduce(
			(text, part, index) => text + part + (index < values.length ? `$${index + 1}` : ""),
			"",
		);
		return (await database.query(query, values)).rows;
	};
	return {
		database,
		handler: createWebhookHandler(() => sql),
		async close() {
		if (previousSecret === undefined) delete process.env.GITHUB_WEBHOOK_SECRET;
		else process.env.GITHUB_WEBHOOK_SECRET = previousSecret;
		await database.close();
		},
	};
}

// @terra-test-id hygiene.webhook.database.persist-and-deduplicate
test("signed installation persists repositories and branches; duplicate delivery is suppressed", async () => {
	const { database, handler, close } = await createWebhookDatabase();
	try {
		const event = {
			action: "created",
			installation: { id: 41, account: { login: "terra" } },
			repositories: [{ id: 7101, name: "standards", full_name: "terra/standards", private: false }],
		};
		assert.equal((await handler(signedRequest("delivery-1", event))).status, 202);
		assert.equal((await handler(signedRequest("delivery-1", event))).status, 202);

		const repositories = await database.query(
			"SELECT id, installation_id, owner, name, private, active FROM repositories ORDER BY id",
		);
		assert.deepEqual(repositories.rows, [{
			id: 7101,
			installation_id: 41,
			owner: "terra",
			name: "standards",
			private: false,
			active: true,
		}]);
		const branches = await database.query("SELECT name FROM branches WHERE repository_id = 7101 ORDER BY name");
		assert.deepEqual(branches.rows, [{ name: "development" }, { name: "main" }]);
		const deliveries = await database.query("SELECT id FROM deliveries");
		assert.deepEqual(deliveries.rows, [{ id: "delivery-1" }]);
	} finally {
		await close();
	}
});

// @terra-test-id hygiene.webhook.database.expired-claim
test("delivery is claimable again after the SQL fifteen-minute window", async () => {
	const { database, handler, close } = await createWebhookDatabase();
	try {
		const original = {
			action: "created",
			installation: { id: 42, account: { login: "terra" } },
			repositories: [{ id: 7102, name: "old-name", full_name: "terra/old-name", private: false }],
		};
		await handler(signedRequest("delivery-expired", original));
		await database.exec("UPDATE deliveries SET received_at = now() - INTERVAL '16 minutes' WHERE id = 'delivery-expired'");
		const retry = {
			...original,
			repositories: [{ id: 7102, name: "renamed", full_name: "terra/renamed", private: true }],
		};
		await handler(signedRequest("delivery-expired", retry));
		const repository = await database.query("SELECT name, private FROM repositories WHERE id = 7102");
		assert.deepEqual(repository.rows, [{ name: "renamed", private: true }]);
		const delivery = await database.query("SELECT received_at > now() - INTERVAL '1 minute' AS refreshed FROM deliveries WHERE id = 'delivery-expired'");
		assert.deepEqual(delivery.rows, [{ refreshed: true }]);
	} finally {
		await close();
	}
});

// @terra-test-id hygiene.webhook.database.release-and-retry
test("failed repository processing removes the persisted claim so the delivery can retry", async () => {
	const { database, handler, close } = await createWebhookDatabase();
	try {
		const invalid = {
			action: "created",
			installation: { id: 43 },
			repositories: [{ id: 7103, name: "missing-owner", private: false }],
		};
		await assert.rejects(handler(signedRequest("delivery-retry", invalid)), /missing an owner/);
		assert.deepEqual((await database.query("SELECT id FROM deliveries")).rows, []);

		const corrected = {
			...invalid,
			repositories: [{ id: 7103, name: "recovered", full_name: "terra/recovered", private: false }],
		};
		assert.equal((await handler(signedRequest("delivery-retry", corrected))).status, 202);
		assert.deepEqual((await database.query("SELECT name FROM repositories WHERE id = 7103")).rows, [{ name: "recovered" }]);
	} finally {
		await close();
	}
});
