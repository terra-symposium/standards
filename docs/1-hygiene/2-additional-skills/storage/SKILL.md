---
name: storage
description: Audit local disk usage and reclaim space from caches and generated files while preserving user data.
metadata:
  related-files:
    - AGENTS.md
    - docs/1-hygiene/2-additional-skills/pruning/SKILL.md
    - package.json
    - scripts/skills_catalog.py
skill: true
---

# Storage

Use this skill when a user asks to free disk space, optimize local storage, or review large local files. Work from the user's stated scope. Remove clearly rebuildable caches and generated output when safe; present a recommendation table for user data, active application state, backups, synced files, or dependencies whose removal would interrupt work.

## Workflow

1. **Measure first.** Record filesystem availability with `df -h`. Start with a shallow size inventory of the named home or workspace roots, then inspect only the largest directories. Prefer `du -xhd 1 <path> | sort -h` on macOS. Avoid a slow full-disk file listing when a narrower scan can answer the question. Treat `du` as an estimate: APFS clones and hard links can make directory totals differ from actual reclaimed space.
2. **Set the boundary.** Inspect repository guidance and Git status before touching repository contents. Identify the exact paths in scope. Do not scan unrelated accounts, mounted volumes, or cloud services unless asked.
3. **Classify large items.** For each candidate, determine its owner, whether it is active, whether it is tracked or ignored, how it is regenerated or restored, and whether another process is using it. Use these classes:
   - **Rebuildable cache:** package-manager metadata/download caches, browser HTTP/code caches, temporary installers, and tool caches with a supported cleanup path.
   - **Generated output:** ignored build or test output whose owning command recreates it and no active process consumes it.
   - **Reinstallable dependency:** `node_modules`, language environments, browser binaries, or SDKs that can be restored but may interrupt work and require downloads.
   - **User or recovery data:** documents, media, backups, Git bundles, game instances/assets, synced files, local databases, and conversation history.
   - **Application state or protected data:** credentials, settings, databases and write-ahead logs, browser profiles, active sessions, and vendor-managed plugin assets.
4. **Choose actions by evidence.** Clear rebuildable caches using their owning tool where possible. For repository output, follow the [Pruning skill](/1-hygiene/additional-skills/pruning/): verify ignore/tracked status, consumers, active processes, and regeneration before removal. Do not delete `node_modules` as generic cleanup. Do not treat a large or old file as disposable by age alone.
5. **Handle Codex through Codex.** Use Codex app controls to list and delete threads the user explicitly includes. If the controls are unavailable, leave transcripts untouched and report the limitation. Do not manually unlink session transcript files while Codex may index them. Approval to delete archived threads does not include active threads, backups, Git bundles, or Codex caches. Keep the current task and other active tasks unless the user explicitly includes them and the app permits deletion. Preserve worktree snapshots and Git bundles until their recovery contents are verified elsewhere or the user explicitly abandons them. Clear Codex caches only when Codex is closed; do not close an active user session to perform cleanup. Never delete Codex databases, settings, credentials, or plugin-managed assets as generic cleanup.
6. **Handle Playwright browser installs by revision.** Read the cache's `.links` entries and the linked projects' installed `playwright-core` versions before removing browser directories. Map each installed revision to its consumers, including projects outside the initially scanned root, and check that no browser process is using it. Keep linked revisions by default. If the user explicitly asks to remove older revisions, remove only the individually identified revisions within that scope and report which linked projects may need a browser download before their next run. If a linked project or revision cannot be identified, keep it and table it for review.
7. **Separate safe cleanup from decisions.** Continue with clearly disposable items while preserving uncertain items. Include a table in the result for candidates that need the user's choice:

   | Candidate and measured size                    | Why it may be removable                  | Risk or cost                                                                       | Recommended disposition                                                                        |
   | ---------------------------------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
   | Old browser install                            | Reinstallable tool files                 | Matching project may need a browser download before use                            | Keep linked versions by default; remove only confirmed stale revisions within the user's scope |
   | SDK or runtime install                         | Reinstallable tool files                 | A project or app may depend on it; reinstall can be slow or require network access | Identify consumers and running processes before proposing removal                              |
   | Dependency tree                                | Recreated from a lockfile                | Work stops until reinstall; install can take time or need network access           | Remove only after identifying inactive projects or with explicit user direction                |
   | Backup, Git bundle, or Codex worktree snapshot | May duplicate a verified recovery source | Could be the only copy of code or branch history                                   | Keep until verified elsewhere or explicitly abandoned                                          |
   | Cloud-synced or game data                      | May have a remote or reinstallable copy  | May be offline-only, unsynced, costly, or user-authored                            | Preserve until sync and ownership are confirmed                                                |
   | Active session or application profile          | Some contents are cache-like             | May interrupt work or contain local-only state                                     | Preserve while active; use the owning app's supported controls                                 |

   Use current measurements rather than old inventory estimates. State the specific evidence that makes an item uncertain. A user's approval to remove one category does not authorize removing another. Do not delete tabled user or recovery data without the user's choice.

8. **Verify.** Re-run `df -h` and targeted size checks. Report the before/after available space, what was actually removed, items retained, and anything that must be downloaded or rebuilt. Do not claim that directory-size totals equal reclaimed filesystem space.

## Verification

- Confirm removed directories are absent and active project sources remain untouched.
- Recheck repository status for unexpected tracked changes.
- Compare filesystem availability before and after cleanup.
- Do not run project tests as part of storage cleanup unless the user asks.

## References

- [Pruning skill](/1-hygiene/additional-skills/pruning/)
