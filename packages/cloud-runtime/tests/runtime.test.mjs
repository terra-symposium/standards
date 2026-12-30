/**
 * packages/cloud-runtime/tests/runtime.test.mjs
 * Tests cloud runtime command execution and tool path handling using isolated synthetic executables.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { installInfisical, runtimeEnvironment, verifyCli } from '../src/runtime.mjs';

// DATA
import { INFISICAL_SHA256, INFISICAL_VER } from '../src/runtime.mjs';

/**
 * Writes a synthetic executable for runtime process tests.
 *
 * @param path Fixture executable path.
 * @param src Fixture script content.
 */
function executable(path, src) {
	writeFileSync(path, src, { mode: 0o755 });
	chmodSync(path, 0o755);
}

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

test('runtime prepends the installed CLI directory without duplicating it', t => {
	const root = mkdtempSync(join(tmpdir(), 'terra-cloud-runtime-path-'));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const bin = join(root, 'bin');
	const cli = join(bin, 'infisical');
	mkdirSync(bin);
	executable(cli, `#!/bin/sh\nprintf 'infisical version ${INFISICAL_VER}\\n'\n`);
	const env = runtimeEnvironment({ PATH: `${bin}${delimiter}/usr/bin` }, root);
	assert.equal(env.PATH.split(delimiter).filter(e => e === bin).length, 1);
	assert.equal(env.PATH.split(delimiter)[0], bin);
	assert.equal(verifyCli(cli), INFISICAL_VER);
});

test('installer pins, verifies, installs, and reuses the official CLI artifact', t => {
	const root = mkdtempSync(join(tmpdir(), 'terra-cloud-runtime-install-'));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const tools = join(root, 'tools');
	const mocks = join(root, 'mocks');
	mkdirSync(mocks);
	executable(join(mocks, 'curl'), '#!/bin/sh\nwhile [ "$1" != "-o" ]; do shift; done\nshift\nprintf artifact > "$1"\n');
	executable(join(mocks, 'sha256sum'), `#!/bin/sh\nread -r actual archive\n[ "$actual" = "${INFISICAL_SHA256}" ] && [ -f "$archive" ]\n`);
	executable(
		join(mocks, 'dpkg-deb'),
		`#!/bin/sh\nmkdir -p "$3/usr/bin"\ncat >"$3/usr/bin/infisical" <<'CLI'\n#!/bin/sh\nprintf 'infisical version ${INFISICAL_VER}\\n'\nCLI\nchmod 755 "$3/usr/bin/infisical"\n`,
	);
	const originalPath = process.env.PATH;
	process.env.PATH = `${mocks}${delimiter}${originalPath}`;
	t.after(() => {
		process.env.PATH = originalPath;
	});
	const first = installInfisical(tools, 'linux', 'x64');
	assert.equal(first.version, INFISICAL_VER);
	assert.equal(first.reused, false);
	assert.equal(verifyCli(first.cliPath), INFISICAL_VER);
	const second = installInfisical(tools, 'linux', 'x64');
	assert.equal(second.reused, true);
	assert.ok(second.runnerPath.endsWith('/bin/terra-cloud-runtime'));
	const verify = spawnSync(second.runnerPath, ['verify'], {
		encoding: 'utf8',
		env: { ...process.env, TERRA_CLOUD_TOOLS_DIR: tools },
	});
	assert.equal(verify.status, 0, verify.stderr);
	assert.match(verify.stdout, /Infisical CLI 0\.43\.134 is available on PATH/u);
	assert.equal(INFISICAL_SHA256.length, 64);
});

test('run command exposes the CLI to child processes', t => {
	const root = mkdtempSync(join(tmpdir(), 'terra-cloud-runtime-run-'));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const bin = join(root, 'bin');
	const cli = join(bin, 'infisical');
	mkdirSync(bin);
	executable(cli, `#!/bin/sh\nprintf 'infisical version ${INFISICAL_VER}\\n'\n`);
	const result = spawnSync(
		process.execPath,
		[
			new URL('../bin/terra-cloud-runtime.mjs', import.meta.url).pathname,
			'run',
			'--',
			process.execPath,
			'-e',
			"process.stdout.write(JSON.stringify({path: process.env.PATH.split(':')[0], token: Boolean(process.env.INFISICAL_TOKEN), tokenFile: Boolean(process.env.TERRA_INFISICAL_TOKEN_FILE)}))",
		],
		{
			encoding: 'utf8',
			env: {
				...process.env,
				TERRA_CLOUD_TOOLS_DIR: root,
				INFISICAL_TOKEN: 'test-only-token',
				TERRA_INFISICAL_TOKEN_FILE: '/tmp/test-only-token-file',
			},
		},
	);
	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(JSON.parse(result.stdout), {
		path: bin,
		token: false,
		tokenFile: false,
	});
});
