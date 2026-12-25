---
title: "Repository file and script audit guide"
description: "Treat every file as a cost that must justify its existence."
---

Treat every file as a cost that must justify its existence. A file stays only when it has one identifiable owner, one active purpose, and one canonical location. When asked to run this skill, make the clear moves, merges, and deletions; do not stop at recommendations. Work read-only only when the user explicitly asks for a report.

## Rules

### Repository layout

For the Desktop `contracting/`, `personal/`, and `terra-symposium/` repositories, apply the shared layout rule and verify each tool's actual discovery behavior. Keep Git-owned files such as `.gitignore` at the root. Put substantive repository-wide tool settings in root `config/`; put package-owned settings in that package's `config/` directory. Keep application and package implementation in their source owners, never in `config/`. Retain root package/workspace/lockfile entry points and other exact-path files only when their owning tool requires those locations. A root `package.json` may be a small workspace adapter or a link when the package manager supports it. Update scripts and consumers when moving configuration.

#### Configuration placement is mandatory

During every structure audit, recursively inventory configuration by purpose, not by filename alone. Include hidden files, extension-based settings (`*.config.*`), `tsconfig*.json`, manifests consumed by tools, and settings in nested package boundaries. Inspect tool and editor discovery, package scripts, shell commands, CI, generated commands, docs, and repository skills to identify each real consumer.

The canonical path for repository-wide configuration is `config/<tool-or-purpose>/...` or a directly named file under `config/`. The canonical path for package-owned configuration is `<package>/config/<tool-or-purpose>/...` or a directly named file under that package's `config/`. This applies to files named `knip.json`, `playwright.config.*`, `tsconfig*.json`, `eslint.config.*`, `prettier.config.*`, `.prettierrc*`, `.prettierignore`, `postcss.config.*`, `tailwind.config.*`, framework configs, quality/test manifests, and environment-provider metadata. Keep one authoritative copy; do not keep duplicated policy in a root config and a `config/` file.

If a tool accepts an explicit config path, put the canonical file under the owning `config/` directory, pass that path in every supported command, and remove a root auto-discovery copy or symlink unless another verified consumer requires it. For example, use `config/knip.json` with `knip --config config/knip.json`; Knip's default search for a root `knip.json` does not justify retaining one when callers pass `--config`.

Keep a root or package-root config facade only when an inspected tool, language service, or editor requires that exact discovery path and has no supported explicit configuration path in the actual workflow. The facade must contain no independent settings: use a symlink, a thin import/extends, or the smallest framework-required launcher. Name the exact consumer and discovery rule in the repository's structure notes. Verify that ordinary commands consume the canonical file and that a fresh checkout can still use the required facade. Do not preserve a facade solely for hypothetical external commands or convenience.

Package manifests, lockfiles, workspace declarations, Git-owned files, and deployment or data-platform files with a verified exact-path contract are not moved just because they contain configuration. Record the tool and contract that require each such path. A file's `config` substring or location does not establish that it is an active configuration; inspect its format and callers before moving or deleting it.

Place generated application output and caches under `dist/`; package-local `dist/` is valid for published workspace packages whose exports require it. Put each build output in its existing named child, such as `dist/site/` or `dist/lib/`, and do not create sibling `*-dist` directories. A required root output path, such as `.astro` or `next-env.d.ts`, may be a tracked link into `dist/cache/`. Ensure supported build and development commands create the link target before the tool writes to it, including on a fresh checkout. Keep test source directories named `tests/` at each package boundary and test output under `tests/results/`. When `test/` and `tests/` coexist at one package boundary, merge owned test sources into `tests/`; inspect nested singular `test/` directories and move test cases or purpose-named support code into the nearest `tests/` tree.

For this Desktop repository family, inventory release metadata alongside structure: every repository should have a root `CHANGELOG.md` and a `.changeset/` configuration. Keep one canonical changelog and preserve existing release history. Configure Changesets against the verified release branch and actual versioned packages; a private workspace adapter is not automatically a versioned package. Do not invent past releases, package versions, or a publish workflow merely to fill a common file set.

### Source ownership

Apply this source tree as a rule, not a suggestion. Every source file must have exactly one semantic owner. A framework-mandated route or an explicitly declared package export may use a thin facade; neither is permission to keep implementation in the wrong folder.

- `src/app/` owns application bootstrapping and composition that is not a framework-owned route.

`src/lib/` owns non-visual domain logic, server services, adapters, presets, algorithms, and shared types. Put server-only modules under `src/lib/server/`; do not invent a parallel `src/server/` owner. Put the package API barrel in `src/lib/index.ts`.

