# Test Representation

Use when a run must produce, inspect, or hand off workbook and PowerPoint evidence. Representation documents test evidence; it does not replace assertions or repairs.

## Run and preserve

1. Follow [`test/ordering`](../SKILL.md) for command, target, projects, workers, and viewport matrix.
2. Run from the repo root and wait for Playwright and the reporter to finish. Never overwrite prior runs or copy screenshots between runs.
3. Preserve the timestamped output:

```text
tests/results/visual/<timestamp>/report.xlsx
tests/results/visual/<timestamp>/report.pptx
tests/results/visual/<timestamp>/images/
```

4. Record ref, target URL, command, projects, viewport names/dimensions, test count, retries, skips, and exact artifact paths.

## Inspect evidence

**Workbook:** verify expected summary/project sheets; one complete row per executed test; matching requested and executed inventory; visible skips, retries, interruptions, timeouts, and setup failures; reviewed browser and terminal errors even on passed tests; valid image/link paths; and no secrets, tokens, cookies, or personal data. Use spreadsheet tooling when native inspection is needed. A successful write is not proof of completeness.

**PowerPoint:** inspect every slide at readable size, including passed tests and every selected breakpoint. Record slide/test, viewport, dimensions, evidence, severity, affected contract, and whether each observation is confirmed, diagnostic, or needs source verification. Review clipping, overflow, wrapping, alignment, contrast, focus, density, hierarchy, navigation, modals, loading/empty/error states, and breakpoint changes. Open original images when a slide is too small.

When assembling a deck from saved runs, inventory executed test IDs and viewport projects from the result records before reading image files. Follow the reporter's responsive format: group all captured viewpoints for one test on one slide, ordered by viewport width. Flag screenshot capture errors recorded in test attachments, reporter diagnostics, or logs even when another screenshot exists for that result. For each failed, missing, unreadable, or visually empty capture, show a neutral gray rectangle in its viewport cell, with the test, viewport, result, and brief diagnostic visible; do not substitute a screenshot from another test or run. Keep test assertion failures separate from screenshot capture failures and empty captures. For unusually tall full-page images, show a readable top-of-page preview and retain the full source image in the inventory. Render and visually inspect a multi-viewport slide, a normal slide, and each placeholder category before handoff. Generate the deck from saved artifacts without rerunning Playwright; rerun only a specifically identified missing test and viewport when fresh evidence is required.

Use explicit capture intent when choosing slides. Omit API, source-contract, and other logic-only tests whose automatic Playwright image is intentionally empty; keep their results in the workbook. Retain a visual test with a failed or missing capture and show its gray placeholder. If the report requests every configured viewpoint, compare the visual-test roster with the full catalog, capture missing test/viewpoint combinations before finalizing, and never label an unexecuted viewpoint as a screenshot failure.

Use one shared responsive catalog for the report: `xs`, `sm`, `md`, `lg`, `xl`, and `2xl` by default. Keep additional breakpoint probes in their own diagnostic results rather than silently changing the slide matrix for one suite. Put the Playwright test title and its describe context on each slide, and show measured seconds for each executed viewport; mark unavailable timings honestly. Create native PowerPoint sections for the tested domains so the slide navigator groups related tests.

## Handoff

Cross-check slides, workbook rows, Playwright output, attachments, and browser/terminal diagnostics. Missing artifacts, screenshots, unexplained rows/slides, or reporter exceptions are infrastructure findings. Keep one record per actionable screenshot; group root causes only after listing every affected test and viewport.

Report commands/refs/projects/workers/viewports; executed, passed, failed, skipped, retried, timed-out, and blocked counts; artifact paths; diagnostics on passed/failed tests; visual findings; cleanup/integrity; and unresolved blockers. Never call a partial inventory complete.
