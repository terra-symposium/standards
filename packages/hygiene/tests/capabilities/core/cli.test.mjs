/**
 * packages/hygiene/tests/capabilities/core/cli.test.mjs
 * Verifies core capability command parsing and executable dispatch.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { runCapabilityCli } from '../../../dist/capabilities/core/index.js';

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

// @terra-test-id hygiene.core.cli.dispatch
test('dispatch resolves config and selected files and passes safe write options', async () => {
	const root = mkdtempSync(join(tmpdir(), 'hygiene-core-cli-'));
	const cfgRoot = join(root, 'config');
	const src = join(root, 'src/main.ts');
	mkdirSync(cfgRoot, { recursive: true });
	mkdirSync(join(root, 'src'));
	const cfgPath = join(cfgRoot, 'hygiene.json');
	writeFileSync(cfgPath, JSON.stringify({ sourceRoots: ['src'], extensions: ['.ts'] }));
	writeFileSync(src, 'export const value = 1;\n');
	try {
		let dispatched;
		await runCapabilityCli(
			'format',
			async (cfg, opts) => {
				dispatched = { cfg, opts };
			},
			['--config', cfgPath, '--warn', src],
		);
		assert.equal(dispatched.cfg.root, root);
		assert.deepEqual(dispatched.cfg.sourceRoots, [src]);
		assert.deepEqual(dispatched.cfg.includeRoots, []);
		assert.equal(dispatched.opts.fix, false);
		assert.equal(dispatched.opts.all, false);
		assert.deepEqual(dispatched.opts.files, [src]);
		assert.equal(dispatched.opts.configPath, cfgPath);
		assert.deepEqual(dispatched.opts.args, []);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

// @terra-test-id hygiene.core.cli.all
test('--all dispatches the complete configured scope without changed-file discovery', async () => {
	const root = mkdtempSync(join(tmpdir(), 'hygiene-core-cli-all-'));
	const cfgRoot = join(root, 'config');
	mkdirSync(cfgRoot, { recursive: true });
	const cfgPath = join(cfgRoot, 'hygiene.json');
	writeFileSync(cfgPath, JSON.stringify({ sourceRoots: ['src'], extensions: ['.ts'] }));
	try {
		let dispatched;
		await runCapabilityCli(
			'format',
			async (cfg, opts) => {
				dispatched = { cfg, opts };
			},
			['--config', cfgPath, '--all'],
		);
		assert.equal(dispatched.cfg.root, root);
		assert.deepEqual(dispatched.cfg.sourceRoots, [join(root, 'src')]);
		assert.deepEqual(dispatched.opts, { fix: true, all: true, files: undefined, configPath: cfgPath, args: [] });
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

// @terra-test-id hygiene.core.cli.help
test('help prints capability usage without loading config or dispatching work', () => {
	const moduleUrl = new URL('../../../dist/capabilities/core/index.js', import.meta.url).href;
	const script = `import {runCapabilityCli} from ${JSON.stringify(moduleUrl)}; await runCapabilityCli('format', () => { throw new Error('unexpected dispatch'); }, ['--help']);`;
	const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' });
	assert.equal(result.status, 0, result.stderr);
	assert.equal(result.stdout, 'Usage: terra-format [--config PATH] [--all] [--warn] [files...]\n');
});

// @terra-test-id hygiene.core.cli.invalid
test('invalid options and incomplete config arguments fail before dispatch', async () => {
	let dispatched = false;
	const execute = () => {
		dispatched = true;
	};
	await assert.rejects(runCapabilityCli('format', execute, ['--unknown']), /Unknown option: --unknown/);
	await assert.rejects(runCapabilityCli('format', execute, ['--config']), /--config requires a path/);
	assert.equal(dispatched, false);
});

// @terra-test-id hygiene.core.cli.findings
test('finding arrays are serialized and set a failing process exit status', () => {
	const root = mkdtempSync(join(tmpdir(), 'hygiene-core-cli-findings-'));
	const cfgRoot = join(root, 'config');
	mkdirSync(cfgRoot, { recursive: true });
	const cfgPath = join(cfgRoot, 'hygiene.json');
	writeFileSync(cfgPath, JSON.stringify({ sourceRoots: ['src'], extensions: ['.ts'] }));
	const moduleUrl = new URL('../../../dist/capabilities/core/index.js', import.meta.url).href;
	const script = `import {runCapabilityCli} from ${JSON.stringify(moduleUrl)}; await runCapabilityCli('format', () => [{file:'src/main.ts',message:'formatting needed'}], ['--config',${JSON.stringify(cfgPath)},'--all']);`;
	try {
		const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' });
		assert.equal(result.status, 1, result.stderr);
		assert.equal(result.stdout, '{"file":"src/main.ts","message":"formatting needed"}\n');
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