`src/actions/` owns framework-native actions and request handlers only when the framework defines that source owner; ordinary services called by those handlers still belong in `src/lib/`.

- `src/components/` owns rendered UI; keep component domains below it, such as `src/components/ui/`.

`src/hooks/` owns reusable framework hooks. Keep a hook beside its sole owning component only when it is genuinely private to that component.

`src/styles/` owns authored stylesheets and design tokens. `src/assets/` owns imported images, fonts, and other source assets with their attribution.

`src/pages/` owns framework route entries only. Move importable private components, services, types, and assets out of route trees to their canonical owner even when the framework ignores their current filename as a route.

Framework routes stay at the exact path required by the framework. A public facade may remain in its named domain, but its implementation belongs to its source owner.

For Astro trees, inspect each `.astro` component alongside nearby `.tsx` components that render the same page or layout. Trace their imports, package exports, and real consumers. When a TSX file only forwards props or markup for Astro and has no independent React host contract, move its rendering and types into the `.astro` component, remove the TSX file, and update its callers, tests, and docs. A separate React component is justified only by an active non-Astro consumer or an explicitly supported React API; lack of hooks alone does not establish that the TSX file is redundant. Record that contract when retaining the pair.

Put a type beside its sole owner. Put cross-module types in `src/lib/types.ts`; do not create a second root `src/types.ts`.

- Tests mirror source ownership under the established test root. Update discovery when tests move.

A package root `src/index.ts` may remain only as a thin public facade to `src/lib/index.ts`; put its implementation under the owning folder. The same exception applies to a `src/<subpath>/index.ts` only when `package.json#exports` declares that exact public subpath and the file only re-exports canonical owners.

A `src/lib/` owner is mandatory as soon as a package has reusable non-visual implementation. Put color/hue algorithms, class-name helpers, presets, adapters, and cross-domain types there even when they began as convenient root files. The package root barrel exports library APIs only; it must not re-export UI or application modules.

Visual code has one owner: `src/components/<domain>/`. Do not keep parallel `src/ui/` and `src/components/ui/` implementations. A declared `./ui` package export may have a thin facade at `src/ui/index.ts`; its implementation remains under `src/components/`.

Do not leave repository-owned source or test modules in catchall basenames or folders (`misc`, `common`, `helpers`, `utils`, `utilities`), optionally prefixed with `_`, in any supported extension or directory. This prohibition applies at every depth, including `src/lib/`, script modules, and test support. Split mixed files into responsibility-named modules; moving or renaming a catchall intact does not fix ownership. Do not duplicate domains such as `src/ui/ui/`. A directory containing only a pass-through barrel has no ownership and must be merged away unless that exact path is a declared public subpath. Framework/tool exceptions must name the exact required path and rule.

Apply host source-ownership and catchall rules only to code maintained as part of the repository. A `vendor/<package>/` tree that is an exact lockfile dependency or a documented fork keeps that package's upstream layout, internal basenames, and relative imports. Preserve the upstream names when a documented patch or security fix depends on them; record the exact dependency and reason rather than renaming vendored internals to satisfy host conventions. Dependency trees and generated outputs are audited as artifacts, not as host application source.

Do not retain misplaced files merely to avoid editing references. Move each implementation to its owner, then update imports, exports, test discovery, package manifests, documentation, generated indexes, and consumers in the same change.

### Delete-first pruning

