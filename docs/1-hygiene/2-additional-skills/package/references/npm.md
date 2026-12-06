---
title: "npm access and publishing"
description: "Guide to npm access and publishing."
---

Use this skill for npm registry authentication, package installs, package access, and publishing.

## Authentication

1. Check the active identity once with `npm whoami --registry=https://registry.npmjs.org/`. Never print or request a token value.
2. Inspect existing npm token metadata before creating or replacing any token. Check only token name, expiry, 2FA bypass, package/scope permissions, and revocation status; never display the `token` or `key` fields from `npm token list --json`.
3. Reuse an existing credential only after its current metadata confirms the required registry and package permissions. Recheck metadata when authentication fails or the credential may have expired. Do not create a replacement based only on an `EOTP` response.
4. If `npm whoami` reports that the session is signed out, start one `npm login --auth-type=web --registry=https://registry.npmjs.org --browser=false` flow in a real TTY and keep it running. Open the exact login URL printed by npm in a **new Google Chrome tab** with `open -a "Google Chrome" "<exact-url>"`. Do not use Dia or the generic npm homepage for this flow: Dia may route the challenge URL to its homepage. npm may print `/login?next=/login/cli/<id>` and redirect to `/escalate/webauthn?next=...`; keep the same challenge identifier through redirects. Verify the final Chrome URL and visible page content before handing off. For the current security-key flow, the form shows “Two-Factor Authentication,” the active npm account, “Security key,” and “Use security key.” If Chrome instead shows npm's generic homepage or an unrelated page, do not ask the user to authenticate; correct the destination first. Request user takeover for sign-in and security-key challenges. After the user returns control, resume the original process and check `npm whoami` again. Never ask the user to paste credentials into chat.
5. Reuse the established npm credential for registry operations when its current metadata and the requested action confirm it is suitable. Do not ask the user to authorize each install or publish when that credential already works.
6. If signed in but the established credential lacks write access, configure one persistent granular access token in the npm account with read and write access to the required Terra packages. Store it in the user's normal credential store or user-level npm configuration; never put it in a repository, task prompt, terminal transcript, or generated artifact.
7. A 2FA bypass is selected when a granular token is created; it cannot be added to an existing token. npm currently requires granular tokens to be created on the website, and account-token creation requires an interactive 2FA challenge. If a replacement is genuinely needed, complete that challenge once, select bypass and the required package write access, save the new credential locally, and reuse it for subsequent publishing. Do not trigger a fresh browser or security-key challenge for each package operation.
8. `npm whoami` confirms the account identity, not package write permissions. Check the package's actual access or use the intended operation's normal response to distinguish missing package rights from an expired login. Do not create duplicate tokens when the established token works.

## Publish verification

- For a direct publish that may require WebAuth, start `npm publish --access public --registry=https://registry.npmjs.org/ --browser=false` in a real TTY and **leave that CLI process running**. npm's `otplease` WebAuth handler only runs when both stdin and stdout are TTYs; it prints the exact challenge URL and polls the matching done URL itself. `--browser=false` prevents npm from opening another browser. Open the exact printed URL in a new Google Chrome tab with `open -a "Google Chrome" "<exact-url>"`. Do not use Dia or substitute the generic npm homepage. **Inspect the resulting tab and verify the final URL still contains the challenge identifier and the page shows npm's authentication or security-key form before handing off; never assume that a successful `open` command reached the challenge.** If Chrome shows the generic homepage or an unrelated page, correct the destination before asking the user to authenticate. Hand off the security-key step, wait for the user's completion, then resume the original CLI session. If the CLI prompts `Press ENTER`, press it only after the user completes the challenge. npm will pass the returned one-time code to that same publish operation. Verify the exact version on the registry when the CLI completes.
- Never end an interactive publish session just because the browser says **Authentication Successful**; that page proves the security step only. If the CLI session is gone or a non-interactive command returned `EOTP`, start a fresh interactive TTY publish and open its fresh URL. Do not call a raw unauthenticated `doneUrl` request authoritative: npm polls it with registry credentials, and a standalone request may return 404 even after browser success.
- A publish can still return `EOTP` when a credential has a 2FA bypass setting. Follow the live CLI WebAuth/security-key flow rather than minting another token based on the response alone.
- If a non-interactive publish returns `EOTP`, discard that command's challenge and start a **fresh real-TTY publish** using the command above. Do not open or poll the old structured `error.authUrl` or `error.doneUrl`, and do not retry with `npm_config_otp` from a separate request. The new CLI process owns the new challenge and must remain running while the user authenticates in the Chrome tab opened to its exact URL. Keep the verified challenge tab available for the user; after they complete the security-key step, wait on the original CLI process until it reports success or failure. A browser success page or an independent done-URL 404 is never a publish verdict.
- After the CLI completes successfully, verify the exact package version with `npm view <package>@<version> version --registry=https://registry.npmjs.org/`. If the CLI reports another `EOTP`, use its fresh challenge URL in the same live TTY session; do not mark the release blocked while that flow remains available.
- npm may offer “Do not challenge npm publish/trust operations from this IP for the next 5 minutes.” This reduces publish prompts temporarily. Ask for action-time confirmation before selecting it; do not infer permission from approval of a token's separate 2FA-bypass setting.

