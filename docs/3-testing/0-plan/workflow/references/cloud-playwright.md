# Cloud Playwright

Use for browser tests in an authorized Terra Codex Cloud task. Apply the repository's own Cloud test instructions after the shared task and access checks below. For the Website's resumable, multi-domain Cloud repair, also follow [Cloud Workflow Evidence](cloud-workflow.md).

## Preflight

1. Fetch the connected usage allowance before every Cloud run.
2. Dispatch when `ordinaryUsageAllowed` is true. Empty reset credits alone do not block work.
3. Record the usage account ID. Do not require a Cloud UI ID match.
4. If the limit is exhausted, explain the shared allowance. Ask the user to switch accounts. Wait for confirmation, then fetch usage again and reverify access.
5. Never switch accounts or edit auth caches automatically.
6. Verify the repo, environment, branch, and task before dispatch or resume.
7. Read the task's current executor readiness and enforced network policy.
8. Use Codex task controls. Never simulate Cloud in a browser or local guard.

The shared environment supplies reviewed test setup and service access, not repository permission or task state. Each person uses their own Cloud permission, included allowance, and GitHub connection; verify those independently.

## Run

1. Read the repository's Cloud test instructions and environment manifest.
2. Verify checkout identity, requested ref, and current base SHA.
3. Use the declared setup, diagnostic, preflight, and test commands in order.
4. Keep credentials in Infisical and login credentials in the account store.
5. Do not put secrets, tokens, credentials, or browser storage in prompts or artifacts.
6. Preserve network policy and report infrastructure failures accurately.
7. Follow the repository's cleanup steps and keep generated credentials out of commits.

## Report

Record the account ID, task URL, revision, branch, SHA, commands, results, and cleanup. Report authentication, usage, and environment-access failures separately.

## Terra Symposium website environment

Use this section only for `terra-symposium-test-fixing` on `Terra-Symposium/terra-symposium-website`.

### Checkout

1. Inspect `/workspace` and its immediate children. Locate the repository containing `scripts/test/cloud-checkout.mjs`.
2. Run the verifier with `/workspace`, requested branch, and expected SHA. Require one matching checkout and use it for every command.
3. Read `AGENTS.md` when present and `.codex/environments/terra-symposium-test-fixing.json`.
4. Source `scripts/setup/cloud-runtime.sh`; run `terra_cloud_verify_tools` and `node scripts/setup/cloud-installation.mjs verify`. If the lockfile changed, rerun frozen install and browser installation before writing a receipt. Confirm the environment name and `TERRA_CODEX_CLOUD=1`.

### Network

:::caution[Probe before Git or Infisical]

After executor and network-policy checks, run `pnpm run test:cloud-diagnostic`. It makes a bounded HTTPS request through the inherited proxy and separates transport errors from HTTP status. A proxy URL or stale revision label does not prove readiness. If it fails, record task URL, environment identity/revision, and sanitized error; do not retry unchanged setup or bypass the proxy. Node fetch uses the inherited proxy; Playwright uses explicit browser proxy settings with loopback bypass.

:::

### Database modes

The disposable database isolates app data but does not verify Neon transport or Neon-only behavior.

|||[Shared development]

Require the exact Neon development endpoint and ready Infisical network-secret binding. PostgreSQL uses Neon's secure WebSocket driver through HTTPS; do not start Tailscale or request raw TCP.

Run `pnpm run setup:verify` and `pnpm run test:cloud-preflight`. Preflight fetches the test-only `SANITY_STUDIO_TEST_TOKEN`, requires `SANITY_STUDIO_TEST_USER_ID`, matches `/users/me`, verifies project access, creates task-scoped app and Studio states, and checks database/browser readiness. Never provision or require stored `PLAYWRIGHT_*_AUTH_STATE` values.

Run `pnpm run test:cloud -- <optional Playwright arguments>` only when the database is authorized. Never replace Cloud orchestration with direct `playwright test`.

|||

|||[Disposable]

Use `pnpm run test:cloud:disposable` for requested task-local isolation or when Neon is unreachable and the task needs database-backed browser coverage. It starts loopback PGlite, creates the declared schema, serializes workers, and follows the shared auth, service, browser, inventory, viewport, and cleanup path. It requires the runtime Sanity identity and Cloud proxy access; it does not test Neon transport or development data.

For full coverage, run without filters and use declared project and scenario viewports. Expand to every configured viewport only when the contract requires it. PGlite shuts down when the command exits.

|||

|||[Smoke]

Use `pnpm run test:cloud:smoke` only when a fast verdict is explicitly requested. It runs one Chromium project, one worker, and desktop checks for database/schema, public route, authenticated session, and Sanity identity/project access. It does not cover Studio UI, Docs editing, generation, or the full responsive inventory; a pass never replaces full coverage.

```sh
PW_VIEWPORTS=desktop PW_WORKERS=1 TERRA_CLOUD_RESULT_DIR=tests/results/cloud-smoke \
  pnpm run test:cloud:disposable -- \
  --config=scripts/test/playwright.cloud-smoke.config.ts \
  --project=cloud-smoke --grep=cloud.smoke. --workers=1
```

|||

===[Missing-token app-only run]

`TERRA_CLOUD_ALLOW_MISSING_STUDIO=1 pnpm run test:cloud:disposable` is opt-in only. It excludes Studio and generation projects, reports blocked counts, and fails for incomplete coverage. It accepts no extra filters and runs only declared app scenarios/viewports. Use only when explicitly requested; smoke requires both Studio keys.

===

### Evidence and cleanup

| Check       | Record or verify                                                                        |
| ----------- | --------------------------------------------------------------------------------------- |
| Revision    | Live environment revision, task URL, and inherited proxy/CA trust                       |
| Credentials | Test-only deliveries; identity mismatch, denial, or missing keys block the run          |
| Manifest    | Selected/executed counts, project totals, viewport evidence, and cleanup                |
| Failures    | Assertion failures versus infrastructure or policy blockers                             |
| Cleanup     | Stop services; remove fixtures/sessions; close ports; clear auth fixture files          |
| Artifacts   | Review `tests/results/cloud/manifest.json` or `tests/results/cloud-smoke/manifest.json` |

`filtered` describes selected scope, not full-suite evidence. Full-suite prerequisite metadata is advisory and does not schedule a rerun. Preserve denied CDN or blocked SMTP assertions and report dependency causes; do not bypass policy or weaken TLS. Keep reports, credentials, sessions, and `work/` scratch out of commits. Confirm `.terra-cloud-auth-fixture.json` is absent.