- Inventory every tracked file and relevant untracked or ignored artifact. Exclude `.git` internals and dependency trees from path-by-path review, but inspect their manifests and ignore rules. Preserve all existing user changes.
- Enumerate ignored and untracked generated output directories at every depth, including nested packages; cross-check ignore rules, framework/build output settings, package exports, test setup, and deploy commands. For each output, record its owner, regeneration command, consumers, and active process use. Ignore status does not exempt it from review. Delete the output when it is not actively consumed and every supported consumer regenerates it before use; keep it when an active process needs it or regeneration is not guaranteed.
- A stale report or cache is not retained merely because a config can read it. If the report is supplemental and its absence is valid, make the default consumer skip an absent file, then delete the stale output. If a consumer requires the artifact, wire its supported entry point to generate it before use. Do not leave build output produced during the audit unless a live process or current package consumer needs it.
- Put generated test results for every repository under `tests/results/`, with subfolders for distinct suites or artifacts. Keep test sources under the test tree and configuration with its owning test or at the repository config root, never in the generated output tree. When a runner defaults elsewhere, set its output directory explicitly. Migrate existing generated files without overwriting same-named results, and update scripts, CI, ignore rules, and docs so future runs use `tests/results/`.
- Treat source-authored diagrams as structured content when their source defines nodes, edges, or layout. During pruning or restructuring, inspect those declarations and preserve the relationships and branches they encode. Verify the rendered diagram still exposes the documented flow, including splits; do not replace a node diagram with a static image or collapse it to a single chain.
- Give every inventoried file one disposition: **keep**, **move**, **merge**, **delete**, or **blocked**. `keep` requires evidence of an active owner and correct location. “Might be useful” is not evidence.
- Delete reproducible residue by default: unreferenced `*.log` and `error.log`, generated framework caches such as `.astro/`, `*.tsbuildinfo`, and `.DS_Store`; generated build output directories such as `dist/`, a framework `outDir`, or custom names such as `site-dist/` when no active build, server, or deployment is consuming them and the owning command recreates them; and stale repository-owned temporary test directories. Before removing an output or temporary test directory, confirm no active process is using it and that its owning command recreates it. During repository pruning, migrate any needed custom `*-dist` output into its matching existing `dist/<name>/` child, update its generator and consumers, then remove the redundant sibling.
- Delete tracked reports, snapshots, and archives when no executable consumer, active test, published contract, or retention requirement uses them. Remove documentation inventories and generated indexes that point to deleted artifacts.
- Resolve local package archives by full repository-relative path, including direct and transitive `file:` entries in manifests and lockfiles. A matching basename in another `vendor/` directory is a different archive. Delete copies with no exact active path reference after checking scripts and documentation.
- Keep user-authored content, source fixtures, legal and attribution files, publication inputs, and vendor archives referenced by a manifest or lockfile. Handle SQL migration files under the script and migration rules below; age alone is not grounds for removal. Do not delete a file merely because it is ignored or large.
- Merge files only when they have the same owner and lifecycle. Preserve unique behavior and public contracts; remove duplicate implementations instead of adding compatibility chains.

### Script and migration audit

- Inventory `package.json` `scripts` and `bin` entries, shell/Node/Python scripts, SQL files, generators, one-off tools, hooks, and commands embedded in CI or deployment configuration. Record each entry's owner, exact invocation path, and lifecycle.
- Build the invocation graph before deleting anything. Follow package-script aliases, workspace commands, imports and child-process calls, `pre*`/`post*` lifecycle hooks, Git hooks, CI workflows, deployment/scheduler config, docs/runbooks, tool-specific discovery globs, and generated indexes. Check dynamic command construction where names or paths are assembled at runtime.
- Treat repository agent skills and playbooks (for example `docs/1-hygiene/2-additional-skills/**/SKILL.md`, `docs/4-reporting/1-review-workflows/**/SKILL.md`, or `.agents/skills/**/SKILL.md`) as executable operator workflows. Follow every script path, output-format fallback, and dynamically assembled command they describe or invoke; a call hidden in a skill is a real caller even when ordinary source import searches find none.
- Record each script's exact path, owner, caller/discovery mechanism, lifecycle, disposition, and evidence. For each migration also record the runner, ledger/checksum behavior, and baseline or replay role.
- A script's presence in a manifest or generated inventory does not prove that it is needed. Keep a script only when an executable caller, framework discovery rule, or documented operator/recovery role owns it. A hypothetical external caller is not evidence and does not block removal; only a verifiable supported contract does. If no owner exists after the full search, delete the script and its dead package alias, wrapper, docs, inventory, or generated reference.
- A test that imports a removed or missing symbol is not sufficient evidence to restore the implementation. Trace the behavior to current runtime callers or an explicit supported contract; if neither exists, remove or rewrite the stale test and its fixture along with the orphan.
- Audit every package manifest scripts and bin entry separately. Keep distinct developer and release tasks that the package actually supports, such as its required dev/build/test/check lifecycle. Delete pass-throughs, stale deployment names, one-off commands with no current role, and duplicate aliases. For commands with identical effective behavior, keep the name used by an executable in-repository caller. If documentation only mentions a redundant alias, update it to the canonical name and delete the alias unless the docs explicitly promise compatibility or a supported external interface. With no executable caller or explicit compatibility promise, keep one short canonical name and update examples. Do not preserve an alias merely because it is callable from a terminal.
- Treat source maps and exhaustive file inventories as path indexes, not proof of execution or ownership. They must be updated when a path is removed, but their generated listing alone cannot save an orphaned script.
- Do not retain scripts just because they are old, hand-written, or once useful. Delete a one-off migration, backfill, conversion, or repair script only when a ledger, baseline, runbook, or maintained result record proves its purpose completed and no replay, recovery, audit, fixture, or operator workflow consumes it. Age and filename are not completion evidence. Preserve an active rollback or disaster-recovery script only when its runbook or supported recovery path names it.
- Treat ordered SQL migrations as executable history. Identify the configured runner, discovery path and order, checksum/ledger behavior, baselines, and supported fresh-install/restore paths before disposition. Do not execute scripts, migrations, DDL, or database status commands that can mutate data or connect to a production database during this audit.
- Delete an unapplied migration only when repository evidence proves it was abandoned and no runner, application, fixture, deployment, or operator documentation references it. Delete superseded applied migrations only after a canonical squash/baseline replaces them and repository metadata proves supported targets are beyond the removed history. If the runner still expects a file/checksum/order, preserve it. If applied/baselined status cannot be established without an external database or an unsafe operation, mark it **blocked** and name the missing evidence.
- When removing migration history, update the runner manifest, canonical baseline, local fixtures, package scripts, docs, checksums, and generated inventories together. Never edit a ledger or checksum merely to conceal a deleted migration.

