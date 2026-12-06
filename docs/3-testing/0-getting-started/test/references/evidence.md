# Test Representation

Use when a run must produce, inspect, or hand off workbook and PowerPoint evidence. Representation documents test evidence; it does not replace assertions or repairs.

## Run and update

1. Follow [`test/ordering`](../SKILL.md) for command, target, projects, workers, and scenario-specific viewports.
2. Run from the repository root and wait for tests and reporting to finish.
3. Maintain one current workbook and one current PowerPoint per repository:

```text
tests/results/report.xlsx
tests/results/report.pptx
```

Playwright's explicit `page.screenshot({ path })` bypasses the configured `screenshotsDirectory`. Capture into a temporary directory, embed selected images in the PowerPoint, then remove the captures and sidecars. Persist no loose images or metadata files in `tests/results/`.

4. Group workbook rows and slides by the owning test domain. Key each result by repository, domain, source-owned test, project, group, and viewport when the viewport changes the assertion.
5. A focused run replaces only matching identities; preserve unrelated rows and slides. Retire stale identities only within files/domains actually collected. Preserve selected retry values and avoid duplicate rows or slides for attempts. The schema does not retain per-attempt chronology.
6. Keep transient runner output under the repository's `tests/` tree, but outside `tests/results/`. In Standards, package JUnit is consumed and deleted by the aggregator. Stage browser captures temporarily, embed selected images in the deck, and clean staging files after report validation. Persist exactly `report.xlsx` and `report.pptx`; never create a sibling `results/`, timestamped report tree, image folder, JSON sidecar, or standalone run log.
   - Before each package suite, recreate its declared JUnit parent directories. An earlier suite or fixture can remove an empty `tests/results/` folder after stale-report cleanup; creating these directories only once before the aggregate run can make a later reporter fail with `ENOENT`. Keep cleanup after report ingestion, and verify the complete workspace runner rather than relying only on an isolated package test.
7. Record ref, target URL, command, projects, viewport names/dimensions, expected and executed test identities, retries, skips, and the two canonical artifact paths.

When adapting TAP or another textual runner protocol, test annotations as result states, not just title cleanup. TAP `# SKIP` and `# TODO` are skipped outcomes; exclude enclosing suite summaries, preserve failure diagnostics, and normalize missing durations. Do not use `\b` before punctuation such as `#`: a word boundary cannot match between the preceding space and `#`, because both are non-word characters. Prefer matching the protocol's actual delimiter and pin the behavior with reporter tests.

## Inspect evidence

**Workbook:** verify domain groups; one current row per test identity; matching expected and executed inventory; visible skips, retries, interruptions, timeouts, and setup failures; reviewed browser and terminal errors even on passed tests; valid image/link paths; and no secrets, tokens, cookies, or personal data. Confirm a focused run changed only its matching identities. Use spreadsheet tooling when native inspection is needed. A successful write is not proof of completeness.

**PowerPoint:** inspect every current domain/test slide at readable size, including passed tests and every selected breakpoint. A focused run replaces evidence only for identities it executed; unrelated domain slides remain. Record slide/test, viewport, dimensions, evidence, severity, affected contract, and whether each observation is confirmed, diagnostic, or needs source verification. Review clipping, overflow, wrapping, alignment, contrast, focus, density, hierarchy, navigation, modals, loading/empty/error states, and breakpoint changes. Open original images when a slide is too small. A passing behavior test with a required visual capture should have a slide that names the test and viewport and embeds the retained screenshot; a text-only domain summary does not satisfy visual evidence.

When assembling a deck from saved runs, inventory executed test IDs and viewport projects from the result records before reading image files. Follow the reporter's responsive format: group all captured viewpoints for one test on one slide, ordered by viewport width. Flag screenshot capture errors recorded in test attachments, reporter diagnostics, or logs even when another screenshot exists for that result. Keep test assertion failures separate from screenshot capture failures and empty captures. For unusually tall full-page images, show a readable top-of-page preview and retain the full source image in the inventory. Render and visually inspect a multi-viewport slide and a normal slide before handoff. Generate the deck from saved artifacts without rerunning Playwright; rerun only a specifically identified missing test and viewport when fresh evidence is required.

**Missing captures:** ordinary review slides label a missing image `SCREENSHOT MISSING`. Screenshot-only slides retain persisted capture records and render a neutral `CAPTURE UNAVAILABLE` placeholder when an image is missing or unreadable. In both modes, preserve the test result and diagnostic in the workbook; a placeholder records unavailable visual evidence and never means the visual check passed. The reporting tests cover missing paths and unreadable images.

Use explicit capture intent when choosing slides. Omit API, source-contract, and other logic-only tests whose automatic Playwright image is intentionally empty; keep their results in the workbook. Compare expected and executed test/viewpoint combinations from the scenario's declared selections; do not require catalog entries that the scenario did not select, and never label an unexecuted viewpoint as a screenshot failure.

Use the shared responsive catalog (`xs`, `sm`, `md`, `lg`, `xl`, `2xl`) as available viewport names, not as a required matrix. Select and execute only the scenario-specific sizes justified by its source rules and measured layout risk; keep any extra breakpoint probe under the same canonical report identity and domain, marked diagnostic. Put the Playwright test title and its describe context on each slide, and show measured seconds for each executed viewport; mark unavailable timings honestly. Create native PowerPoint sections for the tested domains so the slide navigator groups related tests.

## Handoff

Cross-check slides, workbook rows, Playwright output, attachments, and browser/terminal diagnostics. Missing artifacts, screenshots, unexplained rows/slides, or reporter exceptions are infrastructure findings. Keep one record per actionable screenshot; group root causes only after listing every affected test and viewport. Verify the repository contains only its maintained workbook, deck, internal merge state, and referenced screenshot support after merge; runner-owned transient files may also be present while a run or merge is active.

Report commands/refs/projects/workers/viewports; executed, passed, failed, skipped, retried, timed-out, and blocked counts; artifact paths; diagnostics on passed/failed tests; visual findings; cleanup/integrity; and unresolved blockers. Never call a partial inventory complete.
