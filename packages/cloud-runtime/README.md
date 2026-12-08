# @terra-symposium/cloud-runtime

Pinned Infisical CLI installation and process setup for Terra Symposium Cloud environments. This package installs only the public CLI binary; each environment remains responsible for its own Infisical secret binding and network policy.

## Cloud environment setup

After Node.js is available in the environment install stage, install the pinned package release and CLI:

```sh
npm exec --yes --package=@terra-symposium/cloud-runtime@0.1.0 -- terra-cloud-runtime install
```

The installer supports Linux x64, downloads the pinned Infisical package from its official artifact host, verifies its SHA-256 checksum, installs it under `/workspace/.terra-tools/bin`, and verifies its version. It also places a copy of the `terra-cloud-runtime` launcher there. Installation is safe to repeat.

In the environment Start instructions, expose the durable tools directory and verify the installation:

```sh
export PATH="/workspace/.terra-tools/bin:$PATH"
terra-cloud-runtime verify
```

For every server or test process, use the launcher so the executable is on that process's `PATH`:

```sh
terra-cloud-runtime run -- pnpm run test
```

When Development values are required, keep the repository's secret wrapper outside the launcher. It uses `INFISICAL_TOKEN` for the export, then removes the raw token before starting the server or tests. The `run` command also strips the raw token and legacy token-file path from child processes:

```sh
node scripts/setup/with-secrets.mjs development -- terra-cloud-runtime run -- pnpm run test
```

The CLI package never receives or persists secret values. Configure a separate, project-scoped, Development-only read credential in each Cloud environment's secret manager. Keep the Infisical API host in the environment's network allowlist where required.

## Commands

- `terra-cloud-runtime install` downloads and verifies the pinned Infisical CLI.
- `terra-cloud-runtime verify` checks the installed version and prints a safe readiness message.
- `terra-cloud-runtime run -- <command> [args...]` runs a child with the tools directory prepended to `PATH`.
