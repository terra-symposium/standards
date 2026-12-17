---
title: 'Terra package publishing'
description: 'Publish Terra packages directly from their owning repository.'
---

Publish packages directly to npm from their owning repository. The six shared packages listed in the [central publishing guide](/1-hygiene/3-operations/npm-publishing/) use Standards Actions instead. Do not dispatch that central workflow for any package outside its explicit list.

## Release procedure

1. Read [npm access and publishing](/1-hygiene/2-additional-skills/package/references/npm/). Verify the package name, an unpublished version, packed files, and registry. Preserve unrelated work; use an isolated release checkout when needed.
2. Build the package and complete its required release checks.
3. Check npm authentication once. If authentication is missing or invalid, start `npm login --auth-type=web --registry=https://registry.npmjs.org --browser=false` in a real TTY. Keep that process running. Open the exact URL printed by npm in a **new Google Chrome tab** with `open -a "Google Chrome" "<exact-url>"`. Do not use Dia for npm authentication; it may route the URL to its homepage instead of the challenge. Inspect the actual Chrome tab before handing off. npm may redirect `/login?next=/login/cli/<id>` to `/escalate/webauthn?next=...`; verify that the final URL still identifies the same CLI challenge and the page visibly shows npm's two-factor/security-key form, the current account, and a “Use security key” action. A homepage is not an auth request: if the form is absent, correct the URL or open the exact npm-printed URL in Chrome again; do not ask the user to authenticate yet. Leave the verified auth tab open, request user takeover for sign-in or security-key steps, and resume the original CLI session after the user returns control. Verify with `npm whoami`. Never request a credential in chat.
4. Publish using `npm publish --access public --registry=https://registry.npmjs.org/ --browser=false` in a real TTY. Keep the publish process running. If npm prints an authentication URL, immediately open that exact URL in a **new Google Chrome tab** with `open -a "Google Chrome" "<exact-url>"`. Do not use Dia for npm authentication. Verify Chrome redirects to an npm authentication challenge that retains the same CLI challenge ID and visibly presents the current account and security-key form; do not hand off from the generic npm homepage. Leave the verified tab open for the user to complete sign-in or security verification. Wait for the user to confirm completion, then resume the same publish process; if it prompts `Press ENTER`, press Enter only after the user completes the challenge. Keep waiting on that process until it succeeds or fails. Do not stop after seeing a browser success page.
5. Verify the exact released version on npm before updating consumers. Use [consumer updates](/1-hygiene/2-additional-skills/package/references/update/) to refresh manifests and lockfiles, run required checks, and restart affected local servers.

## Failures

Report the actual npm response. A browser authentication success page alone does not establish publication. Do not substitute a GitHub Actions dispatch for direct publishing when authentication requires user interaction. Never expose credentials, overwrite an existing version, or unpublish a package.
