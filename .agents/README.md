# Agent skills

Skill instructions are authored in Docs. Run `pnpm run skills:prepare` to generate executable
skills.

| Skill              | Purpose                                                                                              | Source                                                                                                                              |
| ------------------ | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| ci                 | Triage failing CI runs and repair the owning check or workflow.                                      | [docs/1-hygiene/2-additional-skills/ci/SKILL.md](../docs/1-hygiene/2-additional-skills/ci/SKILL.md)                                 |
| compact            | Compact source structure, shared UI classes, and generated files safely.                             | [docs/1-hygiene/2-additional-skills/compact/SKILL.md](../docs/1-hygiene/2-additional-skills/compact/SKILL.md)                       |
| deploy             | Deploy Terra changes and verify remote behavior.                                                     | [docs/1-hygiene/2-additional-skills/deploy/SKILL.md](../docs/1-hygiene/2-additional-skills/deploy/SKILL.md)                         |
| git                | Review and manage Git commits, issues, pull requests, branches, and worktrees.                       | [docs/1-hygiene/2-additional-skills/git/SKILL.md](../docs/1-hygiene/2-additional-skills/git/SKILL.md)                               |
| hygiene            | Review repository health, security, UI, source, browser, and workflow with Hygiene.                  | [docs/1-hygiene/2-additional-skills/hygiene/SKILL.md](../docs/1-hygiene/2-additional-skills/hygiene/SKILL.md)                       |
| port               | Assign and safely acquire Terra development ports.                                                   | [docs/1-hygiene/2-additional-skills/port/SKILL.md](../docs/1-hygiene/2-additional-skills/port/SKILL.md)                             |
| pruning            | Prune repository files, output, refs, worktrees, Codex storage, and duplicate skills.                | [docs/1-hygiene/2-additional-skills/pruning/SKILL.md](../docs/1-hygiene/2-additional-skills/pruning/SKILL.md)                       |
| repo               | Structure Terra Astro repos; place routes, actions, features, and shared UI.                         | [docs/1-hygiene/2-additional-skills/repo/SKILL.md](../docs/1-hygiene/2-additional-skills/repo/SKILL.md)                             |
| repos              | Coordinate a requested workflow across multiple repositories.                                        | [docs/1-hygiene/2-additional-skills/repos/SKILL.md](../docs/1-hygiene/2-additional-skills/repos/SKILL.md)                           |
| review             | Review Terra repository health or weekly contributor progress.                                       | [docs/4-reporting/skills/review/SKILL.md](../docs/4-reporting/skills/review/SKILL.md)                                               |
| sanitymigration    | Plan and run safe Sanity schema and content migrations with delayed cleanup.                         | [docs/1-hygiene/2-additional-skills/sanitymigration/SKILL.md](../docs/1-hygiene/2-additional-skills/sanitymigration/SKILL.md)       |
| security           | Review source security policy and remediate dependency alerts.                                       | [docs/1-hygiene/2-additional-skills/security/SKILL.md](../docs/1-hygiene/2-additional-skills/security/SKILL.md)                     |
| storage            | Audit local disk usage and reclaim space from caches and generated files while preserving user data. | [docs/1-hygiene/2-additional-skills/storage/SKILL.md](../docs/1-hygiene/2-additional-skills/storage/SKILL.md)                       |
| test               | Create, order, run, repair, and report Terra tests.                                                  | [docs/3-testing/0-plan-and-ownership/testing-workflow/SKILL.md](../docs/3-testing/0-plan-and-ownership/testing-workflow/SKILL.md)                                 |
| typecentralization | Group, merge, name, and document shared TypeScript contracts after Hygiene centralization.           | [docs/1-hygiene/2-additional-skills/typecentralization/SKILL.md](../docs/1-hygiene/2-additional-skills/typecentralization/SKILL.md) |

15 skills.
