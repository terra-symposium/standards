#!/usr/bin/env node

/**
 * packages/hygiene/src/lib/dev.ts
 * Provides local development entry points for Hygiene capabilities.
 */
// Starts a local development server after acquiring its configured TCP port.

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { acquirePort } from './port.js';
import { basename } from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

// hygiene-ignore single-use -- Keep the documented applyErrBoundaries declaration so its parameter and return contract remains attached.
/**
 * Applies mandatory React and Astro boundaries before a configured JS/TS app starts.
 *
 */
function applyErrBoundaries(): void {
	if (!existsSync('quality.json') && !existsSync('config/quality.json')) return;
	if (
		spawnSync(process.execPath, [fileURLToPath(new URL('./runner.js', import.meta.url)), 'error-boundaries', '--all', '--safe-fix'], { cwd: process.cwd(), env: process.env, stdio: 'inherit' })
			.status !== 0
	)
		throw new Error('Could not apply the configured application error boundaries.');
}

/**
 * Reads a development-server port from either supported CLI option form.
 *
 * @param vals Arguments to scan for `--port value` or `--port=value`.
 *
 * @return The parsed port, or `undefined` when neither option is present.
 */
function readPortOpt(vals: string[]): number | undefined {
	for (let index = 0; index < vals.length; index += 1) {
		const val = vals[index];
		if (val === '--port') {
			const n = vals[index + 1];
			if (!n || n.startsWith('--')) throw new Error('Expected a value after --port.');
			return Number(n);
		}
		if (val.startsWith('--port=')) return Number(val.slice('--port='.length));
	}
	return undefined;
}

// hygiene-ignore single-use -- Keep the documented defaultPort declaration so its parameter and return contract remains attached.
/**
 * Selects the conventional local port for the configured development server.
 *
 * @param cmdName Executable used to start the server.
 *
 * @return Vite's default port, or the Astro development port for other servers.
 */
function defaultPort(cmdName: string): number {
	const executable = basename(cmdName).toLowerCase();
	return executable === 'vite' || executable.startsWith('vite.') ? 5173 : 4321;
}

// hygiene-ignore single-use -- Keep the documented run declaration so its parameter and return contract remains attached.
/**
 * Runs the development server while forwarding termination signals to its child process.
 *
 * @param executable Command or executable path to launch.
 * @param executableArgs Arguments passed to the development server.
 */
function run(executable: string, executableArgs: string[]): Promise<void> {
	return new Promise(res => {
		const child = spawn(executable, executableArgs, { cwd: process.cwd(), env: process.env, stdio: 'inherit' });
		let finished = false;
		const finish = (code: number | null, signal: NodeJS.Signals | null) => {
			if (finished) return;
			finished = true;
			process.removeListener('SIGINT', forwardInterrupt);
			process.removeListener('SIGTERM', forwardTerminate);
			process.exitCode = code ?? (signal ? 1 : 0);
			res();
		};
		const forwardInterrupt = () => child.kill('SIGINT');
		const forwardTerminate = () => child.kill('SIGTERM');
		process.once('SIGINT', forwardInterrupt);
		process.once('SIGTERM', forwardTerminate);
		child.once('error', e => {
			console.error('[hygiene-dev] Could not start the dev server: ' + e.message);
			finish(1, null);
		});
		child.once('exit', finish);
	});
}
// hygiene-ignore single-use -- Keep the documented main declaration so its parameter and return contract remains attached.
/**
 * Parses wrapper and child ports, acquires the requested port, and starts the dev server.
 *
 * @return Resolves when the wrapped development server exits.
 */
async function main(): Promise<void> {
	const args = process.argv.slice(2);
	const separator = args.indexOf('--');
	if (separator < 0 || separator === args.length - 1) throw new Error('Usage: hygiene-dev [--port PORT] -- <dev-server> [arguments...]');
	const cmd = args[separator + 1];
	const cmdArgs = args.slice(separator + 2);
	// hygiene-ignore single-use -- Parse the wrapper port before the child port so validation keeps its error order.
	const wrapperPort = readPortOpt(args.slice(0, separator));
	const childPort = readPortOpt(cmdArgs);
	const configuredPort = process.env.DOCS_DEV_PORT ?? process.env.TERRA_DEV_PORT ?? process.env.PORT;
	const port = configuredPort !== undefined ? Number(configuredPort) : (wrapperPort ?? childPort ?? defaultPort(cmd));
	if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Development port must be an integer between 1 and 65535.');
	if (childPort !== undefined && childPort !== port) throw new Error('The wrapper port and dev server --port must match.');
	applyErrBoundaries();
	await acquirePort(port);
	const finalArgs = [...cmdArgs];
	if (childPort === undefined) finalArgs.push('--port', String(port));
	if (!finalArgs.includes('--strictPort')) finalArgs.push('--strictPort');
	await run(cmd, finalArgs);
}

main().catch(e => {
	console.error('[hygiene-dev] ' + (e instanceof Error ? e.message : String(e)));
	process.exitCode = 1;
});
