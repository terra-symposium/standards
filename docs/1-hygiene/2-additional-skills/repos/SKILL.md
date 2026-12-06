---
name: repos
description: Coordinate a requested workflow across multiple repositories.
metadata:
  related-files: []
skill: true
---

# Repos

Use this skill for an explicit repository set or an “all repos” request. Inventory actual Git repositories under the requested roots, but treat discovery as inventory: work only on the user’s explicit set. For “all repos,” include every discovered repository within the requested roots and record exclusions. Use one workspace and branch context per repository. Read each repository’s instructions and apply the task-specific skill or workflow there. Preserve unrelated work.

## Repository inventory

- Detect repositories with either a `.git` directory or a `.git` file.
- Deduplicate linked worktrees by canonical Git common directory.
- Do not descend into Git metadata, generated output, or dependency stores.
- Record discovered roots, excluded paths and reasons, and inaccessible directories. Treat an earlier inventory as a baseline, not an allowlist.

## Workflow

Choose the execution environment separately for each repository according to the user’s request. A mixed request may use local checkouts for some repositories and Cloud for others; never simulate a requested Cloud run locally. For a Cloud run, follow the Terra Cloud Testing skill and the applicable task skill. Immediately before each run or resume, verify the connected allowance and account, current Codex surface and task, published environment, repository, branch and commit, worktree state, environment revision, and required executor, network, and secret readiness through Codex app controls.

Before any command that can write, capture the current worktree state in that repository and inspect the command’s script and fix behavior. Run confirmed read-only mode when the task is an audit. When fixes are authorized, review the diff before continuing to the next repository.

## Verification

Track each repository’s starting branch and status, its exact applicable gate (hygiene:all, verify, or the repository’s equivalent), command and exit result, after-run status and diff, publication state when requested, and blockers. Report every in-scope repository separately with this evidence. Do not call the sweep complete while any in-scope repository remains unverified or blocked.
