# Agent skills

Skill instructions are authored in Docs. Run `pnpm run skills:prepare` to generate executable
skills.

| Skill    | Purpose                                                                               | Source                                                                                                            |
| -------- | ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| ci       | Triage failing CI runs and repair the owning check or workflow.                       | [docs/1-hygiene/2-additional-skills/ci/_SKILL.md](../docs/1-hygiene/2-additional-skills/ci/_SKILL.md)             |
| deploy   | Deploy Terra changes and verify remote behavior.                                      | [docs/1-hygiene/2-additional-skills/deploy/_SKILL.md](../docs/1-hygiene/2-additional-skills/deploy/_SKILL.md)     |
| git      | Review and manage Git commits, issues, pull requests, branches, and worktrees.        | [docs/1-hygiene/2-additional-skills/git/_SKILL.md](../docs/1-hygiene/2-additional-skills/git/_SKILL.md)           |
| port     | Assign and safely acquire Terra development ports.                                    | [docs/1-hygiene/2-additional-skills/port/_SKILL.md](../docs/1-hygiene/2-additional-skills/port/_SKILL.md)         |
| pruning  | Prune repository files, output, refs, worktrees, Codex storage, and duplicate skills. | [docs/1-hygiene/2-additional-skills/pruning/_SKILL.md](../docs/1-hygiene/2-additional-skills/pruning/_SKILL.md)   |
| quality  | Run Quality, audit repository hygiene, and repair source safely.                      | [docs/1-hygiene/2-additional-skills/quality/_SKILL.md](../docs/1-hygiene/2-additional-skills/quality/_SKILL.md)   |
| repos    | Coordinate a requested workflow across multiple repositories.                         | [docs/1-hygiene/2-additional-skills/repos/_SKILL.md](../docs/1-hygiene/2-additional-skills/repos/_SKILL.md)       |
| review   | Review Terra repository health or weekly contributor progress.                        | [docs/4-reporting/skills/review/SKILL.md](../docs/4-reporting/skills/review/SKILL.md)                             |
| security | Review source security policy and remediate dependency alerts.                        | [docs/1-hygiene/2-additional-skills/security/_SKILL.md](../docs/1-hygiene/2-additional-skills/security/_SKILL.md) |
| test     | Create, order, run, repair, and report Terra tests.                                   | [docs/3-testing/0-getting-started/test/SKILL.md](../docs/3-testing/0-getting-started/test/SKILL.md)               |

10 skills.
