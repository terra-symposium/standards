---
name: package
description: Manage Terra package scripts, releases, publishing, and consumer updates.
metadata:
  related-files:
    - package.json
---

# Package

Use this skill for package scripts, releases, npm publication, and updating consumers of shared packages.

## Workflow

Use [script conventions](/1-hygiene/2-additional-skills/package/references/scripts/) to audit, add, rename, or remove package commands and server launchers. Keep server commands in their owning package; a root entrypoint must not proxy a nested package’s dev, docs, preview, or other server command.

For release preparation and registry access, use [npm access and publishing](/1-hygiene/2-additional-skills/package/references/npm/). Publish the six shared packages listed in the [central publishing guide](/1-hygiene/3-operations/npm-publishing/) through Standards Actions. Publish other Terra packages from their owning repository with the [direct publishing workflow](/1-hygiene/2-additional-skills/package/references/publishing/); do not send packages outside the central workflow's list through Standards Actions. For legacy standards-* imports, use the [package migration guide](/1-hygiene/2-additional-skills/package/references/migration/).

Use the [package update workflow](/1-hygiene/2-additional-skills/package/references/update/) to roll shared packages through consumers, regenerate lockfiles, verify changes, and restart affected servers that were already running. For Git commits, branches, pull requests, and issues involved in package work, use the [Git skill](/1-hygiene/2-additional-skills/git/). Read the relevant reference completely before editing.

## Verification

Verify the exact package name and version, packed files, owning publish workflow, updated manifests and authoritative lockfiles, and all checks required by the consumer. Report published versions separately from consumer updates and any blocked repositories.

## References

- [Script conventions](/1-hygiene/2-additional-skills/package/references/scripts/)
- [npm access and publishing](/1-hygiene/2-additional-skills/package/references/npm/)
- [Central shared-package publishing](/1-hygiene/3-operations/npm-publishing/)
- [Direct publishing workflow](/1-hygiene/2-additional-skills/package/references/publishing/)
- [Package migration](/1-hygiene/2-additional-skills/package/references/migration/)
- [Consumer updates](/1-hygiene/2-additional-skills/package/references/update/)
- [Git workflows](/1-hygiene/2-additional-skills/git/)
