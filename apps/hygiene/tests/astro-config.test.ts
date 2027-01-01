/**
 * apps/hygiene/tests/astro-config.test.ts
 * Verifies Astro configuration and generated cache paths for the Hygiene dashboard.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import config from '../config/astro.config.mjs';
import { resDashboardBase } from '../src/lib/server/mount.js';
import { startGitHubSignIn } from '@terra-symposium/auth/github';

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

// @terra-test-id hygiene.astro-config.output-dir
test('hygiene.astro-config keeps output location and integrations stable', () => {
	assert.equal(config.outDir, fileURLToPath(new URL('../../../dist/apps/hygiene/', import.meta.url)));
	assert.equal(config.integrations.length, 2);
	assert.equal(config.integrations[0].name, '@terra-symposium/boundaries');
	assert.equal(config.integrations[1].name, '@astrojs/react');
});

// @terra-test-id hygiene.astro-config.native-mount
test('hygiene.astro-config accepts only root and the native Portfolio mount', () => {
	assert.equal(resDashboardBase('/'), '/');
	assert.equal(resDashboardBase('/standards-hygiene/'), '/standards-hygiene/');
	assert.equal(config.base, resDashboardBase());
	for (const bad of ['//outside.invalid/', 'https://outside.invalid/', '/standards-hygiene', '/other/', '/standards-hygiene/../']) {
		assert.throws(() => resDashboardBase(bad), /must be/);
	}
});

// @terra-test-id hygiene.astro-config.synthetic-login-mount
test('the trusted dashboard mount is the shared OAuth return path without contacting a provider', async () => {
	for (const mount of ['/', '/standards-hygiene/']) {
		let callbackURL = '';
		const res = await startGitHubSignIn(
			{
				api: {
					signInSocial: async ({ body }: { body: { provider: string; callbackURL: string } }) => {
						assert.equal(body.provider, 'github');
						callbackURL = body.callbackURL;
						return { url: 'https://synthetic.invalid/oauth' };
					},
				},
			} as unknown as Parameters<typeof startGitHubSignIn>[0],
			new Request('https://dashboard.invalid/api/login'),
			resDashboardBase(mount),
		);
		assert.equal(callbackURL, mount);
		assert.equal(res.status, 302);
		assert.equal(res.headers.get('location'), 'https://synthetic.invalid/oauth');
	}
});
