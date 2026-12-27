---
name: prettier-on-save
title: Prettier on save
description: Configure and verify Prettier format-on-save in Zed for a repository.
metadata:
  related-files: []
skill: true
---

# Prettier on save

Use this skill when asked to configure or repair Prettier format-on-save in Zed for a repository. Apply it to the repository at hand; a skill does not itself change every repository.

## Inspect first

Identify the Zed workspace root, the target repository and its relevant languages. Read existing project and user Zed settings, package manifests, lockfile, Prettier configuration and ignore rules. Preserve unrelated settings and uncommitted work. Check for nested project settings and monorepo package roots that may override or change resolution.

Find the repository's intended Prettier version and required plugins, including prettier-plugin-astro for Astro where applicable. Respect its package manager and existing configuration. Do not assume a relative executable path is resolved from a package subdirectory; verify resolution from the actual workspace and file context. Do not install dependencies without the user's authorization.

## Configure Zed

Prefer the repository's .zed/settings.json for a repository-scoped request. Merge rather than replace existing JSON settings. For each relevant supported language, set format_on_save to "on" and formatter to "prettier" in the languages object. Zed's language names include JavaScript, TypeScript, TSX and Astro; JSX is handled as JavaScript. Add only languages relevant to the repository.

Prefer Zed's Prettier formatter over a brittle external command with a relative path. Keep the repository's existing Prettier configuration, ignore rules and plugin requirements. Do not change user-wide settings unless explicitly requested; project settings can override user settings.

## Verify

Use disposable, valid, deliberately unformatted samples in the appropriate repository or package context for each relevant language. Open them in Zed and save them. Verify that the saved contents actually change and match the repository's resolved Prettier output, including its configuration and plugins. A CLI-only check does not prove Zed format-on-save works.

Inspect Zed's log or formatter errors if a save does not format. Check language detection, settings precedence, local Prettier and plugin resolution, and ignore rules. Resolve the cause and repeat the save test. Do not claim a language passed when its parser or plugin is unavailable.

Remove only the disposable samples created for the test. Review the final diff for unrelated formatting or changes, and report the settings changed, the languages tested, any failures and remaining uncommitted changes. Do not format the whole repository just to test the hook.
