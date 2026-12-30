/**
 * packages/testing/tests/coverage.test.mjs
 * Verifies exhaustive source-function accounting and assertion-bearing links.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { readCoveragePlan, validateCoveragePlan, validTestPlan } from '../src/index.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

test('Braces coverage maps every runtime declaration to assertion-bearing cases', () => {
	const plan = readCoveragePlan(root);
	assert.equal(plan.sources.includes('packages/braces/scripts/build.mjs'), true);
	assert.equal(plan.sources.includes('packages/braces/lib/constants.js'), true);
	assert.equal(
		plan.items.some(({ tests: t }) => t.some(({ id }) => id === 'braces.build.syntax-check')),
		true,
	);
});

test('test-plan coverage is validated before suite execution', () => {
	const fixture = mkdtempSync(join(tmpdir(), 'testing-coverage-manifest-'));
	try {
		assert.throws(() => validTestPlan({ version: 1, suites: [], coverage: 'config/missing.json' }, fixture), /Coverage manifest not found/u);
	} finally {
		rmSync(fixture, { recursive: true, force: true });
	}
});

test('coverage rejects an unaccounted runtime function', () => {
	const fixture = mkdtempSync(join(tmpdir(), 'testing-coverage-function-'));
	try {
		mkdirSync(join(fixture, 'src'), { recursive: true });
		mkdirSync(join(fixture, 'tests'), { recursive: true });
		writeFileSync(join(fixture, 'src/account.mjs'), '// @terra-test-source account.create\nexport function create() { return true; }\nexport function orphan() { return false; }\n');
		writeFileSync(join(fixture, 'tests/account.test.mjs'), "// @terra-test-id account.create.asserted\ntest('creates an account', () => assert.equal(create(), true));\n");

		assert.throws(
			() =>
				validateCoveragePlan(
					{
						version: 1,
						sources: ['src/**/*.mjs'],
						items: [
							{
								id: 'account.create',
								source: 'src/account.mjs',
								kind: 'behavior',
								tests: [
									{
										id: 'account.create.asserted',
										file: 'tests/account.test.mjs',
									},
								],
							},
						],
					},
					fixture,
				),
			/Unaccounted function orphan/u,
		);
	} finally {
		rmSync(fixture, { recursive: true, force: true });
	}
});

test('coverage requires the linked test case itself to contain an assertion', () => {
	const fixture = mkdtempSync(join(tmpdir(), 'testing-coverage-assertion-'));
	try {
		mkdirSync(join(fixture, 'src'), { recursive: true });
		mkdirSync(join(fixture, 'tests'), { recursive: true });
		writeFileSync(join(fixture, 'src/account.mjs'), '// @terra-test-source account.create\nexport function create() { return true; }\n');
		writeFileSync(
			join(fixture, 'tests/account.test.mjs'),
			"// @terra-test-id account.create.asserted\ntest('creates an account', () => { const check = () => assert.equal(create(), true); void check; });\n",
		);

		assert.throws(
			() =>
				validateCoveragePlan(
					{
						version: 1,
						sources: ['src/**/*.mjs'],
						items: [
							{
								id: 'account.create',
								source: 'src/account.mjs',
								kind: 'behavior',
								tests: [
									{
										id: 'account.create.asserted',
										file: 'tests/account.test.mjs',
									},
								],
							},
						],
					},
					fixture,
				),
			/must mark a test\(\) or it\(\) case with an assertion/u,
		);
	} finally {
		rmSync(fixture, { recursive: true, force: true });
	}
});
