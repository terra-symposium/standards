#!/usr/bin/env node
import {
  installInfisical,
  runCommand,
  runtimeEnvironment,
  verifyCli,
} from "../src/runtime.mjs";

function usage() {
  console.error(
    "Usage: terra-cloud-runtime <install|verify|run> [-- command args...]",
  );
  process.exitCode = 2;
}

const [action, ...args] = process.argv.slice(2);
try {
  switch (action) {
    case "install": {
      const result = installInfisical();
      console.log(
        `Infisical CLI ${result.version} is ready at ${result.cliPath}.`,
      );
      break;
    }
    case "verify": {
      const env = runtimeEnvironment();
      console.log(
        `Infisical CLI ${verifyCli(`${env.TERRA_CLOUD_TOOLS_DIR}/bin/infisical`)} is available on PATH.`,
      );
      break;
    }
    case "run": {
      const separator = args[0] === "--" ? 1 : 0;
      const [command, ...commandArgs] = args.slice(separator);
      if (!command) {
        usage();
        break;
      }
      process.exitCode = await runCommand(
        command,
        commandArgs,
        runtimeEnvironment(),
      );
      break;
    }
    default:
      usage();
  }
} catch (error) {
  console.error(
    error instanceof Error ? error.message : "Cloud runtime command failed.",
  );
  process.exitCode = 1;
}