## GitHub Actions trusted publishing

Prefer one trusted publisher for a package when releases run from one repository. A trusted publisher is scoped to a package, GitHub repository, and workflow file; it is not an organization-wide credential that can publish every package. Reuse the existing publisher for its configured workflow instead of creating another publisher or token for each release.

For a GitHub Actions publisher, verify all of the following against the package and workflow before troubleshooting:

- npm package settings name the exact GitHub owner, repository, and workflow filename (including case).
- Copy the owner and repository from GitHub's canonical repository identity (for example, `gh api repos/OWNER/REPO --jq .full_name`). GitHub URLs may display a mixed-case alias even though the canonical name is lowercase; npm compares these fields case-sensitively.
- The release job grants `id-token: write`, uses a supported Node/npm toolchain, and runs `npm publish` against `https://registry.npmjs.org/` without an npm token.
- The workflow's package name and version match the package being released, and the package is already present in the npm registry.

An OIDC token-exchange `E404` can mean npm did not find a matching trusted publisher, even if the package exists. Check the exact repository/workflow identity and npm's publisher-validation status. Do not create another publisher or add a long-lived publish token to Actions to work around an unexplained mismatch. Keep the failed run URL, package/version, publisher fields, and response summary for diagnosis; never include a challenge URL or credential.

If npm reports that the package is missing, verify the registry package metadata and initial package-claim/ownership state before treating it as a publisher configuration error. A publisher shown as pending validation is not proof that a release can exchange an OIDC token. Record the exact observed status and error, and do not describe a likely cause as confirmed until a publish succeeds.

Use an existing granular credential as a temporary/manual fallback only when the release is authorized and the trusted publisher is demonstrably unavailable. Follow the WebAuth handoff above. After the package is published, restore releases to the trusted publisher rather than adding or retaining per-workflow secrets.

### Staged release approval

`npm stage publish` creates a release that is not yet installable. `npm stage list <package>` shows pending versions; inspect the listed stage and its contents before approving it with `npm stage approve <stage-id>`. Approval is a separate publish operation and requires the maintainer's 2FA. Do not treat a successful staging command as a completed release; verify the approved version with `npm view <package> versions --json` and on the public package page.

If `npm publish` reports `E409` because a version was previously staged, do not retry the same version or publish a different version to work around it. First find the stage in `npm stage list` and npm's Staged Packages page. If the CLI reports a staged version that neither surface displays, preserve the exact package/version, command response, and timestamp; refresh the registry and package page before retrying, since registry visibility may lag. If the mismatch persists, resolve the state with npm support. Keep consumers pinned to the last publicly available version until `npm view <package> versions --json` and the package page show the new version as published.

## Registry operations

- Use `https://registry.npmjs.org/` explicitly when checking or publishing Terra packages.
- Before publishing, verify the package name, version, packed file list, and target registry. Never overwrite a published version; increment the package version when a release is needed.
- Keep credentials out of command arguments and output. Do not run commands that reveal npm auth configuration or token values.
- If a credential is missing or invalid after the one sign-in flow, configure the persistent read/write token once. Do not substitute repeated one-off approvals or ask the user to paste a secret into chat.
