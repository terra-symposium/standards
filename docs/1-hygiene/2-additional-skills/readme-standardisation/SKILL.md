---
name: readme-standardisation
description: Write reader-focused repository, package, and folder READMEs.
metadata:
  related-files:
    - docs/1-developer/0-repository/1-root-files.md
    - docs/1-developer/5-agent-tooling/1-skill-authoring.md
---

# README standardisation

Use the [README template](https://github.com/Terra-Symposium/docs/blob/main/docs/1-developer/5-agent-tooling/3-readme/0-readme-template.md) as a starting point. Follow its standard section order where content applies; omit empty sections and keep folder-specific readmes concise. This skill covers repository, package, and folder READMEs.

## Workflow

Follow the reader's path from first question to successful next action.

1. Inspect the worktree and existing README.
2. Read project instructions and the sources behind README claims.
3. Identify the primary reader and their immediate task.
4. Draft around verified facts and the reader's workflow.
5. Review the README and run a relevant Markdown check.

Preserve unrelated edits. For a repository-wide change, inventory root, package, and folder READMEs before editing so their roles and links stay consistent.

### Verify claims

Check project instructions, manifests, scripts, workflows, environment examples, build settings, deployment configuration, and existing documentation. Trace commands, ownership, links, and behavior to current sources. Do not infer release or security claims from names alone.

## Write for the reader

For a repository-root README, use the checked-out repository's name as the title, matching its directory label and established capitalization (for example, `systems` becomes `# Systems`). For a package or folder README, use that package or folder's name. Do not substitute a product description or organization brand for the root repository name. Lead the Overview with a short prose opener that says what the project or package does and who it helps. Follow it with concise `Features` bullets when useful. Give every feature its own bullet and describe a distinct, user-visible capability; do not leave ellipses, combine unrelated capabilities, or use generic claims such as “easy to use.” Verify each feature against routes, components, package interfaces, configuration, or current documentation. `Limitations` is optional: add it only for a material constraint that changes what readers can safely or successfully do, such as a prototype that is demonstration-only. Keep setup requirements under Configuration, licensing under License, and implementation or deployment details in their relevant sections rather than presenting them as limitations. Keep a distinctive project voice where it fits, while making behavior and safety claims precise.

| README type       | Help the reader answer                                    |
| ----------------- | --------------------------------------------------------- |
| Repository        | What is this, and how do I start or contribute?           |
| Published package | How do I install it and use its public API or CLI?        |
| Folder            | What context or instructions are specific to this folder? |

For packages, verify runtime requirements, install commands, and examples against the published interface. Keep a folder README only when it adds local context or instructions.

### Choose useful sections

Include only sections that help the reader act or understand an important boundary. Common options include:

- Overview and getting started
- Usage and configuration
- Validation and contribution
- Deployment or release lifecycle
- Repository contents and documentation
- Security, limitations, and license

Group information by the reader's workflow. Put setup under Configuration, local validation and contribution steps under Development, and repository contents under Repo. Give Releases or Deployment a separate subsection when it has enough detail.

## Standard heading structure

Use this structure for repository and package READMEs. Include applicable sections and omit empty sections. Keep specialized folder readmes focused on local instructions while using this structure where it fits.

```md
# Repository name

## Overview

One sentence describing the project and its audience.

- **Features:**
  - One representative capability per bullet.

## Configuration

### Prerequisites

### Installation

### Usage

## Development

### Local servers

### Deployment

### Checks

### Contributing

## Repo

### Structure

### Documentation

## License
```

For repository-root READMEs, use `Repo` > `Structure` to map the main top-level directories to the responsibilities they actually own. Use a single `docs/` entry for documentation; do not enumerate its child folders, page topics, or page counts. Prefer a short entry per other directory and omit generated, vendor, or incidental folders. Do not use fragments that depend on a previous list item. Use the repository's real section label (for example, `Repo`).

Use `Documentation` to describe maintenance practice, not as a content index. State where authored guides live and how contributors keep them current. For a significant architectural choice, agents should add or update a concise, source-controlled decision record with context, rationale, trade-offs, and consequences, then link it from the relevant implementation or guide. This record is shared memory for future contributors and agents. Follow the repo's existing decision-record location; do not create competing logs or list individual documentation topics in the README.

### Section order and repetition

Keep the reader's path linear: `Overview`, `Configuration`, `Development`, `Repo`, then `License` when applicable. Put prerequisites, installation, and ordinary use under Configuration; local servers, checks, and contribution steps under Development; directory ownership and documentation practices under Repo. Avoid repeating facts across sections: summarize capabilities in Features and reserve Usage for instructions; put requirements in Prerequisites; describe each directory once in Structure; keep release and deployment facts in one lifecycle section; state licensing only under License; and keep README Documentation sections about practices rather than document inventories.

## Structure and voice

Use prose for explanations, bullets for independent facts, and numbered steps for ordered actions. Use a table only for stable lookups or real comparisons. Keep examples close to the concept they explain.

- Keep list items focused on one point.
- Keep each list item to 75 visible characters or fewer.
- Group lists longer than five items under useful categories.
- Do not use consecutive lists to disguise one long list.
- Keep tables concise and avoid repeating the same facts.

Keep deployment details together. Record the host, public URL, publish directory, build command, runtime, or secret requirements once where contributors need them. Separate public client settings from secrets.

For repositories with local web servers, give the root README a `Development` > `Local servers` section that lists every supported local app, docs, preview, and interactive test-harness server. Put each start command in its own one-command `sh` block so an editor's Run action starts only that server. For Zed projects, add a workspace `.zed/tasks.json` task tagged `bash-script` that runs the selected fenced block. Add the task in each repository too when it may be opened as its own Zed project. Zed's default Bash runnable can otherwise try to execute the README file instead of the block. Keep installation and build commands in separate blocks. Configure browser-based servers to open their actual local page on startup; name the local URL or port and any setup prerequisite. Do not invent a web server for command-line-only projects; state when none exists.

The root README is the repository entry point. Do not add a `docs/README.md` that only links back to the root or repeats its navigation. Before removing an existing index, check whether the Docs site, links, or tooling rely on it; move useful content and update references first.

Keep shared setup in the root README and package-specific setup beside the package. Link to canonical guides for long procedures, API references, assessment material, and detailed data or licensing policies. Preserve essential warnings when readers could otherwise misuse the project.

## Review

Check spelling, commands, paths, URLs, versions, environment variables, license claims, and local links against current sources. For every README in scope, verify relative links resolve from that README's directory, including filenames with spaces and fragments where supported. For external links, check the exact target URL; distinguish a failed request, authentication wall, or robots block from a missing page, and correct only confirmed stale targets. For each public demo or deployment link, inspect the owning host configuration and verify the exact live route resolves to the intended app; a working domain root or HTTP success alone does not prove a nested route works. Check moved applications against the destination site's current route manifest and homepage/project links. When a project is featured on another site but its demo is not mounted there, link to the featured project and label any separate live demo with its actual host. Remove placeholders, empty or duplicate sections, and stale content. Run the repository's relevant Markdown or documentation check when available.

The optional [README audit](https://github.com/Terra-Symposium/docs/blob/main/docs/1-developer/5-agent-tooling/3-readme/scripts/audit_readmes.py) checks mechanical errors only. It checks local target paths, placeholders, headings, and fenced code blocks. It does not validate link fragments or external URLs, or judge completeness, accuracy, tone, or section order.
