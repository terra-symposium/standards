/**
 * apps/hygiene/tests/webhook.integration.test.ts
 * Exercises signed GitHub webhook SQL and delivery idempotency using a disposable PostgreSQL-compatible database.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createWebhookHandler } from '../netlify/functions/webhook.mts';

// COMPONENTS
import { PGlite } from '@electric-sql/pglite';

const secret = 'isolated-webhook-integration-secret';

/**
 * Builds a webhook request signed with the fixture secret.
 *
 * @param delivery Synthetic GitHub delivery identifier.
 * @param event Webhook event payload.
 *
 * @returns Signed POST request.
 */
function signedReq(delivery: string, event: object): Request {
	const body = JSON.stringify(event);
	const signature = createHmac('sha256', secret).update(body).digest('hex');
	return new Request('https://example.test/webhook', {
		method: 'POST',
		headers: {
			'content-type': 'application/json',
			'x-github-event': 'installation',
			'x-github-delivery': delivery,
			'x-hub-signature-256': `sha256=${signature}`,
		},
		body,
	});
}

/**
 * Creates and initializes a disposable PostgreSQL-compatible webhook database.
 *
 * @returns Fixture database and injectable SQL adapter.
 */
async function createWebhookDatabase() {
	const root = fileURLToPath(new URL('..', import.meta.url));
	const database = new PGlite();
	const prevSecret = process.env.GITHUB_WEBHOOK_SECRET;
	process.env.GITHUB_WEBHOOK_SECRET = secret;
	await database.exec(await readFile(join(root, 'migrations/001_initial.sql'), 'utf8'));
	// hygiene-ignore single-use -- The injected database factory must return the same SQL adapter across repeated calls, preserving its recorder and connection identity.
	const sql = async (strings: TemplateStringsArray, ...vals: unknown[]) => {
		const query = strings.reduce((t, p, i) => t + p + (i < vals.length ? `$${i + 1}` : ''), '');
		return (await database.query(query, vals)).rows;
	};
	return {
		database,
		handler: createWebhookHandler(() => sql),
		async close() {
			if (prevSecret === undefined) delete process.env.GITHUB_WEBHOOK_SECRET;
			else process.env.GITHUB_WEBHOOK_SECRET = prevSecret;
			await database.close();
		},
	};
}

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

// @terra-test-id hygiene.webhook.database.persist-and-deduplicate
test('signed installation persists repositories and branches; duplicate delivery is suppressed', async () => {
	const { database, handler, close } = await createWebhookDatabase();
	try {
		const event = {
			action: 'created',
			installation: { id: 41, account: { login: 'terra' } },
			repositories: [{ id: 7101, name: 'standards', full_name: 'terra/standards', private: false }],
		};
		assert.equal((await handler(signedReq('delivery-1', event))).status, 202);
		assert.equal((await handler(signedReq('delivery-1', event))).status, 202);

		assert.deepEqual((await database.query('SELECT id, installation_id, owner, name, private, active FROM repositories ORDER BY id')).rows, [
			{
				id: 7101,
				installation_id: 41,
				owner: 'terra',
				name: 'standards',
				private: false,
				active: true,
			},
		]);
		assert.deepEqual((await database.query('SELECT name FROM branches WHERE repository_id = 7101 ORDER BY name')).rows, [{ name: 'development' }, { name: 'main' }]);
		assert.deepEqual((await database.query('SELECT id FROM deliveries')).rows, [{ id: 'delivery-1' }]);
	} finally {
		await close();
	}
});

// @terra-test-id hygiene.webhook.database.expired-claim
test('delivery is claimable again after the SQL fifteen-minute window', async () => {
	const { database, handler, close } = await createWebhookDatabase();
	try {
		const original = {
			action: 'created',
			installation: { id: 42, account: { login: 'terra' } },
			repositories: [{ id: 7102, name: 'old-name', full_name: 'terra/old-name', private: false }],
		};
		await handler(signedReq('delivery-expired', original));
		await database.exec("UPDATE deliveries SET received_at = now() - INTERVAL '16 minutes' WHERE id = 'delivery-expired'");
		await handler(signedReq('delivery-expired', { ...original, repositories: [{ id: 7102, name: 'renamed', full_name: 'terra/renamed', private: true }] }));
		assert.deepEqual((await database.query('SELECT name, private FROM repositories WHERE id = 7102')).rows, [{ name: 'renamed', private: true }]);
		assert.deepEqual((await database.query("SELECT received_at > now() - INTERVAL '1 minute' AS refreshed FROM deliveries WHERE id = 'delivery-expired'")).rows, [{ refreshed: true }]);
	} finally {
		await close();
	}
});

// @terra-test-id hygiene.webhook.database.release-and-retry
test('failed repository processing removes the persisted claim so the delivery can retry', async () => {
	const { database, handler, close } = await createWebhookDatabase();
	try {
		const invalid = {
			action: 'created',
			installation: { id: 43 },
			repositories: [{ id: 7103, name: 'missing-owner', private: false }],
		};
		await assert.rejects(handler(signedReq('delivery-retry', invalid)), /missing an owner/);
		assert.deepEqual((await database.query('SELECT id FROM deliveries')).rows, []);

		assert.equal((await handler(signedReq('delivery-retry', { ...invalid, repositories: [{ id: 7103, name: 'recovered', full_name: 'terra/recovered', private: false }] }))).status, 202);
		assert.deepEqual((await database.query('SELECT name FROM repositories WHERE id = 7103')).rows, [{ name: 'recovered' }]);
	} finally {
		await close();
	}
});
