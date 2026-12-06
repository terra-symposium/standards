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

Use [script conventions](references/scripts.md) to audit, add, rename, or remove package commands and server launchers. Keep server commands in their owning package; a root entrypoint must not proxy a nested package’s dev, docs, preview, or other server command.

For release preparation and registry access, use [npm access and publishing](references/npm.md) and the [direct Terra publishing workflow](references/publishing.md). Publish from the package's owning repository; do not dispatch the central GitHub Actions publisher. For legacy standards-* imports, use the [package migration guide](references/migration.md).

Use the [package update workflow](references/update.md) to roll shared packages through consumers, regenerate lockfiles, verify changes, and restart affected servers that were already running. For Git commits, branches, pull requests, and issues involved in package work, use the [Git skill](../git/_SKILL.md). Read the relevant reference completely before editing.

## Verification

Verify the exact package name and version, packed files, owning publish workflow, updated manifests and authoritative lockfiles, and all checks required by the consumer. Report published versions separately from consumer updates and any blocked repositories.

## References

- [Script conventions](references/scripts.md)
- [npm access and publishing](references/npm.md)
- [Direct publishing workflow](references/publishing.md)
- [Package migration](references/migration.md)
- [Consumer updates](references/update.md)
- [Git workflows](../git/_SKILL.md)
