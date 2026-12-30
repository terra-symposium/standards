#!/usr/bin/env node

/**
 * packages/cloud-runtime/bin/terra-cloud-runtime.mjs
 * Dispatches cloud runtime installation, verification and command execution.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { installInfisical, runCmd, runtimeEnvironment, verifyCli } from '../src/runtime.mjs';

/**
 * Prints the executable syntax and records a usage error.
 */
function usage() {
	console.error('Usage: terra-cloud-runtime <install|verify|run> [-- command args...]');
	process.exitCode = 2;
}

const [action, ...args] = process.argv.slice(2);
try {
	switch (action) {
		case 'install': {
			const result = installInfisical();
			console.log(`Infisical CLI ${result.version} is ready at ${result.cliPath}.`);
			break;
		}
		case 'verify': {
			// hygiene-ignore single-use -- Verify the tool environment before attempting the CLI verification log; this retains the explicit fail-before-output boundary.
			const env = runtimeEnvironment();
			console.log(`Infisical CLI ${verifyCli(`${env.TERRA_CLOUD_TOOLS_DIR}/bin/infisical`)} is available on PATH.`);
			break;
		}
		case 'run': {
			const [cmd, ...cmdArgs] = args.slice(args[0] === '--' ? 1 : 0);
			if (!cmd) {
				usage();
				break;
			}
			process.exitCode = await runCmd(cmd, cmdArgs, runtimeEnvironment());
			break;
		}
		default:
			usage();
	}
} catch (err) {
	console.error(err instanceof Error ? err.message : 'Cloud runtime command failed.');
	process.exitCode = 1;
}
