/**
 * packages/hygiene/tests/capabilities/security/checks.test.mjs
 * Verifies environment visibility, forbidden source patterns, client secret
 * boundaries, dotenv loading, and runtime process-environment exceptions.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import test from 'node:test';
import { createHygieneCfg, securityFindings } from '../../../dist/index.js';
import { execFileSync } from 'node:child_process';
import { fixtureFile, fixtureRoot } from '../../../support/fixtures.mjs';

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

test('security checks detect environment files, forbidden terms/imports, client secrets, dotenv, and process-boundary violations', () => {
	const root = fixtureRoot('hygiene-security-');
	fixtureFile(root, '.env.local', 'TOKEN=visible\n');
	fixtureFile(root, 'src/client/view.ts', `import 'forbidden-package';\nconst token = import.meta.env.PUBLIC_TOKEN;\nconst password = 'not a real secret';\n`);
	fixtureFile(root, 'src/server/view.ts', `import 'safe-package';\nconst token = process.env.TOKEN;\nconst loaded = dotenv.config();\nvoid [token, loaded];\n`);
	fixtureFile(root, 'src/runtime/view.ts', 'const token = process.env.TOKEN;\nvoid token;\n');
	fixtureFile(root, 'src/unscoped/view.ts', 'const token = process.env.TOKEN;\nvoid token;\n');
	const findings = securityFindings(
		createHygieneCfg({
			root,
			sourceRoots: ['src'],
			extensions: ['.ts'],
			security: { forbiddenTerms: ['password'], forbiddenImports: ['forbidden-package'], clientRoots: ['src/client'], runtimeRoots: ['src/server', 'src/runtime'] },
		}),
	);
	assert.deepEqual(
		findings.map(f => f.message),
		[
			'environment files must not be committed',
			'forbidden term matches /password/i',
			'forbidden import forbidden-package',
			'client source references a secret-shaped environment value',
			'environment-file loading is forbidden',
			'process.env access is outside a configured runtime root',
		],
	);
	assert.deepEqual(
		findings.map(f => f.file),
		['.env.local', 'src/client/view.ts', 'src/client/view.ts', 'src/client/view.ts', 'src/server/view.ts', 'src/unscoped/view.ts'],
	);
});

test('security checks honor tracked visibility and runtime-root exceptions in a Git worktree', () => {
	const root = fixtureRoot('hygiene-security-git-');
	fixtureFile(root, '.gitignore', '.env*\n');
	fixtureFile(root, '.env.ignored', 'TOKEN=ignored\n');
	fixtureFile(root, '.env.committed', 'TOKEN=committed\n');
	execFileSync('git', ['init', '-q'], { cwd: root });
	execFileSync('git', ['add', '.gitignore'], { cwd: root });
	execFileSync('git', ['add', '-f', '.env.committed'], { cwd: root });
	execFileSync('git', ['-c', 'user.name=hygiene-test', '-c', 'user.email=hygiene@example.test', 'commit', '-qm', 'fixture'], { cwd: root });
	// hygiene-ignore single-use -- Keep this test configuration named so its fixture scope is established before the check under test runs.
	const cfg = createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.ts'], security: {} });
	assert.deepEqual(securityFindings(cfg), [{ file: '.env.committed', message: 'environment files must not be committed' }]);
});

test('security runtime roots accept exact files and the legacy root alias', () => {
	const root = fixtureRoot('hygiene-security-server-files-');
	fixtureFile(root, 'src/config/runtime.mjs', 'const token = process.env.TOKEN;\nvoid token;\n');
	fixtureFile(root, 'src/runtime/legacy.mjs', 'const token = process.env.TOKEN;\nvoid token;\n');
	// hygiene-ignore single-use -- Keep this test configuration named so its fixture scope is established before the check under test runs.
	const cfg = createHygieneCfg({ root, sourceRoots: ['src'], extensions: ['.mjs'], security: { runtimeRoots: ['src/config/runtime.mjs'], allowProcessEnvRoots: ['src/runtime'] } });
	assert.deepEqual(securityFindings(cfg), []);
});

test('security runtime checks ignore prose and data files while scanning executable sources', () => {
	const root = fixtureRoot('hygiene-security-source-kinds-');
	fixtureFile(root, 'docs/security.md', 'The example reads process.env.SECRET and calls dotenv.config().\n');
	fixtureFile(root, 'data/example.json', JSON.stringify({ example: 'process.env.SECRET dotenv.config()' }));
	fixtureFile(root, 'src/runtime.ts', 'const token = process.env.TOKEN;\nvoid token;\n');
	// hygiene-ignore single-use -- Keep this test configuration named so its fixture scope is established before the check under test runs.
	const cfg = createHygieneCfg({ root, sourceRoots: ['.'], extensions: ['.md', '.json', '.ts'], security: {} });
	assert.deepEqual(securityFindings(cfg), [{ file: 'src/runtime.ts', message: 'process.env access is outside a configured runtime root' }]);
});
