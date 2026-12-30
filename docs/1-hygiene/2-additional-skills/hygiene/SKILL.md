---
name: hygiene
title: Hygiene
description: Review repository health, security, UI, source, browser, and workflow with Hygiene.
metadata:
  related-files:
    - config/hygiene.json
    - packages/hygiene/package.json
    - packages/hygiene/src/lib/runner.ts
    - packages/hygiene/tests/README.md
skill: true
---

# Hygiene

Use this skill for the shared Terra Hygiene package and repository maintenance. Start with the narrowest guide:

| Task                                                   | Guide                                                                              |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| Repository health, source review, security, or runtime | [Hygiene workflows](#repository-health-and-source-review)                          |
| Batch repository chat setup                            | [Included scripts](#included-scripts)                                              |
| Large repetitive single-repository sweeps              | [Lanes skill](/1-hygiene/2-additional-skills/lanes/)                               |
| Explicit Cloud execution                               | [Cloud workflows](#cloud-execution)                                                |
| Shared UI variants and caller cleanup                  | [UI standardization](#ui-standardization)                                          |
| Component-first source and stylesheet placement        | [Non-native Architecture](/1-hygiene/2-additional-skills/non-native-architecture/) |
| Command or build runtime                               | [Workflow efficiency](#workflow-efficiency)                                        |
| Compact source or generated output                     | [Compact skill](/1-hygiene/2-additional-skills/compact/)                           |
| Package updates                                        | [Package skill](/1-hygiene/2-additional-skills/package/_SKILL/)                    |
| Install and command failures                           | [Troubleshooting](#troubleshooting)                                                |

## Core rules

- **Inspect before acting.**
  - Read the requested checkout's `.agents` instructions, repository guidance, and configured commands; ignore stale sibling checkouts.
  - Record Git state and preserve existing work.
- **Make runs reproducible.**
  - Capture a read-only `--warn` baseline and selected-file inventory.
  - Save complete logs and exit codes; redact secrets.
- **Keep repairs scoped.**
  - Fix findings at their owning source and inspect every diff.
  - Change shared Hygiene rules only when the task authorizes package work.
- **Verify before reporting.**
  - Rerun affected checks, then the required repository gate.
  - Separate pre-existing failures from regressions and name unresolved blockers.
- **Respect publication boundaries.**
  - Do not commit or push merely because checks pass.
  - Publish only when authorized; push normally and verify the remote ref.
- **Clean up only run-created resources.**
  - Preserve logs and patches first.
  - Verify exact paths and refs; keep pre-existing branches and worktrees.

For multi-repository tasks, use the Repos skill, rediscover repositories under the requested scope, and work one repository at a time unless the workflow explicitly allows disjoint parallel work. The complete workflow below covers synchronization, isolated runs, automation review, cleanup, and reporting.

## Implementation standards

- Prefer the smallest strictly typed change; reuse canonical types, helpers, components, and package ownership.
- When authoring or compacting Terra Docs content, read the Docs Leaf and Blocks guidance and inspect the Nodes fixture and target host before writing presentation markup. Use the registered `<Nodes>` block for a real process flow, dependency, hand-off, or state transition; do not replace it with styled HTML, text arrows, or SVG. Follow the documented syntax for the file type: Markdown uses multiline JSON array attributes; MDX uses JavaScript array props for both `nodes` and `edges`, with each object on its own line. Do not put either array in a template string because Prettier cannot format its contents. Verify the host's component registration or Markdown parser, then inspect a rendered screenshot for labels, connections, and errors.
- Keep `@terra-symposium/hygiene` implementation in `packages/hygiene/src` and tests in `packages/hygiene/tests`.
- For authorized public API changes, verify runtime and TypeScript imports from a consumer, run package checks, and add a Changeset when publishable.
- For authored UI, inline behavior, or stylesheet moves, follow the [Non-native Architecture skill](/1-hygiene/2-additional-skills/non-native-architecture/) and run its package check before the full repository gate.
- For UI changes, run `hygiene ui-recommendations` and `hygiene mapped-form-fields` across the full touched UI source scope, then review all shared-component `className` callers in scope.
  - Consolidate sibling Terra Styling fields in one `MappedFormFields` array, retaining field behavior, accessibility names, layout, and specialized control props. Use a nearby `hygiene-ignore mapped-form-fields -- reason` only when keeping the sibling fields separate is required.
  - Prefer shared `variant`, size, and named props for styles the component owns.
  - Keep caller layout and deliberate overrides; inspect component code before removing classes.
- Keep comments, TSDoc, and semantic decisions agent-authored.
- Use `hygiene-ignore single-use` only for a specific declaration when inlining would change behavior or cross a documented API boundary.
  - Put the concrete reason beside that declaration and follow the installed Hygiene version's syntax.
  - Single-use analysis resolves named default-export functions imported into Astro under another local name. Treat a one-use React component as review-only; preserve its named declaration and component identity while applying safe value inlines and dead-code fixes elsewhere.
- For a separate full browser-test phase, finish the Hygiene sweep first, then follow the Test skill's complete Playwright procedure.
- For measured workflow improvements, use [workflow efficiency](#workflow-efficiency).

## Delegation and verification

Choose the lowest-cost capable model when delegating, and name it explicitly. Run the narrowest relevant check before the required gate. For package API changes, verify runtime import and TypeScript resolution from a consumer. Report commands, scope, exit codes, evidence, and remaining risks.

For a review spanning independent domains, assign disjoint paths and give each reviewer the shared contract, concrete acceptance criteria, and limits on runtime changes. Keep shared files with the coordinator; review each result against its implementation and integrate the changes before running affected checks. Skip delegation when setup would cost more than it saves. For large repetitive sweeps, use the Lanes skill to run domain goals concurrently, integrate each completed lane directly when authorized, and reconcile the final repository-wide gate.

## Included scripts

Use `scripts/create-hygiene-chats.mjs` to discover repositories and submit one Cloud task per repository. Pass `--dry-run` to inspect the batch first; `--root`, `--env`, `--skip`, and `--concurrency` scope or tune it.

Use `scripts/provision-hygiene-chats.mjs` to prepare repository-scoped Hygiene tasks. It does not commit or push by default. `--commit` opts into local commits; `--push` also publishes those commits. Use `--dry-run` to review the prompts and `--exclude-repo` to omit a repository.

## Repository health and source review

Choose a safe workflow for repository health, source readability, or behavior-preserving compaction. Preserve unrelated work, follow the owning repository's rules, and verify changes before reporting completion.

For rolling a released Terra package through Desktop consumers and restarting their existing local servers, use the `package` skill's update guidance.

| Reader task                                    | Start here                                                                         |
| ---------------------------------------------- | ---------------------------------------------------------------------------------- |
| Synchronize and run Hygiene safely             | [Safe run sequence](#synchronize-and-run-hygiene)                                  |
| Review builds, deployment, or GitHub findings  | Repository and environment health                                                  |
| Improve source structure, comments, or tests   | Source readability, comments, and documentation                                    |
| Extract conditional render bodies              | [Conditional render bodies](/1-hygiene/2-additional-skills/conditional-rendering/) |
| Review complete browser or runtime behavior    | Full browser and runtime issue review                                              |
| Remove redundant code or stale generated files | [Compact file workflow](/1-hygiene/2-additional-skills/compact/)                   |
| Standardize shared controls before a UI sweep  | [UI matrix process](#ui-standardization)                                           |

> **Caution: Preserve work and access boundaries**
>
> Inspection is the default. Keep existing local changes, and do not deploy, publish, change dependencies, or dismiss security alerts without authorization.

### Repository and environment health

Use for end-to-end build, deployment, and GitHub security health reviews. Read-only inspection is the default; deployment, dependency updates, and vulnerability dismissals require authorization.

### Baseline

1. Read repository guides, manifests, scripts, deployment config, and CI.
2. Record branch, status, runtime, remotes, workspaces, and deployment targets.
3. Preserve existing changes; use frozen-lockfile dependency checks.
4. Do not create developer `.env` files.
5. Run setup/security checks and separate old failures from regressions.

### Synchronize and run Hygiene

Use this sequence for write-capable repository work. Keep the original checkout and the isolated repair run distinguishable.

1. **Record the starting state**
   - Capture the origin URL, branch, HEAD, exact upstream, ahead/behind state, runtime versions, and complete staged/unstaged/untracked status.
   - Record worktrees, stashes, and existing branches. Read repository instructions, installed Hygiene guidance, scripts, configuration, and CI.
   - Inspect command write behavior before running it. Preserve existing work; discard it only when the user explicitly authorizes that scope.
   - Save a pre-run patch and the contents of already dirty or untracked files before a fixing run.
   - Compare those snapshots and the baseline inventory with the post-run tree so fixer changes are attributable and user edits remain intact.
2. **Synchronize checked-out work**
   - Fetch each checked-out branch's verified upstream, including branches in existing worktrees.
   - Fast-forward when there are no local-only commits.
   - If both sides have unique commits, integrate the upstream while preserving meaningful commits and their published identities.
   - Resolve only conflicts supported by the current architecture and history; run focused checks, push normally, and verify the remote ref.
   - For a missing upstream, inspect remote/default branches, pull-request refs and history, and patch-equivalent commits. Restore tracking only after confirming lineage.
   - Diagnose failed fetches or integrations and attempt safe recovery. Do not run Hygiene in an unsynchronized repository.
3. **Create an isolated repair run**
   - Use `origin/development` as the publication branch when it exists; otherwise verify and use the remote default branch.
   - Fetch that exact ref, then create a unique run-specific branch and worktree outside repository-discovery scope from its latest commit.
   - Pull fast-forward-only before write-capable inspection. Record the base commit and clean initial status.
   - Never reuse a pre-existing worktree. Remove only a run-created worktree and branch after preserving its patch and logs.
4. **Capture the baseline and run the gate**
   - Run the current Hygiene skill's read-only `--warn` baseline with the same command, scope, and arguments planned for the fixing run.
     - Save full findings and the selected-file inventory.
   - Run the required gate (`hygiene:all`, `verify`, or the repository's documented equivalent).
     - Add only the build, type, schema, security, and test checks required by the task and repository instructions.
   - Keep complete stdout, stderr, command, exit code, and duration outside the worktree. Redact secrets. A zero-exit `--warn` run can still contain findings.
5. **Classify, repair, and verify**
   - Classify each distinct baseline and gate finding, including findings fixed by automation or requiring no consumer edit.
   - Record the owning package, safe deterministic transformation, unsafe boundary, and remaining contextual judgment.
   - Change shared packages only when authorized. Add focused positive and unsafe-boundary coverage for an implemented rule; inspect fixer output and run the fixer twice.
   - Repair remaining findings at their owner with the smallest behavior-preserving change. Inspect every hunk and rerun the failing, affected, and required checks to completion.
   - Do not suppress findings, weaken checks, add stubs, or make unrelated dependency changes. Do not create an empty commit or push when there is no actionable finding.
6. **Publish only when authorized**
   - Fetch the target again before publishing. If it advanced, integrate it without discarding work, resolve only safe conflicts, and rerun affected checks.
   - Push a completed commit normally to the verified publication branch and confirm its remote ref. Never force-push or claim a rejected push succeeded.
7. **Clean up and report**
   - Preserve logs and any needed patch outside the worktree. Verify the exact run-created path and branch before removing them; confirm the directory is absent.
   - If normal worktree removal fails, preserve the patch and logs, retry only for that verified worktree, and report any remaining failure.
   - Verify the original checkout's status and worktrees after cleanup.
   - Report every repository, including blocked ones. Include:
     - Source, baseline, origin/upstream, and synchronization or conflicts.
     - Isolated base/worktree, exact commands and exits, findings/fixes, and diff review.
     - Commit/push status, cleanup, and any unresolved blocker.
   - Distinguish pre-existing failures from regressions. Leave any access-blocked remediation explicitly incomplete.

### Verify builds and deployment

1. Build each deployable workspace with the CI or Netlify command.
2. Record exit status and warnings; run required type and schema checks.
3. Confirm the Netlify site and matching commit before inspecting deploy state.
4. Reproduce install/configuration failures before editing application code.

> **Caution: Local and remote evidence differ**
>
> A local green build does not prove a remote deployment works. Keep Netlify secrets out of local files; use public configuration, mocks, or approved endpoints.

### Review GitHub findings

Confirm `gh auth status` and repository identity before retrieving findings. Never expose tokens.

| Finding         | Record or action                                                                           |
| --------------- | ------------------------------------------------------------------------------------------ |
| Dependabot      | Package, severity, dependency path, vulnerable/fixed range, impact, and smallest safe fix. |
| Code scanning   | Trace data flow; add a regression check where useful. Document accepted false positives.   |
| Secret scanning | Rotate or revoke through the owner first, remove exposure, and verify replacement.         |
| Workflow        | Record the failing run and affected repository scope.                                      |

Separate production, development, and transitive dependencies. Avoid blanket upgrades and do not suppress a finding only to get a green run.

### Repair and close

For each issue, identify its owner, make the smallest complete fix, and run the narrowest relevant proof. Inspect lockfile changes and avoid unrelated dependency churn.

When asked to apply deterministic Hygiene fixes, run the configured `hygiene:all` scope, then inspect every changed hunk. Normal runs may apply configured safe fixes; inspect that command's behavior first. Use `--warn` for read-only verification; it can exit zero while still reporting findings.

After an agent-authored repair, check whether repeated findings have a safe, deterministic transformation.

Add a shared rule only when examples and unsafe boundaries support it and the task authorizes package work. Keep comments, TSDoc, and documentation agent-authored.

Use `hygiene-ignore single-use -- <reason>` only on the specific declaration when inlining would change behavior or cross a documented API boundary. Follow the installed version's directive syntax; keep the concrete reason beside the declaration.

An authorized remediation ends only after the same checks pass with no actionable findings. If access or an external service prevents completion, state the exact blocker and leave the item incomplete.

| Report area             | Evidence                                   |
| ----------------------- | ------------------------------------------ |
| Build and setup         | Commands, scope, exit status, and warnings |
| Hygiene and types       | Findings, changes, and final check result  |
| Security and deployment | Provider evidence and unresolved gaps      |

Do not call an environment deployment-ready while required evidence is missing.

### Source readability, comments, and documentation

Use comments to preserve intent, contracts, boundaries, and trade-offs that names and code cannot show. Keep them accurate after refactoring; omit narration and filler.

For conditional JSX bodies inside a function's return, follow [Conditional render bodies](/1-hygiene/2-additional-skills/conditional-rendering/): define the conditional body as a subcomponent before the parent return and render that subcomponent from the return. Audit all render branches in the requested source scope, preserving their conditions, props, accessibility, and behavior.

### Review sequence

1. Read repository instructions, hygiene config, and neighboring files.
2. Map imports, types, helpers, APIs, side effects, tests, and repetition.
3. Reorganize without changing behavior or dependency order.
4. Review comments against implementation and callers.
5. Run formatting/maintenance and the narrowest relevant checks.

When a project provides a commenting practice page, read it before applying shared guidance. Use the repository's own `.agents` directory and disregard stale sibling checkouts.

### Structure and types

| Area            | Review rule                                                                                                    |
| --------------- | -------------------------------------------------------------------------------------------------------------- |
| Sections        | Use only populated sections and the repository's canonical markers; group imports by role.                     |
| File merges     | Collate matching sections, deduplicate imports and helpers, resolve collisions, and remove self-imports.       |
| Type registries | Group each exported declaration once by domain; sort sections, groups, and declarations alphabetically.        |
| Type reuse      | Reuse canonical types and shared variant contracts. Keep derived types only when they add a distinct contract. |
| Type imports    | Use static imports. Avoid dynamic `import()` type expressions in registries.                                   |
| Large modules   | Split distinct responsibilities, lifecycles, data shapes, side effects, or test contracts.                     |

For a large component or test, keep the flow in order: inputs, derived state, handlers, render/assertion phases, then deferred helpers. Add phase labels only at real boundaries.

Treat size as a signal, not the reason to split. Extract a unit when it has a distinct responsibility, lifecycle, data shape, side-effect boundary, or testable contract. Give it a clear name and small public surface; use phase comments to expose the remaining flow, not to justify keeping a unit that should be split.

### Function phase groups

Use uppercase `//` group labels inside functions when the body has distinct phases. These labels are function-local and may repeat across functions in one file; keep them separate from file-level section banners. Put a React component's hooks and local setup near the top, its effects in `// INIT`, event and data handlers in `// PROCESSING`, and its JSX return in `// RENDER`:

```tsx
function Panel() {
	// STATES
	const [open, setOpen] = useState(false);

	// CONFIG
	const title = open ? 'Details' : 'Summary';

	// INIT
	useEffect(() => {
		// Synchronize with an external source.
	}, []);

	// PROCESSING
	const toggle = () => setOpen(current => !current);

	// RENDER
	return <button onClick={toggle}>{title}</button>;
}
```

- Put all `useState` and other state hooks together under one `// STATES` label near the top of the component. Keep derived values and local constants there as well when they form one short setup block; add a separate `// CONFIG` label when the setup is substantial or serves a distinct purpose.
- Keep `useEffect` hooks together under `// INIT`, after state and configuration and before processing handlers where dependencies allow. Retain the established hook order and do not move hooks into module scope. When an effect depends on a callback, keep that callback before `// INIT` and label its actual role; do not move declarations across dependencies just to force a phase order.
- Group event handlers, transformations, and imperative work under `// PROCESSING` when that phase is substantial. Use `// CONFIG` for local options or derived setup that is distinct from state.
- Put `// RENDER` immediately before the component's render phase, including conditional early returns that decide what UI to show. Do not add a label to every nested callback return, JSX branch, or trivial one-phase helper.
- Use only labels that clarify a real boundary. Omit empty groups and do not add comments that merely restate the next statement.

Keep registration-time helpers above tests when evaluation order requires it; place runtime-only helpers after the final test section when repository conventions call for it.

### Type-definition files

Treat `types.ts` and `types.tsx` as designed registries, not append-only inventories.

- **Organize declarations**
  - Put every exported type, interface, enum, and type-bearing constant in exactly one specific group inside one section.
  - Use broad domain sections and coherent subdomain groups; avoid catch-all groups and declarations left between groups.
  - Sort sections, groups, and declarations alphabetically. Keep each group contiguous.
- **Format groups**
  - Keep one blank line around section and group markers; keep declarations in a group adjacent.
  - Keep TSDoc directly above its declaration. Remove empty sections, duplicate markers, orphaned comments, and stale source-order headings.
- **Reuse types**
  - Reuse the canonical shadcn color and variant matrix across primitives.
  - Avoid overlapping primitive unions and pass-through aliases; retain derived types only for a distinct contract or structural composition.
- **Import types statically**
  - Do not use dynamic import type expressions in registries; they can break editor syntax highlighting.
  - Use static or namespace imports for external types and direct references for declarations in the same file.

### Comments and TSDoc

Hygiene tools may find missing documentation, but a person must write it after reading the implementation and callers.

- **Cover the required API**
  - Document public functions, components, types, interfaces, enums, non-obvious helpers, and test structures as the repository's lint rules require.
  - For a type, explain the data it models, its use, or the invariant it preserves.
- **Describe contracts**
  - State the function's responsibility and intended outcome.
  - Describe parameters by role, source, constraints, or effects; keep meaningful tags in signature order.
  - Describe returns by contract, edge behavior, or downstream use when that information matters.
  - Include errors, side effects, lifecycle, authorization, and data flow when callers need them.
- **Keep documentation accurate**
  - Remove blank, generic, duplicated, orphaned, or stale tags.
  - For tests, document suite responsibility when its name is unclear; document a test only when its group and title leave the contract unclear.
  - Explain behavior and invariants, not test framework or fixture mechanics.

A blank generated tag is only a temporary placeholder. Never invent a contract from a name or signature.

Keep comments adjacent to the code they govern. Preserve prompt context, generated-source markers, legal notices, and product documentation unless their owning workflow says otherwise. Protect literal strings, templates, JSX text, regular expressions, and generated content from structural comment tooling.

Before finishing, check for duplicate fences, empty adjacent sections, orphaned labels, stale parameter names, misleading return descriptions, and comments that contradict tests. Reject filler such as “Result produced by this function”; each tag must explain the value's role, constraints, effects, or contract.

> **Tip: Use the smallest useful comment scope**
>
> Prefer one accurate local comment to a section heading or several paraphrases. Keep comments beside the code they govern.

### Test structure and render coverage

| Scope           | Purpose                                                  |
| --------------- | -------------------------------------------------------- |
| File fence      | Marks the test region, such as one `TESTS` section.      |
| Top-level suite | States the file's behavior contract.                     |
| Nested suite    | Isolates a distinct behavior, state, or setup boundary.  |
| Group comment   | Names adjacent cases that do not need a runner boundary. |
| Phase comment   | Marks a meaningful transition inside a long test.        |

- **Set the runner hierarchy**
  - Use one full-width `TESTS` fence for the file section; it is not a suite or test group.
  - Name the top-level `describe` or `test.describe` for the file's behavior contract.
  - Use nested suites for distinct behavior, state, setup, or runner-filter boundaries.
- **Group cases by behavior**
  - Use uppercase `// GROUP NAME` comments only for adjacent cases that do not need a runner boundary.
  - Put the group comment directly above its first test or scoped hook. Do not repeat a suite title or fence.
  - Keep cases in a group adjacent with no blank lines; put one blank line before the next group comment.
  - Prefer independent tests and isolated fixtures. Use serial execution only when tests truly share mutable state or depend on order.
- **Keep selection predictable**
  - Use stable, descriptive `describeGroup` names for Node groups; they remain normal `node:test` suites selected by `--test-name-pattern`.
  - Use Playwright's native `test.describe` hierarchy and `--grep`; do not add a second test-selection DSL.
  - Use data-driven registration when inputs share the same contract and assertions. Put each case label in its test title.
- **Place setup and helpers deliberately**
  - Put hooks at the narrowest suite that owns their prerequisites.
  - Order imports/configuration, registration-time fixtures and data, test sections, then runtime helpers.
  - Keep registration-time helpers above tests; runtime-only helpers may follow the final test section.
- **Comment the tested contract**
  - Add suite TSDoc only when the suite name does not explain its responsibility.
  - Add individual test TSDoc only when the group and test title do not make the scenario or invariant clear.
  - For long tests, use phase comments only at real boundaries such as evidence preparation, user action, persistence, or final assertion.
  - A short `input -> transformation -> observable assertion` note can clarify tested edges.
- **Cover rendered output**
  - Give every render function Playwright coverage that reaches and asserts its output in the declared project and relevant viewport.
  - Map each renderer to its test ID. One journey may cover several renderers if it asserts each result; duplicated assertions do not add coverage.
  - A source or unit assertion alone does not establish render coverage.
- **Retire test paths safely**
  - Keep tests in the canonical `tests/` root.
  - Before removing a legacy `test/` path, trace scripts, templates, generated files, and CI references.
  - Run the generator and confirm that it does not recreate the old directory.

See [Repository conventions](#source-conventions) for shared source and commenting practices.

### Prevent recurring manual fixes

After each Hygiene run, review every distinct finding class from the baseline and gate, including classes existing fixers already handle. Record:

- The owning package and whether automation covers the class.
- A safe deterministic transformation and its unsafe boundary.
- What still requires contextual judgment.

When package work is authorized and the transformation is repeatable, implement an idempotent fixer in its owning Hygiene workflow before hand-editing consumers.

Add focused positive and unsafe-boundary tests, run the fixer twice, and inspect each edit. Preserve literals, generated content, public contracts, and behavior. Keep comments and prose agent-authored.

### Full browser and runtime issue review

When a separate full browser-test phase is requested, finish the Hygiene sweep to green first. Then follow the Test skill's ordering and fixing procedures.

For any Playwright review, read the test skill, manifest, declared configs, and CI scripts.

Run each required configuration to completion, including safe opt-in suites; serialize tests that share mutable resources. Record commands, results, retries, skips, diagnostics, and artifact paths.

Keep logs outside temporary worktrees and redact secrets.

| Evidence           | Review                                                                                                                  |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| Test failure       | Compare intent with runtime behavior; add a regression only when existing coverage misses it.                           |
| Negative response  | Pass only when expected user-visible behavior and safe error handling are asserted.                                     |
| Test consolidation | Merge only matching setup, state, and observable contracts; preserve distinct roles, viewports, fixtures, and failures. |
| Visual artifact    | Confirm the capture is fresh, nonblank, and shows the intended page or component.                                       |
| Runtime report     | Verify local reporting with sanitized data; inspect production telemetry only when authorized.                          |

For each defect, record its route or flow, cause, release context, and current reproducibility.

Protect sensitive details, distinguish retired reports from live defects, and never suppress reporting or turn failures into silent fallbacks. A lower test count alone does not prove coverage was preserved.

### Behavior-preserving compaction

Use the [Compact skill](/1-hygiene/2-additional-skills/compact/) for wrapper, class, formatting, and generated-output cleanup.

## Cloud execution

Use this workflow only when the user requests Cloud execution or coordination. For local checks and repairs, use the [Hygiene skill](/1-hygiene/2-additional-skills/hygiene/_SKILL/).

| Before dispatch | Verify                                                    |
| --------------- | --------------------------------------------------------- |
| Repository      | Cloud remote and contents match the requested repository. |
| Environment     | The connected checkout and runtime are accessible.        |
| Branch          | It matches the user's requested target.                   |
| Task            | It covers one repository and preserves current work.      |

> **Caution: Local state does not prove Cloud state**
>
> A local checkout does not establish that Cloud has the same repository or branch. Verify Cloud identity before any write-capable task.

Before dispatch or resume, use Codex app task controls to confirm the four checks above. Fetch the connected Codex usage allowance before each run; `ordinaryUsageAllowed` permits dispatch. Record the usage API account ID for audit.

Report authentication, usage, and environment access failures separately. Never simulate Cloud execution in a local checkout.

Match the Cloud checkout to the requested repository by its remote and contents. Send one repository and its requested branch to each worker, with a link to this canonical Hygiene skill.

Prefer `gpt-6-luna` for Cloud work when available and suitable; otherwise choose the lowest-cost capable model and name it explicitly. Do not put credentials in task prompts or ask a worker to change network/security settings or approve dependency build scripts.

Monitor `pnpm run hygiene:all` through every repair pass. Preserve its full output, command, exit code, and duration.

For write-capable work, follow the [Hygiene skill](/1-hygiene/2-additional-skills/hygiene/_SKILL/) synchronization and fresh-worktree rules. Compare the initial snapshot with the final diff.

Follow the user's commit and push instructions. Report remaining findings and evidenced access blockers; do not mark them complete.

For multi-repository coordination, report each repository's environment, checkout, branch/base, command, duration, Hygiene result, commit/push status, blockers, and full log.

Use `PASS` only when the exact command exits zero and any requested push is verified.

## Source conventions

Use the current repository's `AGENTS.md`, documentation, and source as the authority. These shared practices are a starting point; do not impose conventions from another checkout when local guidance differs.

### Source structure

- Keep code concise, cohesive, and strictly typed.
  - Reuse established types and helpers.
  - Introduce an abstraction only after the same meaningful pattern appears in at least three places.
- Keep file structure, section markers, import groups, and formatting consistent with nearby maintained files and the repository's maintenance tool.
- Keep comments accurate and useful after implementation changes.
  - Explain intent, constraints, compatibility, trade-offs, or context that code and names cannot express.
- Use the smallest comment scope that explains the point: section, group, individual, inline, or TSDoc.
  - Prefer a short local comment over a section heading when it is enough.
- Treat comment text, TSDoc, and documentation prose as authored content. A formatter or fixer may report gaps but must not invent or rewrite the explanation.

| Comment scope | Use it for                                             |
| ------------- | ------------------------------------------------------ |
| Section       | A major file area such as imports or components.       |
| Group         | A contiguous block with one purpose.                   |
| Individual    | Intent or constraints for the next statement or block. |
| Inline        | A brief clarification for a non-obvious expression.    |
| TSDoc         | Tool-facing contracts for exported values and types.   |

### Repository-derived conventions

These rules came from the Standards Hygiene package and Terra Symposium Website. Use current repository guidance when it differs.

- **Source layout**
  - Use full-width section fences, uppercase group comments, and uppercase line labels.
  - Common sections are `IMPORTS`, `CONFIG`, `HELPERS`, and `COMPONENTS`; remove empty sections.
- **Imports and declarations**
  - Group imports as `API`, `COMPONENTS`, `DATA`, and `TYPES`.
  - Keep types, interfaces, enums, and constants under `CONFIG`; keep functions under `HELPERS`.
  - Leave other declarations in source order.
- **Maintenance**
  - Trim trailing whitespace and normalize spacing around markers.
  - Do not treat strings, templates, regexes, or JSX text as source layout.
  - A second maintenance run should make no changes.
- **Function documentation**
  - An agent writes and reconciles comments against the implementation and current signature.
  - Remove stale tags, keep parameter tags in signature order, and document return contracts when they matter.
- **Test selection and order**
  - Use `describeGroup` with `--test-name-pattern` for selectable Node groups; use Playwright's native `test.describe` and `--grep`.
  - Arrange imports/configuration, registration-time fixtures, test sections, then runtime helpers. Keep registration-time helpers above tests.
  - Keep data-driven cases under descriptive titles; runtime-only helpers may follow test sections.
- **Prompt and generated context**
  - Preserve intentional prompt context and generated-source guidance.
  - Do not apply generic comment cleanup to those owned regions.

When the Docs MCP is available, search its Development tree for the commenting-practices leaf and read that exact page. If it is unavailable, use repository evidence and do not invent page-specific rules.

### Tests and framework boundaries

- Follow the local test runner's suite and filtering conventions. Keep tests independent unless they share mutable state or have a real ordering requirement.
- Use data-driven cases when inputs exercise the same contract; separate scenarios with materially different expected behavior.
- Wrap asynchronous React event work so handlers still return `void`.
  - Prefer `event.currentTarget`, or narrow `event.target` before use.
  - Keep framework context typed at its entry point.
- Validate external input before it enters domain logic.
  - Use a resolved promise when an asynchronous API requires a promise but the operation has no asynchronous work.

For shared principles, see [Developer Practices](/1-hygiene/0-getting-started/ideology/). Then read the target repository's instructions and nearby source before applying these conventions.

## Troubleshooting

Use these checks when Hygiene cannot find its configuration, select files, or run an expected command.

| Problem | Resolution |
| --- | --- |
| `hygiene.json` was not found | From the repository root, the CLI loads `hygiene.json` first and falls back to `config/hygiene.json`. If the file is elsewhere, pass its path with `--config PATH`. |
| A check reports no selected files | Confirm `sourceRoots` and `extensions`. Changed-file mode only includes tracked changes and untracked files that are not ignored; use `--all` to select the complete configured source scope. |
| Lint says an ESLint flat config is required | Add a supported flat config file at `root` or under `configRoot` (for example, `eslint.config.mjs`) or set `enabledChecks.lint` to `false` until the repository has one. |
| A configured executable cannot be found | Install that tool in the consuming repository. A configured executable name first checks `<root>/node_modules/.bin`; a configured path containing a slash is used as provided. |
| The formatter changes a file unexpectedly | Re-run with `--warn` to review without source autofixes, then inspect the repository's Prettier configuration and the specific fixer that ran. |
| A command runs from the wrong directory | Set `root` to the repository root. Hygiene and recommendation commands run with `root` as their working directory and inherit the calling process environment. |
| A tool or command should not run in one mode | Use `--skip-commands` or `--skip-recommendations` for one run, or use `enabledChecks`, `enabledCommands`, or `enabledRecommendations` in configuration. |
| A local import is treated as unresolved | Add the internal path mapping to `aliases`, or add a narrow `externalPrefixes` entry for a genuinely external namespace. |
| Knip reports a framework entry point as unused | Review Knip's entry model first. Where supported, list stable framework-discovered exports under `frameworkEntryExports`; do not suppress unrelated findings. |
| TypeScript reports that JSX is disabled | Set effective `compilerOptions.jsx` (`react-jsx` for React) and run `tsc --noEmit -p tsconfig.json`.<br />Restart TypeScript if diagnostics stay stale. |
| A changed-file run fails outside a Git worktree | Run with `--all` or create a Git worktree so the CLI can determine the changed-file set. |

To inspect configured checks without applying source fixes, use the repository's local CLI and point it at the actual config:

```sh
pnpm exec hygiene hygiene --config config/hygiene.json --warn
```

See the [configuration reference](/1-hygiene/0-getting-started/get-started/) for every scope, tool, and policy field.

Use [CLI workflows](/1-hygiene/0-getting-started/get-started/) to choose a run mode.

## UI standardization

Use these numbered steps before compacting UI call sites. The shared matrix is a TypeScript component contract whose variants contain static Tailwind class recipes.

### 1. Inventory the current UI

### 1.1 Read definitions and consumers together

Inspect public types, variant definitions, component implementations, docs, and callers. Search for native controls, `variant` and `size` props, repeated class names, and the component that receives each class.

Record colors, treatments, sizes, aliases, states, and local geometry. Never infer equivalence from a class name alone.

### 1.2 Salesphere example

In the current Salesphere repo, `SubmitButton.tsx` defaults to `salesphere-primary-action` and owns pending behavior. `WinTodayAskDrawer.tsx` still uses a native submit button with `salesphere-button-signal` classes.

Prediction pages use an anchor with `salesphere-secondary-action`. Salesphere has no shared typed Button matrix or `class-variance-authority` dependency.

The two action implementations differ in contrast and interaction. Read their consumers before consolidating them.

Use `docs/design/SALESPHERE_VISUAL_LANGUAGE_V1.md` to map colors. Accent is the primary action; navy frames structure.

Keep surface, canvas, text, muted text, border, shell controls, and labeled status colors distinct. Do not turn structural navy into a generic secondary color.

### 2. Define one shared type vocabulary

All repos use the same public axes and names. Map each color to that repo's approved visual language. Use one type when two families allow the same choices; keep separate types only when their supported choices differ.

Terra's `astro/src/lib/types.tsx` supplies these axes and family variants:

```ts
type UiColor = 'primary' | 'secondary' | 'gray' | 'destructive';
type UiType = 'default' | 'outline' | 'ghost' | 'tonal' | 'saturated' | 'underline';
type UiSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

type ActionVariant = UiColor | `${UiColor}-${Exclude<UiType, 'default' | 'saturated'>}`;
type ControlVariant = UiColor | `${UiColor}-${Extract<UiType, 'outline' | 'ghost' | 'tonal'>}`;
type SurfaceVariant = UiColor | `${UiColor}-${Exclude<UiType, 'default' | 'underline'>}`;
```

| Family  | Supported treatment                                                                  |
| ------- | ------------------------------------------------------------------------------------ |
| Action  | Default, outline, ghost, tonal, and underline. Button links default to underline.    |
| Control | Default, outline, ghost, and tonal. Reuse for fields and toggles when choices match. |
| Surface | Adds saturated; excludes underline.                                                  |
| Card    | Defaults to tonal and does not expose a bare-color default.                          |

For action, control, and general surface variants, a bare color selects that family's default treatment.

Use all four shared colors and all five `UiSize` keys in each applicable family. Family grids define every supported color/treatment pair and exclude invalid combinations.

Buttons may keep action-only `icon` sizes. Keep success, warning, error, and info as semantic states, not colors. Aliases map to canonical variants at component boundaries.

### 3. Implement shared Tailwind variants in component code

### 3.1 Define the grids once

Keep each family's variant grid in the shared UI TypeScript module. Give every supported color/treatment cell a static Tailwind class recipe and type the grid so missing or unsupported cells are caught.

Do not construct Tailwind class fragments dynamically.

Terra's `astro/src/components/ui/variants.ts` uses `satisfies Record<UiColor, Record<...>>` for complete grids and exports functions such as `ACTION_VARIANTS`, `TOGGLE_VARIANTS`, `FORM_CONTROL_VARIANTS`, and `SURFACE_VARIANTS`.

The shared family type may be reused even where two families need separate recipes for different interaction behavior.

### 3.2 Make components consume the shared variants

In Terra's `astro/src/components/ui/button.tsx`, both `Button` and `ButtonLink` use:

```tsx
className={cn(ACTION_VARIANTS({ variant, size, className }))}
```

`Input`, `Select`, and `Textarea` consume the form-control family. `Card` combines the surface family with card-owned geometry.

Follow the same ownership: `Button`, `ButtonLink`, and `SubmitButton` share action variants; fields and toggles reuse `ControlVariant`; each component keeps its own behavior and geometry.

### 3.3 Salesphere target

Build the missing shared action component and variant function before migrating callers. Keep `SubmitButton`'s `useFormStatus` and pending label, but delegate the rendered control to `Button`:

```tsx
<Button type='submit' variant={variant} size={size} disabled={pending || disabled}>
	{pending ? <SalespherePendingLabel>{pendingText}</SalespherePendingLabel> : children}
</Button>
```

The matrix belongs in shared component code and uses Tailwind class recipes. Terra's `cva` pattern is an implementation example; do not add that dependency to Salesphere just for this work.

### 4. Migrate callers to variants

### 4.1 Replace native controls and presentation classes

Callers select the shared component, canonical `variant`, and `size` inline. A value such as `variant='primary-outline'` combines supported color and treatment axes.

Do not pass color, border, background, text, typography, or control dimensions through `className` when named props own them. Keep only layout or one-off geometry that the component does not own.

Salesphere's current `WinTodayAskDrawer.tsx` call:

```tsx
<button type='submit' className='salesphere-button-signal min-h-11 px-5 py-2.5 text-sm sm:col-span-2'>
	Add to today and reprioritise
</button>
```

After the shared API exists, migrate it to:

```tsx
<Button type='submit' variant='primary' size='lg' className='sm:col-span-2'>
	Add to today and reprioritise
</Button>
```

`lg` is a candidate to confirm against the new size map. The button owns its presentation; the caller retains only grid placement. Migrate prediction action links to `ButtonLink` with the closest valid secondary variant.

### 4.2 Remove duplicate and approximate classes

Search the receiving component before retaining each class. Delete caller duplicates; otherwise choose the closest valid semantic variant and remove the presentation classes it replaces, even if it is not pixel-identical.

Do not move long class lists into caller-side `styles` or `variants` maps. If the choice recurs, add a typed variant to the owning component family. Preserve layout, slots, and accessibility behavior.

### 4.3 Prefer semantic data maps for repeated content

When several rows, links, cards, or options have the same structure, define their labels, values, routes, and semantic variant keys as data and render the shared structure with `.map()`.

Keep genuinely different content explicit. The map should select component props such as `variant` or `size`, not carry utility-class recipes that duplicate the matrix.

### 5. Audit the matrix, then compact the rest

Before compacting, search every assigned area for native controls, private class maps, legacy names, repeated JSX, and caller presentation classes.

Confirm sibling components share the intended variant family and that types, grids, defaults, aliases, states, props, and docs agree. Update matrix docs with clear grouping; run checks only when requested.

Compact the remaining scope and repeat the repository-wide search.

For Salesphere, include consumers of `salesphere-button-signal`, `salesphere-primary-action`, `salesphere-secondary-action`, and `salesphere-input`, plus native `button`, `a`, `input`, `select`, and `textarea` call sites.

Keep the pending and route behavior in their wrapper components while replacing caller-level control presentation with shared variants.

## Workflow efficiency

Use this guide for measured audits of commands, builds, reports, and repository workflows. Separate observed costs from hypotheses. Rank recommendations by time saved, confidence, effort, and regression risk.

### Measure before proposing changes

1. Identify the command, package scope, runtime, and source state.
   - Read repository guidance and command scripts/config first.
   - Preserve existing work; use an isolated worktree for mutating commands.

2. Measure a reproducible baseline.
   - Record total and per-stage time, input counts, warnings, and errors.
   - Record concurrency and cold/warm state; repeat matched runs when practical and report run count and spread.
   - Distinguish stable gains from timing noise. Use shell timing or built-in reports; add instrumentation only when needed.
3. Trace each slow stage to its underlying work.
   - Check repeated launches, scans, parsing, network calls, serial dependencies, and oversized output.
   - Check CPU, memory, and I/O contention before increasing concurrency.
4. Keep the full result visible, including all checks, warnings, errors, and fallbacks.

If a command mutates source, inspect its fixes and Git status first. Prefer read-only/warn mode or a disposable worktree for measurement.

### Hygiene and source-analysis pipelines

Find repeated whole-repository passes. Reuse shared inventories and parse results within one run. Combine safe edits to one file into a single read/parse/write cycle. Preserve ordering when earlier fixes affect later detection.

For ESLint dead-code work, identify the rule that reports the finding. If only unused declarations matter, run that rule with resolved config. Use the full command unless focused config is proven equivalent.

Respect argument limits; batch by encoded size and escape file patterns. Reuse import inventories and type baselines while their inputs stay unchanged.

After safe edits, recheck changed files when dependency analysis is complete. Keep a full initial inventory when cross-file imports/exports matter. Build expensive indexes once and share them between fixers.

Invalidate them when relevant files or config change. Never reuse stale results across runs without reliable cache invalidation.

Prefer one measured sweep for compatible findings in a file. Keep checks separate when their semantics, config, order, or failure behavior differ.

### Reporting and parallel work

Model work as a dependency graph. Run independent checks concurrently when they do not compete for resources. Bound concurrency and compare wall time; more workers can be slower.

Delegate independent scopes when setup cost is justified. Give agents disjoint repos/packages or read-only audits and a shared measure plan.

Ask for command, scope, baseline, stage times, findings, evidence, and proposals. Never delegate overlapping edits in one checkout. Use isolated worktrees for parallel edits; consolidate once.

Preserve every worker's warnings and failures.

Fetch independent local/API sources concurrently when practical. Bound request concurrency and preserve per-source timing and failures.

Aggregate after all sources settle so failures do not erase successful results. Use local or authorized GitHub data when it can replace hosted CI. Respect access controls, API limits, and repository policy.

### Recommend and verify

For each recommendation, state its bottleneck, change, benefit, confidence, effort, and risk. Prioritize fewer scans and stable per-run reuse over speculative caching.

When asked to implement, change the smallest package boundary. Keep full diagnostics and safe fallbacks. Compare against the same baseline.

Report results in this shape:

| Command and scope | Baseline (runs, spread, inputs) | After (runs, spread, inputs)              | Findings and warnings                 |
| ----------------- | ------------------------------- | ----------------------------------------- | ------------------------------------- |
| Exact command     | Duration and input count        | Duration and input count, or not measured | Result counts, failures, and warnings |

Then list measured bottlenecks and ranked recommendations or changes. For each, state benefit, confidence, effort, and risk. Report material regressions and unmeasured assumptions.