### Configuration minimum

- Keep at most one committed `config/.env.example` when manual environment setup needs a template. In a monorepo, group variables by app in that one file. Keep zero templates when a repository has no manual environment inputs or a managed provider is already the canonical setup.
- Move existing app-level examples into `config/.env.example`, merge their variable names and non-secret placeholders, then update every setup guide and script. Never copy real secret values into the template.
- Configure ignore rules to allow only `config/.env.example`; remove other example exceptions after consolidation.
- Never read, print, or delete ignored private `.env*` files, browser storage, or credentials. Inspect only paths and, when necessary, variable names. Preserve them as local user state.
- Keep provider project locators, deployment manifests, schemas, and tool configs separate when they have distinct readers. Do not combine different responsibilities just to lower the file count.
- For each tool and scope, retain one active configuration. Prove which duplicate is loaded from tool behavior, manifests, or direct references; update references and delete the obsolete file. Keep multiple lockfiles only for genuinely independent package roots with their own manifests.

## Workflow

1. Confirm the repository root, local instructions, branch, and working-tree status. Do not reset, commit, or overwrite existing changes.
2. Build a complete path inventory, including the source tree, configuration, generated artifacts, and relevant ignored files. Check import graphs, package exports, the script invocation graph, migration runner/ledger, globs, routes, tests, docs, publication manifests, and in-scope consumers. For every source-root file, record its semantic owner before judging whether its current path is acceptable. When comparing repositories, report variation across package and lockfile placement, source layout, docs, tests, hygiene tools, CI, hooks, editor settings, deployment, release metadata, and generated output. Distinguish tool-required or product-specific differences from inconsistent conventions. Inspect the working tree as well as the Git index so staged moves do not appear to be live duplicate paths. For generated build output, audit every repository for sibling `*-dist` directories and output paths outside its existing `dist/` tree; consolidate each into the matching canonical `dist/<name>/` directory, update its generators and references, and remove the redundant sibling after checking active consumers. For tests, find package boundaries where `test/` and `tests/` coexist, inspect nested `test/` directories, and merge test sources into the canonical `tests/` tree while updating every runner, config, documentation, and generated inventory.
3. Record exact dispositions and evidence. A deterministic ownership or pruning rule makes the corresponding move or deletion mandatory when implementation is requested. Use **blocked** only for a named live consumer, framework constraint, public contract, user-owned data, or unresolved retention rule.
4. Apply moves, merges, and deletions. Update all direct, dynamic, documented, and generated references in the same change. Preserve public import names with one explicit facade/export only when a current consumer needs it.
5. Search for old paths, script names, and config references. Run `git diff --check` and the requested narrow static validation. Do not run repository test suites or execute scripts/migrations unless the user asked for that verification.

## Completion

The task is complete only when:

Every inventoried file has an exact disposition and every unblocked move, merge, or deletion is applied.

Source ownership is canonical: reusable non-visual implementation is under `src/lib/`, visual implementation under `src/components/<domain>/`, and only framework-required files or declared thin package-export facades remain elsewhere. Each repository needing manual environment setup has one root template, and no unexplained duplicate or generated residue remains.

Every retained script has a caller or named operator/recovery role; every removed migration is proven abandoned or replaced by a supported baseline, and unresolved migration state is reported as blocked.

Imports, exports, scripts, routes, test discovery, docs, manifests, and consumers reference the final paths. Searches for removed paths return no live references.

Report exact moved, merged, and deleted paths; before/after structure; checks run; preserved working-tree state; and any blocked files with the evidence preventing removal. Never substitute a percentage for file dispositions.
