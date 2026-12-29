---
name: lanes
title: Lanes
description: Divide large repetitive repository maintenance into autonomous domain goals, integrate finished work directly into a shared branch, and optionally coordinate progress through Dot.
metadata:
  related-files:
    - docs/1-hygiene/2-additional-skills/hygiene/SKILL.md
    - docs/1-hygiene/2-additional-skills/git/SKILL.md
skill: true
---

# Lanes

Use this skill when a repetitive sweep such as Hygiene single-use remediation, documentation, test repair, or refactoring is large enough to benefit from independent concurrent domain tasks. A lane owns a result, not merely a batch of commands. Small or tightly coupled changes stay with one agent.

## Establish one repository goal

1. Verify the repository, requested target branch, HEAD, upstream, working tree and active writers. Read its instructions and the applicable maintenance skill. Preserve uncommitted work: have its owner finish and checkpoint the reviewed changes or assign those paths to that owner; never discard, copy blindly, or stage someone else's changes.
2. Capture an exact baseline inventory from the authoritative check, including finding IDs or file/symbol locations, scope, dependencies and known failures. Use the same checker/configuration throughout. Derive the completion gate from the user's goal and repository commands; a zero exit from a warning-mode scan is not a clean result.
3. Group the full inventory by source ownership or feature domain. Assign every finding to exactly one lane, including tests and related callers. Balance estimated effort, not just counts. Reserve shared config, public interfaces, cross-domain callers and conflicting paths for an explicit integration owner. Record dependencies and assign small independent lanes first.
4. Maintain a ledger: lane, goal, exclusive allowed paths, baseline and current target SHA, remaining findings, required checks, owner/task ID, state, blockers, estimated remaining effort, and verified final commit SHA. Account for newly discovered work explicitly.

## Launch domain goals

Create a separate cloud or local task per independent lane using task management tools available in the actual account. Reuse an existing active task as coordinator or owner; never create two writers for the same paths. Prefer local when cloud credits or required secrets are unavailable and local execution is suitable. Respect available concurrency, disk space and authentication. Use isolated worktrees or remote task checkouts at the pinned target revision for parallel work; a shared live working tree is not an isolation boundary. Do not invent tools or claim a task launched without a receipt.

Give each task a goal like this, adapted to the lane:

- Complete every assigned finding in the named domain, not just the initially listed examples. Use the repository's existing check and constraints; preserve observable behavior and public contracts.
- Own only the listed paths; route shared-file or cross-domain edits to the integration owner. Inspect dependent callers before changing interfaces. Never weaken tests/checks, bulk suppress, or delete necessary code to make counts disappear.
- Work autonomously through reversible blockers, run focused checks and affected tests, review the diff and rerun the domain inventory until clean. A justified exception must identify the exact remaining finding and reason; do not mark it resolved unless the required contract permits it.
- Report evidence, remaining work, ETA and blockers promptly. When the goal is verified, submit the scoped commit for immediate integration into the named target branch; do not wait for every other lane to finish.

## Commit finished lanes directly

When the user authorizes direct commits, integrate each finished lane into the chosen target branch without a pull request ceremony. Keep one integration owner or serialized publication queue. A lane may publish its own commit directly when the queue grants it the target and it proves an up-to-date clean revision.

- Fetch or inspect current target before integrating and confirm the lane diff still matches ownership. Rebase/cherry-pick the scoped commit onto the latest target in isolation; preserve unrelated work and resolve conflicts using current contracts. Rerun affected tests after integration and confirm the lane is still clean.
- Commit only reviewed lane changes. Advance the target normally by fast-forward or the repository's authorized integration policy, never force-push. Push only if authorized and verify the exact remote SHA. If rejected or conflicted, retain the lane commit and return it to the queue; never overwrite another writer.
- Record the verified integrated SHA and remaining findings. A local commit in an isolated task is not an integrated result, nor does a successfully sent task prompt prove execution.
- As soon as each domain finishes, integrate it. Reconcile the global inventory against the current target after each integration and route regressions/new findings to their owner. Run achievable final global gates incrementally and reserve the final convergence check as an explicit coordinator lane.

## Optional Dot coordination

Use this mode when asked to have Dot manage the work or provide periodic updates. Dot itself is the coordinator in the originating conversation, not a lane: it owns the inventory, domain assignments, task launches, integration queue, decisions, blocker resolution and final verification. An existing task becomes an explicitly scoped domain owner unless the user asks that task to coordinate instead. Dot reviews the completed changes, integrates them, and commits directly to the named target branch when authorized; workers return scoped commits or patches and evidence to Dot rather than taking over coordination. Dot may delegate independent domain execution but remains responsible for verifying and integrating every result. Once tasks exist, Dot creates or reuses a 30-minute scheduled check for the same goal until the last lane and global gate are verified. Persist task IDs, target, ownership and ledger so the next run can continue without context from the current turn.

At every check, read actual task state and evidence, inspect target commits, update outstanding counts, answer routine task questions from known instructions, resolve reversible blockers, and resume failed/stalled tasks when their environment is verified runnable. If a lane cannot proceed, recover its checkpoint and reassign only after confirming the former writer stopped. Rebalance work and start available independent lanes without duplicating writers. Escalate only a concrete unresolved authorization, consequential decision, or access blocker; report it accurately rather than retrying blindly.

Send a concise update every 30 minutes with verified finished/total lanes, remaining findings and tasks, estimated remaining aggregate engineering minutes/hours, and estimated wall-clock minutes/hours from the longest dependency chain, available parallel capacity, integration time and observed throughput. Use ranges, state assumptions, and mark blocked or unknown durations separately rather than inventing progress. Include what changed, which blockers were solved and what is next. Reconcile stale estimates against actual elapsed time and new findings.

Stop the schedule only once the final target passes the stated goal or the user cancels; do not confuse stalled tasks with completion. Report the final integrated SHA, global checks and any authorized exceptions.

## Completion

The repository is done only when all assigned goals are integrated into the same verified final target, the complete inventory reconciles with the baseline/new discoveries, and the authoritative whole-repository goal check plus required affected checks pass on that target. Keep unrelated gate failures visible; never silently expand or weaken the requested goal to claim success. If a final check finds more work, reopen the owning lane and continue. Report evidence, integration receipts, and any genuinely blocked work separately.
