/**
 * packages/reporting/tests/reporting.test.mjs
 * Checks reporting package data assembly and output contracts.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  aggregateWorkspaceResults,
  mergeResults,
  parseJUnit,
  prepareWorkspaceResults,
  runnerDiagnostic,
} from "../scripts/workspace-results.mjs";

/*//////////////////////////////////////////////////
REGEX
//////////////////////////////////////////////////*/

const PPT_SLIDES_SLIDE2_XML_REGEX = /ppt\/slides\/slide2\.xml/;
/**
 * Creates a fresh global matcher for picture elements in exported slide XML.
 *
 * @return Global matcher for exported `p:pic` elements.
 */
const P_PIC_G_REGEX = () => /<p:pic>/g;
const CURR_RUN_REGEX = /CURRENT RUN/;
const HISTORICAL_CAPTURE_REGEX = /HISTORICAL CAPTURE/;
const INCOMPLETE_RUN_REGEX = /INCOMPLETE RUN/;
const PPT_SLIDES_SLIDE4_XML_REGEX = /ppt\/slides\/slide4\.xml/;

// ARTIFACT CONTENT MATCHERS
const POWERPOINT_EXCEL_TERRA_REGEX = /PowerPoint|Excel|Terra/;
const TEST_EVIDENCE_REPORTER_REGEX = /Test evidence reporter/;
const LOAD_TIMING_SUMMARY_REGEX = /Load timing summary/;

// PROCESS HELPER AND REPORTING PACKAGE API
const execFileAsync = promisify(execFile);
const { diagnosticCount, normVisualStatus, orderedFiles, statusCounts } =
  await import("@terra-symposium/reporting/core");
const {
  parseDiagnostics,
  stripAnsi,
  default: ProgressReporter,
} = await import("@terra-symposium/reporting/playwright");
const {
  baseVisualProjectName,
  projectViewportName,
  resVisualViewports,
  viewportSizeLabel,
  visualProjectName,
  withResponsivePlaywright,
} = await import("@terra-symposium/reporting/viewports");
const {
  DEFAULT_LOAD_BUDGET,
  gradeLoad,
  gradeLoadMeasurement,
  normLoadTestingCfg,
  readLoadTestingCfg,
  timeLoadOp,
} = await import("@terra-symposium/reporting/load-testing");
const { mergeSpreadsheets, readWorkspaceState, writeSpreadsheet } =
  await import("@terra-symposium/reporting/spreadsheet");
const {
  readScreenshotCapturesFromDir,
  writeScreenshotSlideshow,
  writeScreenshotSlideshowFromDirs,
  writeScreenshotSlideshowFromDir,
  writeSlideshow,
} = await import("@terra-symposium/reporting/slideshow");

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

/**
 * Creates a complete passing result fixture and applies scenario-specific field overrides.
 *
 * @param overrides Result fields that differ from the shared passing baseline.
 *
 * @return A normalized result object suitable for writer and aggregation tests.
 */
const result = (overrides = {}) => ({
  browserErrors: "",
  duration: 10,
  error: "",
  file: "example.spec.ts",
  groups: "Example",
  project: "root-example",
  retry: 0,
  screenshot: "",
  status: "passed",
  terminalErrors: "",
  title: "renders the example",
  visual: "No visual surface",
  viewport: "xl",
  viewportSize: "1280×720",
  ...overrides,
});

// @terra-test-id standards.reporting.workspace.runner-diagnostic
test("workspace runner diagnostics preserve the reported exit code", () => {
  assert.deepEqual(runnerDiagnostic(["--runner-exit=7"]), [
    "Workspace test runner exited with code 7.",
  ]);
  assert.deepEqual(runnerDiagnostic(["--runner-exit=0"]), [
    "Workspace test runner exited with code 0.",
  ]);
  assert.deepEqual(runnerDiagnostic(["--other=value"]), []);
});

/**
 * Writes a small image with visible contrast for evidence assertions.
 *
 * @param sharp Sharp image factory loaded by the test.
 * @param file Destination image path.
 *
 * @return Promise that resolves when the image is written.
 */
const writeVariedScreenshot = async (sharp, file) =>
  sharp({
    create: {
      width: 24,
      height: 16,
      channels: 3,
      background: { r: 60, g: 100, b: 140 },
    },
  })
    .composite([
      {
        input: Buffer.from(
          '<svg width="24" height="16"><rect width="12" height="16" fill="#ffffff"/></svg>',
        ),
      },
    ])
    .png()
    .toFile(file);

const latestRunDir = async (root) => {
  const dirs = (await fs.readdir(root, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory() && /^\d{4}-/u.test(entry.name))
    .map((entry) => entry.name)
    .sort();
  return path.join(root, dirs.at(-1));
};

/*//////////////////////////////////////////////////
TESTS
//////////////////////////////////////////////////*/

// RESULT NORMALIZATION AND VIEWPORT IDENTITY
// @terra-test-id standards.reporting.viewport-contracts
test("normalizes result summaries and viewport project names", () => {
  const vals = [
    result(),
    result({ status: "failed" }),
    result({ status: "interrupted", file: "other.spec.ts" }),
  ];
  assert.deepEqual(statusCounts(vals), {
    passed: 1,
    failed: 1,
    timedOut: 0,
    skipped: 0,
    interrupted: 1,
  });
  assert.equal(diagnosticCount("one\ntwo"), 2);
  assert.equal(normVisualStatus("unknown"), "failed");
  assert.equal(stripAnsi("\u001b[31merror\u001b[0m"), "error");
  assert.deepEqual(
    parseDiagnostics(
      JSON.stringify([
        { level: "error", message: "Broken request", url: "http://localhost" },
      ]),
    ),
    ["error: Broken request (http://localhost)"],
  );
  assert.deepEqual(
    orderedFiles({
      featureFiles: ["example.spec.ts"],
      projects: [],
      results: vals,
      runDiagnostics: [],
    }),
    ["example.spec.ts", "other.spec.ts"],
  );
  assert.equal(
    visualProjectName("root-example", { name: "xs", width: 390, height: 844 }, [
      { name: "xs", width: 390, height: 844 },
      { name: "xl", width: 1280, height: 720 },
    ]),
    "root-example-xs",
  );
  assert.deepEqual(resVisualViewports("phone,desktop,phone"), [
    { name: "xs", width: 390, height: 844 },
    { name: "xl", width: 1280, height: 720 },
  ]);
  assert.throws(
    () => resVisualViewports("unknown"),
    /Unknown PW_VIEWPORTS value/,
  );
  assert.equal(viewportSizeLabel("unknown"), "1280×720");
  const customCatalog = {
    mobile: { width: 390, height: 844 },
    "interaction-mobile": { width: 375, height: 812 },
    desktop: { width: 1440, height: 900 },
  };
  assert.equal(
    projectViewportName(
      "salesphere-interactions-interaction-mobile",
      customCatalog,
    ),
    "interaction-mobile",
  );
  assert.equal(
    baseVisualProjectName(
      "salesphere-interactions-interaction-mobile",
      customCatalog,
    ),
    "salesphere-interactions",
  );
  assert.deepEqual(resVisualViewports("phone,desktop", customCatalog), [
    { name: "mobile", width: 390, height: 844 },
    { name: "desktop", width: 1440, height: 900 },
  ]);
});

// PLAYWRIGHT FIXTURES AND PROJECT CONFIGURATION
test("captures page navigation for tests that do not destructure the load fixture", async () => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "reporting-load-fixture-"),
  );
  // hygiene-ignore single-use -- Keep the browser spec fixture path distinct from its generated report artifacts.
  const specFile = path.join(root, "navigation.spec.mjs");
  const cfgFile = path.join(root, "playwright.config.mjs");
  const reportFile = path.join(root, "playwright-report.json");
  await fs.writeFile(
    specFile,
    `import { visualTest as test } from ${JSON.stringify(new URL("../dist/lib/playwright.js", import.meta.url).href)};\ntest('captures a keyed screenshot', async ({ page, visuals }) => { await page.goto('data:text/html,<title>loaded</title>'); await visuals.capture('/example'); });\n`,
  );
  await fs.writeFile(
    cfgFile,
    `export default { testDir: ${JSON.stringify(root)}, outputDir: ${JSON.stringify(path.join(root, "output"))}, reporter: [['json', { outputFile: ${JSON.stringify(reportFile)} }]], projects: [{ name: 'chromium', use: { browserName: 'chromium' } }] };\n`,
  );
  try {
    try {
      await execFileAsync(
        "pnpm",
        [
          "--filter",
          "@terra-symposium/reporting",
          "exec",
          "playwright",
          "test",
          "--config",
          cfgFile,
        ],
        {
          cwd: path.resolve(
            path.dirname(new URL(import.meta.url).pathname),
            "../../..",
          ),
          timeout: 60000,
        },
      );
    } catch (err) {
      // hygiene-ignore single-use -- Capture subprocess failure details before building the test error message.
      const details =
        err instanceof Error && "stderr" in err
          ? `\nstdout: ${String(err.stdout || "")}\nstderr: ${String(err.stderr || "")}`
          : "";
      throw new Error(
        `${err instanceof Error ? err.message : String(err)}${details}`,
        { cause: err },
      );
    }
    const results = JSON.parse(
      await fs.readFile(reportFile, "utf8"),
    ).suites.flatMap((s) =>
      s.specs.flatMap((s) => s.tests.flatMap((e) => e.results)),
    );
    const attachment = results
      .flatMap((r) => r.attachments)
      .find((e) => e.name === "load-testing");
    assert.ok(
      attachment,
      "the automatic fixture should attach load measurements",
    );
    const payload = JSON.parse(
      Buffer.from(attachment.body, "base64").toString("utf8"),
    );
    assert.ok(
      payload.measurements.some((m) => m.kind === "page" && m.durationMs > 0),
      JSON.stringify(payload),
    );
    const capturesAttachment = results
      .flatMap((r) => r.attachments)
      .find((e) => e.name === "visual-captures");
    assert.ok(
      capturesAttachment,
      "the visual fixture should attach capture metadata",
    );
    const captures = JSON.parse(
      Buffer.from(capturesAttachment.body, "base64").toString("utf8"),
    );
    assert.equal(captures.length, 1);
    assert.equal(captures[0].key, "/example");
    const screenshot = results
      .flatMap((r) => r.attachments)
      .find((e) => e.name === captures[0].attachmentName);
    assert.equal(screenshot.contentType, "image/jpeg");
    assert.ok((await fs.stat(screenshot.path)).size > 0);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("omits uniform screenshots while retaining the passing result and a diagnostic", async () => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "reporting-uniform-screenshot-"),
  );
  try {
    const { default: sharp } = await import("sharp");
    const screenshot = path.join(root, "blank.png");
    await sharp({
      create: {
        width: 24,
        height: 16,
        channels: 3,
        background: { r: 255, g: 255, b: 255 },
      },
    })
      .png()
      .toFile(screenshot);
    const reporter = new ProgressReporter({
      outputRoot: path.join(root, "visual"),
      loadTesting: { enabled: false },
    });
    const selectedTest = {
      id: "uniform-screenshot",
      location: { file: path.join(root, "tests", "contract.spec.ts") },
      title: "checks source ownership",
      titlePath: () => ["contract.spec.ts", "checks source ownership"],
      parent: { project: () => ({ name: "root-astro" }) },
    };
    reporter.onBegin({}, { allTests: () => [selectedTest] });
    reporter.onTestEnd(selectedTest, {
      attachments: [
        { name: "screenshot", contentType: "image/png", path: screenshot },
      ],
      duration: 5,
      error: undefined,
      retry: 0,
      status: "passed",
    });
    await reporter.onEnd();
    assert.equal(reporter.results[0].status, "passed");
    assert.equal(reporter.results[0].screenshot, "");
    assert.equal(reporter.results[0].visual, "Uniform screenshot omitted");
    assert.match(
      reporter.runDiagnostics.join("\n"),
      /Uniform screenshot omitted for root-astro/,
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

// @terra-test-id standards.reporting.responsive-expansion
test("expands regular Playwright projects and preserves single-run setup/capture projects", () => {
  const orig = process.env.PW_VIEWPORTS;
  delete process.env.PW_VIEWPORTS;
  // hygiene-ignore single-use -- Keep the default viewport inventory named for responsive-report assertions.
  const defaultViewports = resVisualViewports();
  assert.deepEqual(
    defaultViewports.map(({ name: n }) => n),
    ["xs", "sm", "md", "lg", "xl", "2xl"],
  );
  if (orig === undefined) delete process.env.PW_VIEWPORTS;
  else process.env.PW_VIEWPORTS = orig;
  const cfg = withResponsivePlaywright(
    {
      reporter: ["list", ["@terra-symposium/reporting/playwright", {}]],
      projects: [
        {
          name: "browser",
          testMatch: "**/*.spec.ts",
          use: { baseURL: "http://localhost" },
        },
        { name: "auth-setup", testMatch: "**/*.setup.ts" },
        {
          name: "app",
          dependencies: ["auth-setup"],
          testMatch: "**/app.spec.ts",
        },
        { name: "manual-capture", testMatch: "**/capture.ts" },
      ],
    },
    { singleRunProjects: ["manual-capture"] },
  );
  assert.deepEqual(
    cfg.projects.map(({ name: n }) => n),
    [
      "browser-xs",
      "browser-sm",
      "browser-md",
      "browser-lg",
      "browser-xl",
      "browser-2xl",
      "auth-setup",
      "app-xs",
      "app-sm",
      "app-md",
      "app-lg",
      "app-xl",
      "app-2xl",
      "manual-capture",
    ],
  );
  assert.equal(
    cfg.outputDir,
    path.join(process.cwd(), "tests/.staging/playwright-output"),
  );
  assert.deepEqual(cfg.use.screenshot, {
    mode: "on",
    fullPage: true,
    caret: "initial",
  });
  assert.deepEqual(
    cfg.projects.find(({ name: n }) => n === "app-xs").dependencies,
    ["auth-setup"],
  );
  assert.equal(
    cfg.projects.find(({ name: n }) => n === "browser-xs").use.viewport.width,
    390,
  );
  assert.ok(
    cfg.reporter.some(
      (r) =>
        Array.isArray(r) && r[0] === "@terra-symposium/reporting/playwright",
    ),
  );
  assert.ok(cfg.reporter.includes("list"));
  assert.equal(
    cfg.reporter.filter(
      (r) =>
        Array.isArray(r) && r[0] === "@terra-symposium/reporting/playwright",
    ).length,
    1,
  );
  assert.ok(
    cfg.build.external.some((entry) => /[\\/]dist[\\/]\*\*$/u.test(entry)),
  );
  // hygiene-ignore single-use -- Keep the screenshot-only configuration distinct from the default browser projects.
  const screenshotsOnly = withResponsivePlaywright(
    { projects: [{ name: "browser" }] },
    { screenshotOnlySlideshow: true },
  );
  assert.equal(
    screenshotsOnly.reporter.find(
      (r) =>
        Array.isArray(r) && r[0] === "@terra-symposium/reporting/playwright",
    )[1].screenshotOnlySlideshow,
    true,
  );
  process.env.PW_VIEWPORTS = "md,xl";
  assert.deepEqual(
    resVisualViewports().map(({ name: n }) => n),
    ["md", "xl"],
  );
  const focused = withResponsivePlaywright({ projects: [{ name: "browser" }] });
  assert.deepEqual(
    focused.projects.map(({ name: n }) => n),
    ["browser-md", "browser-xl"],
  );
  assert.equal(focused.metadata.terraLoadTestingEnabled, true);
  assert.equal(
    focused.reporter.find(
      (r) =>
        Array.isArray(r) && r[0] === "@terra-symposium/reporting/playwright",
    )[1].screenshotOnlySlideshow,
    true,
  );
  if (orig === undefined) delete process.env.PW_VIEWPORTS;
  else process.env.PW_VIEWPORTS = orig;
});

test('collects only declared viewport scenarios and passes custom dimensions to reporting', () => {
	const viewportCatalog = { compact: { width: 767, height: 900 }, expanded: { width: 768, height: 900 } };
	const cfg = withResponsivePlaywright({ projects: [{ name: 'dashboard', testMatch: '**/dashboard.spec.ts' }] }, { viewportPolicy: 'declared', viewportCatalog, loadTesting: { enabled: false } });
	assert.deepEqual(
		cfg.projects.map(({ name: n }) => n),
		['dashboard-compact', 'dashboard-expanded'],
	);
	assert.match('@viewport:compact', cfg.projects[0].grep);
	assert.doesNotMatch('@viewport:expanded', cfg.projects[0].grep);
	assert.deepEqual(cfg.reporter.find(e => Array.isArray(e) && e[0] === '@terra-symposium/reporting/playwright')[1].viewportCatalog, viewportCatalog);
	const filtered = withResponsivePlaywright({ projects: [{ name: 'dashboard', grep: /@sanity-studio/u }] }, { viewportPolicy: 'declared', viewportCatalog });
	assert.match('@sanity-studio @viewport:compact', filtered.projects[0].grep);
	assert.doesNotMatch('@sanity-studio @viewport:expanded', filtered.projects[0].grep);
});

// SCREENSHOT RUN COLLECTION AND AGGREGATION
// @terra-test-id standards.reporting.canonical-partial-runs
test("canonical Playwright reports merge partial runs and persist only the workbook and deck", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "reporting-canonical-"));
  const testsRoot = path.join(root, "tests");
  const outputRoot = path.join(testsRoot, "results");
  try {
    const { default: sharp } = await import("sharp");
    const screenshot = path.join(root, "source.png");
    await writeVariedScreenshot(sharp, screenshot);
    const run = async (file, title, status) => {
      const reporter = new ProgressReporter({
        outputRoot,
        loadTesting: { enabled: false },
      });
      const selectedTest = {
        id: `${file}-${title}`,
        location: { file: path.join(testsRoot, file) },
        title,
        titlePath: () => [file, title],
        parent: { project: () => ({ name: "browser-mobile" }) },
      };
      reporter.onBegin({}, { allTests: () => [selectedTest] });
      reporter.onTestEnd(selectedTest, {
        attachments: [
          { name: "screenshot", contentType: "image/png", path: screenshot },
        ],
        duration: 5,
        error: status === "failed" ? { message: "expected failure" } : undefined,
        retry: 0,
        status,
      });
      assert.equal(await reporter.onEnd(), undefined);
      assert.deepEqual((await fs.readdir(outputRoot)).sort(), [
        "report.pptx",
        "report.xlsx",
      ]);
    };

    await run("domain-a.spec.ts", "keeps domain A", "passed");
    await run("domain-b.spec.ts", "keeps domain B", "passed");
    await run("domain-a.spec.ts", "keeps domain A", "failed");

    const state = await readWorkspaceState(path.join(outputRoot, "report.xlsx"));
    assert.equal(state.results.length, 2);
    assert.equal(
      state.results.find((result) => result.file === "domain-a.spec.ts").status,
      "failed",
    );
    assert.equal(
      state.results.find((result) => result.file === "domain-b.spec.ts").status,
      "passed",
    );
    assert.equal(Object.keys(state.screenshotData).length, 2);
    assert.equal(state.captures.length, 2);
    const { stdout: deckListing } = await execFileAsync("unzip", [
      "-l",
      path.join(outputRoot, "report.pptx"),
    ]);
    assert.match(deckListing, /ppt\/slides\/slide2\.xml/u);
    const stageRoot = path.join(testsRoot, ".staging");
    const stageEntries = await fs.readdir(stageRoot, { recursive: true });
    for (const entry of stageEntries) {
      assert.equal(
        await fs.stat(path.join(stageRoot, entry)).then((item) => item.isFile()),
        false,
        `temporary reporting file remains: ${entry}`,
      );
    }
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("rebuilds the default screenshot deck from accumulated captures", async () => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "reporting-capture-folder-"),
  );
  try {
    const { default: sharp } = await import("sharp");
    const screenshot = path.join(root, "source.png");
    await writeVariedScreenshot(sharp, screenshot);
    const outputRoot = path.join(root, "visual");
    const testCase = {
      id: "result-screenshot",
      location: { file: path.join(root, "tests", "responsive.spec.ts") },
      title: "renders the page",
      titlePath: () => ["responsive.spec.ts", "renders the page"],
      parent: { project: () => ({ name: "browser-mobile" }) },
    };
    const run = async (projectName, retry = 0) => {
      const reporter = new ProgressReporter({
        outputRoot,
        loadTesting: { enabled: false },
      });
      const selectedTest = {
        ...testCase,
        parent: { project: () => ({ name: projectName }) },
      };
      reporter.onBegin({}, { allTests: () => [selectedTest] });
      reporter.onTestEnd(selectedTest, {
        attachments: [
          { name: "screenshot", contentType: "image/png", path: screenshot },
        ],
        duration: 5,
        error: undefined,
        retry,
        status: "passed",
      });
      assert.equal(await reporter.onEnd(), undefined);
    };
    await run("browser-mobile", 2);
    await run("browser-xl");
    await run("browser-mobile");
    const evidenceDir = path.join(outputRoot, "screenshots");
    const entries = await fs.readdir(evidenceDir);
    assert.equal(entries.filter((n) => n.endsWith(".png")).length, 2);
    assert.equal(
      entries.filter(
        (n) => n.endsWith(".json") && n !== ".terra-playwright-run.json",
      ).length,
      2,
    );
    const persisted = readScreenshotCapturesFromDir(evidenceDir);
    const currRun = JSON.parse(
      await fs.readFile(
        path.join(evidenceDir, ".terra-playwright-run.json"),
        "utf8",
      ),
    );
    assert.equal(currRun.collectionFinished, true);
    assert.equal(currRun.expectedTestCount, 1);
    assert.equal(currRun.completedTestCount, 1);
    assert.deepEqual(
      persisted.map(({ viewport: v, historical: h }) => [v, h]).sort(),
      [
        ["xl", true],
        ["xs", false],
      ],
    );
    assert.equal(
      persisted.find(({ viewport: v }) => v === "xs").retry,
      0,
      "a fresh run replaces a previous run even when its retry number is lower",
    );
    await fs.writeFile(path.join(evidenceDir, "interrupted-write.json"), "{");
    const rebuilt = path.join(root, "rebuilt.pptx");
    await writeScreenshotSlideshowFromDir(evidenceDir, rebuilt);
    const { stdout: archive } = await execFileAsync("unzip", ["-l", rebuilt]);
    assert.match(archive, PPT_SLIDES_SLIDE2_XML_REGEX);
    const { stdout: currSlide } = await execFileAsync("unzip", [
      "-p",
      rebuilt,
      "ppt/slides/slide1.xml",
    ]);
    const { stdout: historicalSlide } = await execFileAsync("unzip", [
      "-p",
      rebuilt,
      "ppt/slides/slide2.xml",
    ]);
    assert.equal((currSlide.match(P_PIC_G_REGEX()) || []).length, 1);
    assert.equal((historicalSlide.match(P_PIC_G_REGEX()) || []).length, 1);
    assert.match(`${currSlide}${historicalSlide}`, CURR_RUN_REGEX);
    assert.match(`${currSlide}${historicalSlide}`, HISTORICAL_CAPTURE_REGEX);
    const interruptedReporter = new ProgressReporter({
      outputRoot,
      loadTesting: { enabled: false },
    });
    interruptedReporter.onBegin({}, { allTests: () => [testCase] });
    // hygiene-ignore single-use -- Keep the interrupted test-case object identity for the reporter event sequence.
    const interruptedTest = {
      ...testCase,
      parent: { project: () => ({ name: "browser-mobile" }) },
    };
    interruptedReporter.onTestEnd(interruptedTest, {
      attachments: [
        { name: "screenshot", contentType: "image/png", path: screenshot },
      ],
      duration: 5,
      error: undefined,
      retry: 0,
      status: "passed",
    });
    // hygiene-ignore single-use -- Read the interrupted run record before inspecting its archived slides.
    const interruptedRun = JSON.parse(
      await fs.readFile(
        path.join(evidenceDir, ".terra-playwright-run.json"),
        "utf8",
      ),
    );
    assert.equal(interruptedRun.collectionFinished, false);
    const interruptedCaptures = readScreenshotCapturesFromDir(evidenceDir);
    assert.ok(
      interruptedCaptures.some(({ incomplete: i }) => i),
      JSON.stringify(
        interruptedCaptures.map(
          ({
            group: g,
            viewport: v,
            runId: r,
            historical: h,
            incomplete: i,
          }) => ({
            group: g,
            viewport: v,
            runId: r,
            historical: h,
            incomplete: i,
          }),
        ),
      ),
    );
    const interruptedDeck = path.join(root, "interrupted-rebuilt.pptx");
    await writeScreenshotSlideshowFromDir(evidenceDir, interruptedDeck);
    const { stdout: interruptedArchive } = await execFileAsync("unzip", [
      "-Z1",
      interruptedDeck,
    ]);
    // hygiene-ignore single-use -- Keep interrupted slide paths named while checking presentation archive contents.
    const interruptedSlidePaths = interruptedArchive
      .split("\n")
      .filter((f) => /^ppt\/slides\/slide\d+\.xml$/u.test(f));
    const interruptedSlides = await Promise.all(
      interruptedSlidePaths.map(
        async (f) =>
          (await execFileAsync("unzip", ["-p", interruptedDeck, f])).stdout,
      ),
    );
    assert.match(interruptedSlides.join(""), INCOMPLETE_RUN_REGEX);
    assert.doesNotMatch(interruptedSlides.join(""), CURR_RUN_REGEX);
    const legacyDir = path.join(root, "legacy-screenshots");
    await fs.mkdir(legacyDir, { recursive: true });
    await fs.copyFile(screenshot, path.join(legacyDir, "legacy.png"));
    await fs.writeFile(
      path.join(legacyDir, "legacy.json"),
      JSON.stringify({
        group: "legacy",
        key: "test-result",
        title: "legacy capture",
        viewport: "mobile",
        viewportSize: "390×844",
        screenshot: "legacy.png",
      }),
    );
    const legacyDeck = path.join(root, "legacy-rebuilt.pptx");
    await writeScreenshotSlideshowFromDir(legacyDir, legacyDeck);
    const { stdout: legacySlide } = await execFileAsync("unzip", [
      "-p",
      legacyDeck,
      "ppt/slides/slide1.xml",
    ]);
    assert.equal((legacySlide.match(P_PIC_G_REGEX()) || []).length, 1);
    assert.match(legacySlide, HISTORICAL_CAPTURE_REGEX);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

// @terra-test-id standards.reporting.spreadsheet.aggregate
test("builds aggregate artifacts from repository screenshot folders and report workbooks", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "reporting-aggregate-"));
  try {
    const { default: sharp } = await import("sharp");
    const { default: ExcelJS } = await import("exceljs");
    const screenshot = path.join(root, "source.png");
    await writeVariedScreenshot(sharp, screenshot);
    const repos = ["Website", "Salesphere"];
    const screenshotSrcs = [];
    const spreadsheetSrcs = [];
    for (const repo of repos) {
      const dir = path.join(root, repo.toLowerCase(), "screenshots");
      await fs.mkdir(dir, { recursive: true });
      const runId = `${repo.toLowerCase()}-run`;
      await fs.copyFile(screenshot, path.join(dir, "capture.png"));
      await fs.writeFile(
        path.join(dir, "capture.json"),
        JSON.stringify({
          group: "shared-scenario",
          key: "step-one",
          title: "creates a record",
          viewport: "xl",
          viewportSize: "1280×720",
          screenshot: "capture.png",
          runId,
        }),
      );
      await fs.writeFile(
        path.join(dir, ".terra-playwright-run.json"),
        JSON.stringify({ runId }),
      );
      screenshotSrcs.push({ label: repo, directory: dir, runId });
      const report = path.join(root, `${repo.toLowerCase()}.xlsx`);
      await writeSpreadsheet(report, {
        featureFiles: ["shared.spec.ts"],
        projects: [
          { name: "root-public", configuredFiles: ["shared.spec.ts"] },
        ],
        results: [
          result({
            file: "shared.spec.ts",
            project: "root-public",
            screenshot,
            title: `${repo} creates a record`,
          }),
        ],
        runDiagnostics: [`${repo} diagnostic`],
      });
      spreadsheetSrcs.push({ label: repo, file: report });
    }
    const presentation = path.join(root, "all-repositories.pptx");
    await writeScreenshotSlideshowFromDirs(presentation, screenshotSrcs, {
      title: "All repository screenshots",
    });
    const { stdout: deckArchive } = await execFileAsync("unzip", [
      "-l",
      presentation,
    ]);
    assert.match(deckArchive, PPT_SLIDES_SLIDE2_XML_REGEX);
    const { stdout: firstSlide } = await execFileAsync("unzip", [
      "-p",
      presentation,
      "ppt/slides/slide1.xml",
    ]);
    const { stdout: secondSlide } = await execFileAsync("unzip", [
      "-p",
      presentation,
      "ppt/slides/slide2.xml",
    ]);
    assert.match(`${firstSlide}${secondSlide}`, /Website/);
    assert.match(`${firstSlide}${secondSlide}`, /Salesphere/);
    const combinedSpreadsheet = path.join(root, "all-repositories.xlsx");
    await mergeSpreadsheets(combinedSpreadsheet, spreadsheetSrcs);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(combinedSpreadsheet);
    const summary = workbook.getWorksheet("All tests");
    assert.deepEqual(
      [summary.getCell("A2").value, summary.getCell("B2").value],
      ["Website", "shared.spec.ts"],
    );
    assert.deepEqual(
      [summary.getCell("A3").value, summary.getCell("B3").value],
      ["Salesphere", "shared.spec.ts"],
    );
    assert.equal(summary.getCell("C2").value, 1);
    assert.equal(summary.getCell("C3").value, 1);
    assert.ok(workbook.getWorksheet("Website shared.spec.ts"));
    assert.ok(workbook.getWorksheet("Salesphere shared.spec.ts"));
    assert.equal(workbook.model.media.length, 2);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("writes one slide per current capture when a run ID is supplied", async () => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "reporting-current-run-"),
  );
  try {
    const { default: sharp } = await import("sharp");
    const evidenceDir = path.join(root, "screenshots");
    await fs.mkdir(evidenceDir, { recursive: true });
    await sharp({
      create: {
        width: 24,
        height: 16,
        channels: 3,
        background: { r: 60, g: 100, b: 140 },
      },
    })
      .png()
      .toFile(path.join(evidenceDir, "capture.png"));
    const runId = "current-run";
    for (let index = 0; index < 65; index++) {
      await fs.writeFile(
        path.join(evidenceDir, `capture-${index}.json`),
        JSON.stringify({
          group: `case-${index}\u0000test-result`,
          key: "test-result",
          title: `case ${index}`,
          viewport: "xl",
          viewportSize: "1280×720",
          screenshot: "capture.png",
          runId,
        }),
      );
    }
    for (const [name, capture] of [
      [
        "retired-run",
        {
          group: "retired-run\u0000test-result",
          viewport: "xl",
          runId: "historical-run",
        },
      ],
      [
        "retired-test",
        { group: "retired-test\u0000test-result", viewport: "xl", runId },
      ],
      [
        "retired-viewport",
        { group: "case-0\u0000test-result", viewport: "mobile", runId },
      ],
    ]) {
      await fs.writeFile(
        path.join(evidenceDir, `${name}.json`),
        JSON.stringify({
          key: "test-result",
          title: name,
          viewportSize: capture.viewport === "mobile" ? "390×844" : "1280×720",
          screenshot: "capture.png",
          ...capture,
        }),
      );
    }
    await fs.writeFile(
      path.join(evidenceDir, ".terra-playwright-run.json"),
      JSON.stringify({
        runId,
        startedAt: new Date().toISOString(),
        expectedTestCount: 65,
        completedTestCount: 65,
        collectionFinished: true,
        expectedCaptureGroups: Array.from({ length: 65 }, (_, i) => ({
          group: `case-${i}`,
          viewports: ["xl"],
        })),
      }),
    );
    const captures = readScreenshotCapturesFromDir(evidenceDir);
    assert.equal(captures.filter(({ historical: h }) => !h).length, 65);
    assert.equal(captures.filter(({ historical: h }) => h).length, 3);
    const currDeck = path.join(root, "current.pptx");
    await writeScreenshotSlideshowFromDir(evidenceDir, currDeck, {
      currentRunId: runId,
    });
    const { stdout: currArchive } = await execFileAsync("unzip", [
      "-l",
      currDeck,
    ]);
    assert.match(currArchive, /ppt\/slides\/slide65\.xml/);
    assert.doesNotMatch(currArchive, /ppt\/slides\/slide66\.xml/);
    const { stdout: currSlide } = await execFileAsync("unzip", [
      "-p",
      currDeck,
      "ppt/slides/slide1.xml",
    ]);
    assert.match(currSlide, CURR_RUN_REGEX);
    const accumulatedDeck = path.join(root, "accumulated.pptx");
    await writeScreenshotSlideshowFromDir(evidenceDir, accumulatedDeck);
    const { stdout: accumulatedArchive } = await execFileAsync("unzip", [
      "-l",
      accumulatedDeck,
    ]);
    assert.match(accumulatedArchive, /ppt\/slides\/slide68\.xml/);
    const { stdout: historicalSlide } = await execFileAsync("unzip", [
      "-p",
      accumulatedDeck,
      "ppt/slides/slide2.xml",
    ]);
    assert.match(historicalSlide, HISTORICAL_CAPTURE_REGEX);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("aggregates shared screenshot runs across viewport subprocesses and restarts", async () => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "reporting-matrix-run-"),
  );
  const runId = `matrix-${path.basename(root)}`;
  try {
    const { default: sharp } = await import("sharp");
    const screenshot = path.join(root, "source.png");
    await writeVariedScreenshot(sharp, screenshot);
    const outputRoot = path.join(root, "visual");
    const evidenceDir = path.join(outputRoot, "screenshots");
    const latestArtifacts = async () =>
      fs.readdir(await latestRunDir(outputRoot));
    const makeTest = (id, viewport) => ({
      id,
      location: { file: path.join(root, "tests", "responsive.spec.ts") },
      title: `renders ${viewport}`,
      titlePath: () => ["responsive.spec.ts", `renders ${viewport}`],
      parent: { project: () => ({ name: `browser-${viewport}` }) },
    });
    // hygiene-ignore single-use -- Keep the reporter program fixture text separate from the command that executes it.
    const reporterProgram = `
			import ProgressReporter from '@terra-symposium/reporting/playwright';
			const reporter = new ProgressReporter({ outputRoot: process.env.OUTPUT_ROOT, loadTesting: { enabled: false } });
			const selectedTest = {
				id: process.env.TEST_ID,
				location: { file: 'tests/responsive.spec.ts' },
				title: 'renders ' + process.env.VIEWPORT,
				titlePath: () => ['responsive.spec.ts', 'renders ' + process.env.VIEWPORT],
				parent: { project: () => ({ name: 'browser-' + process.env.VIEWPORT }) },
			};
			reporter.onBegin({}, { allTests: () => [selectedTest] });
			if (process.env.COMPLETE_TEST === '1') reporter.onTestEnd(selectedTest, {
				attachments: [{ name: 'screenshot', contentType: 'image/png', path: process.env.SCREENSHOT }],
				duration: 5,
				error: undefined,
				retry: 0,
				status: 'passed',
			});
			await reporter.onEnd();
		`;
    const runProcess = async (
      selectedTest,
      { completed = true, finalize = false, selectedRunId = runId } = {},
    ) => {
      await execFileAsync(
        process.execPath,
        ["--input-type=module", "-e", reporterProgram],
        {
          cwd: process.cwd(),
          env: {
            ...process.env,
            TERRA_SCREENSHOT_RUN_ID: selectedRunId,
            TERRA_SCREENSHOT_RUN_FINALIZE: finalize ? "1" : "0",
            OUTPUT_ROOT: outputRoot,
            SCREENSHOT: screenshot,
            TEST_ID: selectedTest.id,
            VIEWPORT: selectedTest.parent
              .project()
              .name.slice("browser-".length),
            COMPLETE_TEST: completed ? "1" : "0",
          },
        },
      );
    };
    const mobile = makeTest("mobile-test-id", "mobile");
    const desktop = makeTest("desktop-test-id", "xl");
    await runProcess(mobile);
    let marker = JSON.parse(
      await fs.readFile(
        path.join(evidenceDir, ".terra-playwright-run.json"),
        "utf8",
      ),
    );
    assert.deepEqual(
      [
        marker.expectedTestCount,
        marker.completedTestCount,
        marker.collectionFinished,
      ],
      [1, 1, false],
    );
    assert.ok((await latestArtifacts()).includes("report.xlsx"));
    assert.ok(
      !(await latestArtifacts()).includes("report.pptx"),
      "intermediate viewport process does not build a deck",
    );

    // The desktop subprocess starts but is interrupted. It must add its expected ID without replacing the mobile result.
    await runProcess(desktop, { completed: false });
    marker = JSON.parse(
      await fs.readFile(
        path.join(evidenceDir, ".terra-playwright-run.json"),
        "utf8",
      ),
    );
    assert.deepEqual(
      [
        marker.expectedTestCount,
        marker.completedTestCount,
        marker.collectionFinished,
      ],
      [2, 1, false],
    );
    assert.deepEqual(marker.expectedTestIds, [
      "desktop-test-id",
      "mobile-test-id",
    ]);
    assert.deepEqual(marker.completedTestIds, ["mobile-test-id"]);
    assert.equal(
      readScreenshotCapturesFromDir(evidenceDir).length,
      1,
      "the partial folder still rebuilds from its completed capture",
    );

    // Restarting the same viewport under the same logical ID completes the matrix without recounting prior tests.
    await runProcess(desktop, { finalize: true });
    marker = JSON.parse(
      await fs.readFile(
        path.join(evidenceDir, ".terra-playwright-run.json"),
        "utf8",
      ),
    );
    assert.deepEqual(
      [
        marker.expectedTestCount,
        marker.completedTestCount,
        marker.collectionFinished,
      ],
      [2, 2, true],
    );
    assert.ok((await latestArtifacts()).includes("report.xlsx"));
    assert.ok(
      (await latestArtifacts()).includes("report.pptx"),
      "final viewport process builds the accumulated deck",
    );
    // hygiene-ignore single-use -- Keep screenshot capture metadata named while asserting its routes and files.
    const captures = readScreenshotCapturesFromDir(evidenceDir);
    assert.deepEqual(
      captures
        .map(({ viewport: v, runId: c, historical: h }) => [v, c, h])
        .sort(),
      [
        ["xl", runId, false],
        ["xs", runId, false],
      ],
    );

    // Repeating an already counted subsection is idempotent for expected/executed totals.
    await runProcess(mobile, { finalize: true });
    marker = JSON.parse(
      await fs.readFile(
        path.join(evidenceDir, ".terra-playwright-run.json"),
        "utf8",
      ),
    );
    assert.deepEqual(
      [
        marker.expectedTestCount,
        marker.completedTestCount,
        marker.collectionFinished,
      ],
      [2, 2, true],
    );

    // A later subset run updates its current capture while preserving the other viewport's slide.
    // hygiene-ignore single-use -- Keep the subset run identifier stable across artifact paths and report assertions.
    const subsetRunId = `subset-${path.basename(root)}`;
    await runProcess(mobile, { finalize: true, selectedRunId: subsetRunId });
    // hygiene-ignore single-use -- Read subset artifacts before inspecting the generated run directories.
    const subsetArtifacts = await latestArtifacts();
    assert.ok(subsetArtifacts.includes("report.pptx"));
    const subsetDeck = path.join(await latestRunDir(outputRoot), "report.pptx");
    const { stdout: subsetArchive } = await execFileAsync("unzip", [
      "-l",
      subsetDeck,
    ]);
    assert.doesNotMatch(subsetArchive, PPT_SLIDES_SLIDE2_XML_REGEX);
    const { stdout: subsetFirst } = await execFileAsync("unzip", [
      "-p",
      subsetDeck,
      "ppt/slides/slide1.xml",
    ]);
    assert.match(subsetFirst, CURR_RUN_REGEX);
    assert.doesNotMatch(subsetFirst, HISTORICAL_CAPTURE_REGEX);
    const accumulatedDeck = path.join(root, "accumulated.pptx");
    await writeScreenshotSlideshowFromDir(evidenceDir, accumulatedDeck);
    const { stdout: accumulatedArchive } = await execFileAsync("unzip", [
      "-l",
      accumulatedDeck,
    ]);
    assert.match(accumulatedArchive, PPT_SLIDES_SLIDE2_XML_REGEX);
    const { stdout: accumulatedCurr } = await execFileAsync("unzip", [
      "-p",
      accumulatedDeck,
      "ppt/slides/slide1.xml",
    ]);
    const { stdout: accumulatedHistorical } = await execFileAsync("unzip", [
      "-p",
      accumulatedDeck,
      "ppt/slides/slide2.xml",
    ]);
    assert.match(accumulatedCurr, CURR_RUN_REGEX);
    assert.match(accumulatedHistorical, HISTORICAL_CAPTURE_REGEX);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

// LOAD BUDGET CONFIGURATION AND STANDARD REPORT ARTIFACTS
test('loads and grades per-test and operation timing budgets', async () => {
	assert.deepEqual(DEFAULT_LOAD_BUDGET, { warnMs: 2000, failMs: 5000 });
	assert.equal(gradeLoad(2000, DEFAULT_LOAD_BUDGET), 'pass');
	assert.equal(gradeLoad(2001, DEFAULT_LOAD_BUDGET), 'warning');
	assert.equal(gradeLoad(5000, DEFAULT_LOAD_BUDGET), 'warning');
	assert.equal(gradeLoad(5001, DEFAULT_LOAD_BUDGET), 'fail');
	const cfg = normLoadTestingCfg({
		defaultBudget: { warnMs: 2000, failMs: 5000 },
		testBudgets: { 'tests/example.spec.ts::Dashboard loads': { failMs: 10000 } },
		operationBudgets: { 'bulk import': { warnMs: 5000, failMs: 9000 } },
	});
	assert.equal(gradeLoadMeasurement({ name: 'test duration', kind: 'test', durationMs: 6000 }, cfg, 'tests/example.spec.ts::Dashboard loads').grade, 'warning');
	assert.deepEqual(gradeLoadMeasurement({ name: 'bulk import', kind: 'operation', durationMs: 6000 }, cfg, 'tests/example.spec.ts::Dashboard loads').budget, { warnMs: 5000, failMs: 9000 });
	assert.deepEqual(gradeLoadMeasurement({ name: 'bulk import', kind: 'operation', durationMs: 2500, budget: { warnMs: 1000 } }, cfg, 'tests/example.spec.ts::Dashboard loads').budget, {
		warnMs: 1000,
		failMs: 9000,
	});
	const root = await fs.mkdtemp(path.join(os.tmpdir(), 'load-config-'));
	const cfgFile = path.join(root, 'hygiene.json');
	await fs.writeFile(cfgFile, JSON.stringify({ loadTesting: { enabled: false, defaultBudget: { warnMs: 3000, failMs: 7000 } } }));
	assert.equal(readLoadTestingCfg(cfgFile).enabled, false);
	assert.deepEqual(readLoadTestingCfg(cfgFile, { enabled: true }).defaultBudget, { warnMs: 3000, failMs: 7000 });
	const cfgDir = path.join(root, 'config');
	await fs.mkdir(cfgDir);
	await fs.writeFile(path.join(cfgDir, 'hygiene.json'), JSON.stringify({ loadTesting: { enabled: false } }));
	// hygiene-ignore single-use -- Snapshot the working directory before changing it so cleanup restores the exact path.
	const prevCwd = process.cwd();
	process.chdir(root);
	try {
		assert.equal(readLoadTestingCfg().enabled, false);
	} finally {
		process.chdir(prevCwd);
	}
	assert.equal(withResponsivePlaywright({ projects: [{ name: 'browser' }] }, { hygieneConfigFile: cfgFile }).metadata.terraLoadTestingEnabled, false);
	const recorded = [];
	assert.equal(
		await timeLoadOp(
			'read cache',
			() => 42,
			sample => recorded.push(sample),
		),
		42,
	);
	assert.equal(recorded[0].name, 'read cache');
	assert.equal(recorded[0].kind, 'operation');
	assert.ok(recorded[0].durationMs >= 0);
	await assert.rejects(
		() =>
			timeLoadOp(
				'failed operation',
				() => Promise.reject(new Error('operation failed')),
				sample => recorded.push(sample),
			),
		/operation failed/,
	);
	assert.equal(recorded[1].name, 'failed operation');
});

// @terra-test-id standards.reporting.neutralize-application-metadata
// @terra-test-id standards.reporting.spreadsheet.writer
test("writes neutral spreadsheet and slideshow artifacts", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "reporting-"));
  const { default: sharp } = await import("sharp");
  const { default: ExcelJS } = await import("exceljs");
  const screenshot = path.join(root, "source.png");
  await sharp({
    create: {
      width: 4,
      height: 3,
      channels: 4,
      background: { r: 20, g: 30, b: 40, alpha: 1 },
    },
  })
    .png()
    .toFile(screenshot);
  const run = {
    featureFiles: ["example.spec.ts", "interrupted.spec.ts"],
    projects: [
      {
        name: "root-example",
        configuredFiles: ["example.spec.ts", "interrupted.spec.ts"],
      },
    ],
    results: [
      result({ screenshot }),
      result({
        file: "interrupted.spec.ts",
        status: "interrupted",
        title: "never starts",
        visual: "No visual surface",
      }),
    ],
    runDiagnostics: ["runner warning"],
  };
  const spreadsheet = path.join(root, "report.xlsx");
  const slideshow = path.join(root, "report.pptx");
  await writeSpreadsheet(spreadsheet, run);
  await writeSlideshow(slideshow, run.results);
  assert.ok((await fs.stat(spreadsheet)).size > 0);
  assert.ok((await fs.stat(slideshow)).size > 0);
  const { stdout: coreProps } = await execFileAsync("unzip", [
    "-p",
    slideshow,
    "docProps/core.xml",
  ]);
  assert.match(coreProps, /Test evidence slideshow/);
  assert.doesNotMatch(coreProps, POWERPOINT_EXCEL_TERRA_REGEX);
  const { stdout: slideshowProps } = await execFileAsync("unzip", [
    "-p",
    slideshow,
    "docProps/app.xml",
  ]);
  assert.match(slideshowProps, TEST_EVIDENCE_REPORTER_REGEX);
  assert.doesNotMatch(slideshowProps, POWERPOINT_EXCEL_TERRA_REGEX);
  const { stdout: slideText } = await execFileAsync("unzip", [
    "-p",
    slideshow,
    "ppt/slides/slide1.xml",
  ]);
  assert.doesNotMatch(slideText, POWERPOINT_EXCEL_TERRA_REGEX);
  const { stdout: notes } = await execFileAsync("unzip", [
    "-p",
    slideshow,
    "ppt/notesSlides/notesSlide1.xml",
  ]);
  assert.match(notes, /full-page screenshot/);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(spreadsheet);
  assert.equal(workbook.creator, "Test evidence reporter");
  assert.equal(workbook.title, "Test evidence spreadsheet");
  const { stdout: spreadsheetProps } = await execFileAsync("unzip", [
    "-p",
    spreadsheet,
    "docProps/app.xml",
  ]);
  assert.match(spreadsheetProps, TEST_EVIDENCE_REPORTER_REGEX);
  assert.doesNotMatch(spreadsheetProps, POWERPOINT_EXCEL_TERRA_REGEX);
  assert.deepEqual(
    workbook.worksheets.map((s) => s.name),
    [
      "Summary",
      "example.spec.ts",
      "interrupted.spec.ts",
      "Projects",
      "Run diagnostics",
    ],
  );
  assert.deepEqual(
    [
      workbook.getWorksheet("Summary").getCell("A2").value,
      workbook.getWorksheet("Summary").getCell("B2").value,
      workbook.getWorksheet("Summary").getCell("F2").value,
    ],
    ["example.spec.ts", 1, 0],
  );
  assert.equal(workbook.getWorksheet("Summary").getCell("G2").value, 1);
  assert.equal(
    workbook.getWorksheet("interrupted.spec.ts").getCell("F2").value,
    "interrupted",
  );
  assert.ok(workbook.model.media.length > 0);
  assert.match(
    workbook.getWorksheet("Run diagnostics").getCell("B2").value,
    /runner warning/,
  );
  const nestedReport = path.join(root, "nested-report.xlsx");
  await writeSpreadsheet(nestedReport, {
    featureFiles: [
      "tests/actions/registry.test.mjs",
      "tests/actions/registry.test.mjs?",
    ],
    projects: [],
    results: [
      result({ file: "tests/actions/registry.test.mjs" }),
      result({ file: "tests/actions/registry.test.mjs?" }),
    ],
    runDiagnostics: [],
  });
  const nestedWorkbook = new ExcelJS.Workbook();
  await nestedWorkbook.xlsx.readFile(nestedReport);
  assert.equal(
    nestedWorkbook.worksheets[1].name,
    "tests_actions_registry.test.mjs",
  );
  assert.equal(
    nestedWorkbook.getWorksheet("tests_actions_registry.test.mjs").getCell("A2")
      .value,
    "root-example",
  );
  const responsive = path.join(root, "responsive.pptx");
  // hygiene-ignore single-use -- Keep responsive result objects in one inventory before generating the slideshow.
  const responsiveResults = [
    result({ viewport: "mobile", viewportSize: "390×844", screenshot }),
    result({ viewport: "sm", viewportSize: "640×800", screenshot }),
    result({
      viewport: "md",
      viewportSize: "768×900",
      screenshot: "",
      visual: "No visual surface",
    }),
    result({ viewport: "lg", viewportSize: "1024×768", screenshot }),
    result({ viewport: "xl", viewportSize: "1280×720", screenshot }),
    result({ viewport: "2xl", viewportSize: "1536×864", screenshot }),
  ];
  await writeSlideshow(responsive, responsiveResults);
  const { stdout: responsiveArchive } = await execFileAsync("unzip", [
    "-l",
    responsive,
  ]);
  assert.match(responsiveArchive, /ppt\/slides\/slide1\.xml/);
  assert.doesNotMatch(responsiveArchive, PPT_SLIDES_SLIDE2_XML_REGEX);
  const { stdout: responsiveText } = await execFileAsync("unzip", [
    "-p",
    responsive,
    "ppt/slides/slide1.xml",
  ]);
  assert.match(responsiveText, /mobile/);
  assert.match(responsiveText, /sm/);
  assert.match(responsiveText, /md/);
  assert.match(responsiveText, /lg/);
  assert.match(responsiveText, /xl/);
  assert.match(responsiveText, /2xl/);
  assert.match(responsiveText, /SCREENSHOT MISSING/);
  assert.equal((responsiveText.match(P_PIC_G_REGEX()) || []).length, 5);
  const emptySlideshow = path.join(root, "empty.pptx");
  await writeSlideshow(emptySlideshow, [], {
    emptyMessage:
      "See report.xlsx for logic results; no screenshot captures ran.",
  });
  const { stdout: emptyNotes } = await execFileAsync("unzip", [
    "-p",
    emptySlideshow,
    "ppt/slides/slide1.xml",
  ]);
  assert.match(
    emptyNotes,
    /No browser test results were collected in this run/,
  );
});

// @terra-test-id standards.reporting.neutralize-application-metadata.missing-app-properties
test("leaves an Open XML archive byte-for-byte unchanged when app properties are absent", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "reporting-metadata-"));
  const archivePath = path.join(root, "minimal.zip");
  try {
    const { default: JSZip } = await import("jszip");
    const { neutralizeApplicationMetadata } =
      await import("../dist/lib/metadata.js");
    const archive = new JSZip();
    archive.file("payload.txt", "evidence payload");
    const original = await archive.generateAsync({ type: "nodebuffer" });
    await fs.writeFile(archivePath, original);

    await neutralizeApplicationMetadata(archivePath);

    assert.deepEqual(await fs.readFile(archivePath), original);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

// SCREENSHOT-ONLY DECK GENERATION
test("writes responsive screenshot-only slides", async () => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "screenshot-slideshow-"),
  );
  try {
    const { default: sharp } = await import("sharp");
    const screenshot = path.join(root, "capture.png");
    await writeVariedScreenshot(sharp, screenshot);
    const viewports = [
      ["mobile", "390×844"],
      ["sm", "640×800"],
      ["md", "768×900"],
      ["lg", "1024×768"],
      ["xl", "1280×720"],
      ["2xl", "1536×864"],
    ];
    const slideshow = path.join(root, "screenshots.pptx");
    await writeScreenshotSlideshow(
      slideshow,
      viewports.map(([v, i]) => ({
        group: "example route",
        key: "/example",
        title: "Example route",
        viewport: v,
        viewportSize: i,
        screenshot,
      })),
    );
    const { stdout: slide } = await execFileAsync("unzip", [
      "-p",
      slideshow,
      "ppt/slides/slide1.xml",
    ]);
    assert.equal((slide.match(P_PIC_G_REGEX()) || []).length, 6);
    assert.match(slide, CURR_RUN_REGEX);
    assert.doesNotMatch(slide, /mobile|desktop|Load timing/);
    const { stdout: archive } = await execFileAsync("unzip", ["-l", slideshow]);
    assert.doesNotMatch(archive, PPT_SLIDES_SLIDE2_XML_REGEX);
    const reporter = new ProgressReporter({
      outputRoot: path.join(root, "reporter"),
      screenshotOnlySlideshow: true,
      loadTesting: { enabled: false },
    });
    const reporterTests = viewports.map(([v]) => ({
      id: `test-${v}`,
      location: { file: path.join(root, "routes.spec.ts") },
      title: "captures route screenshots",
      titlePath: () => ["routes.spec.ts", "captures route screenshots"],
      parent: { project: () => ({ name: `root-routes-${v}` }) },
    }));
    reporter.onBegin({}, { allTests: () => reporterTests });
    for (const [viewport] of viewports) {
      const captureName = "visual-capture-00001";
      reporter.onTestEnd(
        reporterTests.find(({ id: i }) => i === `test-${viewport}`),
        {
          attachments: [
            {
              name: "visual-captures",
              contentType: "application/json",
              body: Buffer.from(
                JSON.stringify([
                  {
                    attachmentName: captureName,
                    contentType: "image/jpeg",
                    key: "/example",
                    title: "Example route",
                  },
                ]),
              ),
            },
            { name: captureName, contentType: "image/jpeg", path: screenshot },
          ],
          duration: 100,
          error: undefined,
          retry: 0,
          status: "passed",
        },
      );
    }
    assert.equal(await reporter.onEnd(), undefined);
    const reporterSlides = path.join(
      await latestRunDir(path.join(root, "reporter")),
      "report.pptx",
    );
    const { stdout: reporterSlide } = await execFileAsync("unzip", [
      "-p",
      reporterSlides,
      "ppt/slides/slide1.xml",
    ]);
    assert.equal((reporterSlide.match(P_PIC_G_REGEX()) || []).length, 6);
    assert.match(reporterSlide, CURR_RUN_REGEX);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("keeps missing and unreadable screenshot cases as explicit deck placeholders", async () => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "screenshot-unavailable-"),
  );
  try {
    const unreadable = path.join(root, "not-an-image.png");
    await fs.writeFile(unreadable, "not image bytes");
    const captures = [
      {
        group: "unavailable-captures",
        key: "route-missing",
        title: "Missing image case",
        viewport: "xl",
        viewportSize: "1280×720",
        screenshot: path.join(root, "missing.png"),
      },
      {
        group: "unavailable-captures",
        key: "route-unreadable",
        title: "Unreadable image case",
        viewport: "mobile",
        viewportSize: "390×844",
        screenshot: unreadable,
      },
    ];
    const slideshow = path.join(root, "unavailable.pptx");
    await writeScreenshotSlideshow(slideshow, captures);
    const { stdout: slide } = await execFileAsync("unzip", [
      "-p",
      slideshow,
      "ppt/slides/slide1.xml",
    ]);
    assert.equal((slide.match(/CAPTURE UNAVAILABLE/gu) || []).length, 2);
    assert.match(slide, /Screenshot file is missing/);
    assert.match(slide, /Screenshot could not be read/);

    const captureDir = path.join(root, "captures");
    await fs.mkdir(captureDir);
    await fs.writeFile(
      path.join(captureDir, "missing.json"),
      JSON.stringify({ ...captures[0], screenshot: "missing.png" }),
    );
    const persisted = readScreenshotCapturesFromDir(captureDir);
    assert.equal(persisted.length, 1);
    assert.equal(persisted[0].screenshot, path.join(captureDir, "missing.png"));
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("records missing visual attachments in workbook diagnostics", async () => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "reporter-missing-visual-"),
  );
  try {
    const outputRoot = path.join(root, "results");
    const testCase = {
      id: "missing-visual-id",
      location: { file: path.join(root, "tests", "route.spec.ts") },
      title: "captures a route screenshot",
      titlePath: () => ["route.spec.ts", "captures a route screenshot"],
      parent: { project: () => ({ name: "root-route-xl" }) },
    };
    const reporter = new ProgressReporter({
      outputRoot,
      screenshotOnlySlideshow: true,
      loadTesting: { enabled: false },
    });
    reporter.onBegin({}, { allTests: () => [testCase] });
    reporter.onTestEnd(testCase, {
      attachments: [
        {
          name: "visual-captures",
          contentType: "application/json",
          body: Buffer.from(
            JSON.stringify([
              {
                attachmentName: "visual-capture-00001",
                contentType: "image/png",
                key: "/route",
                title: "Route state",
              },
            ]),
          ),
        },
      ],
      duration: 10,
      error: undefined,
      retry: 0,
      status: "passed",
    });
    await reporter.onEnd();

    const runDir = await latestRunDir(outputRoot);
    const captures = readScreenshotCapturesFromDir(
      path.join(outputRoot, "screenshots"),
    );
    assert.equal(captures.length, 0);

    const { default: ExcelJS } = await import("exceljs");
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(path.join(runDir, "report.xlsx"));
    assert.equal(
      workbook.getWorksheet("route.spec.ts").getCell("F2").value,
      "passed",
    );
    assert.match(
      String(workbook.getWorksheet("Run diagnostics").getCell("B2").value),
      /Missing screenshot attachment visual-capture-00001/,
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("builds one screenshot deck from nested repository folders and keeps partial and historical captures", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "screenshot-tree-"));
  try {
    const { default: sharp } = await import("sharp");
    for (const [name, background] of [
      ["website", { r: 40, g: 80, b: 120 }],
      ["docs", { r: 120, g: 80, b: 40 }],
    ]) {
      const dir = path.join(
        root,
        name,
        "tests",
        "results",
        "visual",
        "screenshots",
      );
      await fs.mkdir(dir, { recursive: true });
      await sharp({
        create: { width: 24, height: 16, channels: 3, background },
      })
        .png()
        .toFile(path.join(dir, "capture.png"));
      const group = `${name}-responsive`;
      await fs.writeFile(
        path.join(dir, `${name}-current.json`),
        JSON.stringify({
          group: `${group}\0${name}-test`,
          key: `${name}-test`,
          title: `${name} responsive test`,
          viewport: "xl",
          viewportSize: "1280×720",
          screenshot: "capture.png",
          runId: `${name}-current`,
          capturedAt: "2026-10-31T00:00:00.000Z",
          retry: 0,
        }),
      );
      if (name === "docs") {
        await fs.writeFile(
          path.join(dir, "docs-consumer.json"),
          JSON.stringify({
            group: `${group}\0docs-consumer-test`,
            key: "docs-consumer-test",
            title: "docs consumer test",
            viewport: "xl",
            viewportSize: "1280×720",
            screenshot: "capture.png",
            runId: "docs-consumer-current",
            capturedAt: "2026-10-31T00:30:00.000Z",
            retry: 0,
          }),
        );
        await fs.writeFile(
          path.join(dir, "docs-historical.json"),
          JSON.stringify({
            group: `${group}\0${name}-test`,
            key: `${name}-test`,
            title: `${name} responsive test`,
            viewport: "xl",
            viewportSize: "1280×720",
            screenshot: "capture.png",
            runId: "docs-earlier-run",
            capturedAt: "2026-10-30T00:00:00.000Z",
            retry: 2,
          }),
        );
      }
      await fs.writeFile(
        path.join(dir, ".terra-playwright-run.json"),
        JSON.stringify({
          runId: `${name}-current`,
          expectedCaptureGroups: [{ group, viewports: ["xl", "mobile"] }],
          collectionFinished: false,
        }),
      );
    }
    const slideshow = path.join(root, "all-repositories.pptx");
    await writeScreenshotSlideshowFromDir(root, slideshow);
    const { stdout: archive } = await execFileAsync("unzip", ["-l", slideshow]);
    assert.match(archive, PPT_SLIDES_SLIDE4_XML_REGEX);
    assert.doesNotMatch(archive, /ppt\/slides\/slide5\.xml/);
    const slides = await Promise.all(
      [1, 2, 3, 4].map(
        async (i) =>
          (
            await execFileAsync("unzip", [
              "-p",
              slideshow,
              `ppt/slides/slide${i}.xml`,
            ])
          ).stdout,
      ),
    );
    assert.match(slides.join(""), /website · website responsive test/);
    assert.match(slides.join(""), /docs · docs responsive test/);
    assert.match(slides.join(""), HISTORICAL_CAPTURE_REGEX);
    assert.match(slides.join(""), INCOMPLETE_RUN_REGEX);
    const currDeck = path.join(root, "current-repository-runs.pptx");
    await writeScreenshotSlideshowFromDir(root, currDeck, {
      currentRunIdsBySource: {
        website: "website-current",
        docs: ["docs-current", "docs-consumer-current"],
      },
    });
    const { stdout: currArchive } = await execFileAsync("unzip", [
      "-l",
      currDeck,
    ]);
    assert.match(currArchive, /ppt\/slides\/slide3\.xml/);
    assert.doesNotMatch(currArchive, PPT_SLIDES_SLIDE4_XML_REGEX);
    const currSlides = await Promise.all(
      [1, 2, 3].map(
        async (i) =>
          (
            await execFileAsync("unzip", [
              "-p",
              currDeck,
              `ppt/slides/slide${i}.xml`,
            ])
          ).stdout,
      ),
    );
    assert.match(currSlides.join(""), INCOMPLETE_RUN_REGEX);
    assert.match(currSlides.join(""), /docs consumer test/);
    assert.doesNotMatch(currSlides.join(""), HISTORICAL_CAPTURE_REGEX);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

// LOAD TIMING REPORT CONTRACT
test("reports load timing details and fails only when enabled budgets are exceeded", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "load-report-"));
  const budget = { warnMs: 2000, failMs: 5000 };
  // hygiene-ignore single-use -- Keep the browser result object distinct from the supplemental result.
  const browserResult = result({
    title: "dashboard loads",
    loadTestId: "tests/dashboard.spec.ts::Dashboard loads",
    loadMeasurements: [
      {
        name: "test duration",
        kind: "test",
        durationMs: 900,
        budget,
        grade: "pass",
      },
      {
        name: "page load: /dashboard",
        kind: "page",
        durationMs: 2500,
        budget,
        grade: "warning",
      },
      {
        name: "bulk import",
        kind: "operation",
        durationMs: 6200,
        budget,
        grade: "fail",
      },
    ],
  });
  // hygiene-ignore single-use -- Keep the supplemental result object distinct from the browser result.
  const supplementalResult = result({
    file: "tests/import.test.mjs",
    groups: "imports",
    project: "supplemental",
    title: "imports a large archive",
    viewport: "supplemental",
    viewportSize: "N/A",
    loadMeasurements: [
      {
        name: "disk staging",
        kind: "operation",
        durationMs: 800,
        budget,
        grade: "pass",
      },
    ],
  });
  const run = {
    featureFiles: ["example.spec.ts", "tests/import.test.mjs"],
    projects: [{ name: "root-example", configuredFiles: ["example.spec.ts"] }],
    results: [browserResult, supplementalResult],
    runDiagnostics: [],
    loadTestingEnabled: true,
  };
  const spreadsheet = path.join(root, "load.xlsx");
  const slideshow = path.join(root, "load.pptx");
  await writeSpreadsheet(spreadsheet, run);
  await writeSlideshow(slideshow, run.results, { loadTestingEnabled: true });
  const { default: ExcelJS } = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(spreadsheet);
  assert.ok(workbook.getWorksheet("Load timings"));
  assert.equal(workbook.getWorksheet("Summary").getCell("H2").value, 1);
  assert.equal(workbook.getWorksheet("Summary").getCell("I2").value, 1);
  assert.equal(workbook.getWorksheet("Summary").getCell("J2").value, 1);
  assert.equal(
    workbook.getWorksheet("example.spec.ts").getCell("G2").value,
    "fail",
  );
  assert.equal(
    workbook.getWorksheet("tests_import.test.mjs").getCell("G2").value,
    "pass",
  );
  assert.equal(
    workbook.getWorksheet("Load timings").getCell("F4").value,
    "bulk import",
  );
  assert.equal(
    workbook.getWorksheet("Load timings").getCell("F5").value,
    "disk staging",
  );
  const { stdout: slide1 } = await execFileAsync("unzip", [
    "-p",
    slideshow,
    "ppt/slides/slide1.xml",
  ]);
  const { stdout: slide2 } = await execFileAsync("unzip", [
    "-p",
    slideshow,
    "ppt/slides/slide2.xml",
  ]);
  const { stdout: slide4 } = await execFileAsync("unzip", [
    "-p",
    slideshow,
    "ppt/slides/slide4.xml",
  ]);
  assert.match(slide1, LOAD_TIMING_SUMMARY_REGEX);
  assert.match(slide1, /2 pass/);
  assert.match(slide1, /1 warning/);
  assert.match(slide1, /1 fail/);
  assert.match(slide2, /Load fail/);
  assert.match(slide4, /bulk import/);
  assert.match(slide4, /disk staging/);
  const reporter = new ProgressReporter({
    outputRoot: path.join(root, "enforced"),
    loadTesting: { defaultBudget: { warnMs: 1000, failMs: 2000 } },
    screenshotOnlySlideshow: false,
  });
  const testCase = {
    id: "slow-test",
    location: { file: path.join(root, "tests", "slow.spec.ts") },
    title: "takes too long",
    titlePath: () => ["slow.spec.ts", "takes too long"],
    parent: { project: () => ({ name: "root-example" }) },
  };
  reporter.onTestEnd(testCase, {
    attachments: [],
    duration: 2501,
    error: undefined,
    retry: 0,
    status: "passed",
  });
  assert.equal(await reporter.onEnd(), "failed");
  const warningOnly = new ProgressReporter({
    outputRoot: path.join(root, "warning-only"),
    loadTesting: { defaultBudget: { warnMs: 1000, failMs: 3000 } },
    screenshotOnlySlideshow: false,
  });
  warningOnly.onTestEnd(testCase, {
    attachments: [],
    duration: 2501,
    error: undefined,
    retry: 0,
    status: "passed",
  });
  assert.equal(await warningOnly.onEnd(), undefined);
  const testOverride = new ProgressReporter({
    outputRoot: path.join(root, "test-override"),
    loadTesting: { defaultBudget: { warnMs: 1000, failMs: 2000 } },
    screenshotOnlySlideshow: false,
  });
  testOverride.onTestEnd(testCase, {
    attachments: [
      {
        name: "load-testing",
        contentType: "application/json",
        body: Buffer.from(
          JSON.stringify({ testBudget: { failMs: 3000 }, measurements: [] }),
        ),
      },
    ],
    duration: 2501,
    error: undefined,
    retry: 0,
    status: "passed",
  });
  assert.equal(await testOverride.onEnd(), undefined);
  const optedOut = new ProgressReporter({
    outputRoot: path.join(root, "opted-out"),
    loadTesting: { enabled: false },
    screenshotOnlySlideshow: false,
  });
  optedOut.onTestEnd(testCase, {
    attachments: [],
    duration: 2501,
    error: undefined,
    retry: 0,
    status: "passed",
  });
  assert.equal(await optedOut.onEnd(), undefined);
  const legacyWorkbook = new ExcelJS.Workbook();
  const optedOutRunDir = await latestRunDir(path.join(root, "opted-out"));
  await legacyWorkbook.xlsx.readFile(path.join(optedOutRunDir, "report.xlsx"));
  assert.deepEqual(
    legacyWorkbook.worksheets.map((s) => s.name),
    ["Summary", "slow.spec.ts", "Projects", "Run diagnostics"],
  );
  // hygiene-ignore single-use -- Keep the opted-out slideshow path for asserting no deck was generated.
  const optedOutSlideshow = path.join(optedOutRunDir, "report.pptx");
  const { stdout: legacySlide } = await execFileAsync("unzip", [
    "-p",
    optedOutSlideshow,
    "ppt/slides/slide1.xml",
  ]);
  assert.doesNotMatch(legacySlide, LOAD_TIMING_SUMMARY_REGEX);
});

// DECLARED VIEWPORT SELECTION
test("declared viewport projects collect only their tagged scenarios", () => {
  const catalog = {
    mobile: { width: 390, height: 844 },
    "md-before": { width: 767, height: 900 },
    md: { width: 768, height: 900 },
    xl: { width: 1280, height: 720 },
  };
  const cfg = withResponsivePlaywright(
    { projects: [{ name: "browser", testMatch: "**/*.spec.ts" }] },
    { viewportPolicy: "declared", viewportCatalog: catalog },
  );
  assert.deepEqual(
    cfg.reporter.find(([n]) => n.includes("/playwright"))[1].viewportCatalog,
    catalog,
  );
  assert.deepEqual(
    cfg.projects.map((p) => p.name),
    ["browser-mobile", "browser-md-before", "browser-md", "browser-xl"],
  );
  for (const project of cfg.projects) {
    const viewport = project.name.slice("browser-".length);
    assert.equal(project.grep.test(`scenario @viewport:${viewport}`), true);
    assert.equal(project.grep.test("scenario @viewport:other"), false);
    assert.deepEqual(project.use.viewport, catalog[viewport]);
  }
});

/*//////////////////////////////////////////////////
WORKSPACE JUNIT AGGREGATION
//////////////////////////////////////////////////*/

// @terra-test-id standards.reporting.workspace.parse-and-merge
test("workspace JUnit conversion derives package domains and normalizes failed and skipped cases", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "reporting-junit-"));
  try {
    const file = path.join(
      root,
      "packages/hygiene/tests/runner/quality.test.mjs",
    );
    const xml = `<testsuites><testcase name="passes" time="0.125" file="${file}"></testcase><testcase name="fails &amp; reports" time="0.25" file="${file}"><failure message="assertion &amp; output">expected &lt;1&gt;</failure></testcase><testcase name="skips" time="0" file="${file}"><skipped message="no CI range"/></testcase></testsuites>`;
    const cases = await parseJUnit(
      xml,
      "packages/hygiene/tests/results/junit.xml",
      "@terra-symposium/hygiene",
      root,
    );
    assert.deepEqual(
      cases.map(({ domain, status, duration, title, error: err }) => ({
        domain,
        status,
        duration,
        title,
        error: err,
      })),
      [
        {
          domain: "packages/hygiene/runner",
          status: "passed",
          duration: 125,
          title: "passes",
          error: "",
        },
        {
          domain: "packages/hygiene/runner",
          status: "failed",
          duration: 250,
          title: "fails & reports",
          error: "expected <1>",
        },
        {
          domain: "packages/hygiene/runner",
          status: "skipped",
          duration: 0,
          title: "skips",
          error: "no CI range",
        },
      ],
    );
    const older = { ...cases[0], title: "untouched case" };
    const merged = mergeResults(
      [older, cases[1]],
      [{ ...cases[1], status: "passed", error: "" }],
    );
    assert.equal(merged.length, 2);
    assert.equal(
      merged.find((item) => item.title === "fails & reports").status,
      "passed",
    );
    assert.equal(
      merged.find((item) => item.title === "untouched case").status,
      "passed",
    );

    const suiteFailure = (
      await parseJUnit(
        `<testsuites><testcase name="tests/runner/quality.test.mjs" time="0" file="${file}"><failure message="test failed">Error: test failed</failure></testcase></testsuites>`,
        "packages/hygiene/tests/results/junit.xml",
        "@terra-symposium/hygiene",
        root,
      )
    )[0];
    const unexecutedFile = path.join(root, "apps/console/tests/api.test.mjs");
    const unexecutedFailure = (
      await parseJUnit(
        `<testsuites><testcase name="tests/api.test.mjs" time="0" file="${unexecutedFile}"><failure message="test failed">Error: test failed</failure></testcase></testsuites>`,
        "apps/console/tests/results/junit.xml",
        "@terra-symposium/console",
        root,
      )
    )[0];
    const migratedFile = path.join(
      root,
      "packages/hygiene/tests/capabilities/documentation/diagnostics.test.mjs",
    );
    const migratedCase = (
      await parseJUnit(
        `<testsuites><testcase name="new documentation case" time="0.01" file="${migratedFile}"/></testsuites>`,
        "packages/hygiene/tests/results/junit.xml",
        "@terra-symposium/hygiene",
        root,
      )
    )[0];
    const movedOld = {
      ...cases[0],
      file: "packages/hygiene/tests/checks/documentation.test.mjs",
      title: "old documentation identity",
    };
    const uncompletedOld = {
      ...cases[0],
      file: "packages/hygiene/tests/checks/imports.test.mjs",
      title: "uncompleted import identity",
    };
    const reconciled = mergeResults(
      [suiteFailure, cases[1], unexecutedFailure, movedOld, uncompletedOld],
      [cases[0], cases[2], migratedCase],
    );
    assert.equal(
      reconciled.some(
        (item) =>
          item.file === file && item.title === "tests/runner/quality.test.mjs",
      ),
      false,
    );
    assert.equal(
      reconciled.find((item) => item.title === "fails & reports").status,
      "failed",
    );
    assert.equal(
      reconciled.find((item) => item.file === "apps/console/tests/api.test.mjs")
        .status,
      "failed",
    );
    assert.equal(
      reconciled.some((item) => item.file === movedOld.file),
      false,
    );
    assert.equal(
      reconciled.find((item) => item.file === uncompletedOld.file).title,
      "uncompleted import identity",
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

// @terra-test-id standards.reporting.workspace.aggregate
test("workspace aggregation writes canonical artifacts, upserts partial runs, and cleans generated output", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "reporting-workspace-"));
  const reportDir = path.join(root, "tests/results");
  const packageReport = path.join(
    root,
    "packages/example/tests/results/junit.xml",
  );
  const untouchedReport = path.join(
    root,
    "apps/console/tests/results/junit.xml",
  );
  const retainedArtifact = path.join(
    root,
    "apps/console-with-artifact/tests/results/keep.txt",
  );
  const caseXml = (title, status = "") =>
    `<testcase name="${title}" time="0.01" file="${path.join(root, "packages/example/tests/routes.test.mjs")}">${status}</testcase>`;
  try {
    await fs.mkdir(path.dirname(packageReport), { recursive: true });
    await fs.mkdir(path.dirname(untouchedReport), { recursive: true });
    await fs.mkdir(path.dirname(retainedArtifact), { recursive: true });
    await fs.mkdir(reportDir, { recursive: true });
    await fs.mkdir(path.join(reportDir, "images"), { recursive: true });
    await fs.writeFile(path.join(reportDir, "images", "stale.png"), "stale image");
    await fs.writeFile(
      path.join(reportDir, "old-run.log"),
      "discard after canonical update",
    );
    await fs.writeFile(
      packageReport,
      `<testsuites>${caseXml("rerun")}</testsuites>`,
    );
    await fs.writeFile(
      untouchedReport,
      `<testsuites><testcase name="retained" time="0.02" file="${path.join(root, "apps/console/tests/api.test.mjs")}"/></testsuites>`,
    );
    await fs.writeFile(retainedArtifact, "preserve non-JUnit output");
    const initial = await aggregateWorkspaceResults(root);
    assert.equal(initial.results.length, 2);

    await fs.mkdir(path.dirname(packageReport), { recursive: true });
    await fs.writeFile(
      packageReport,
      `<testsuites>${caseXml("rerun", '<failure message="assertion failed">details</failure>')}</testsuites>`,
    );
    const updated = await aggregateWorkspaceResults(root);
    assert.equal(updated.results.length, 2);
    assert.equal(
      updated.results.find((item) => item.title === "rerun").status,
      "failed",
    );
    assert.equal(
      updated.results.find((item) => item.title === "retained").status,
      "passed",
    );
    assert.deepEqual((await fs.readdir(reportDir)).sort(), [
      "report.pptx",
      "report.xlsx",
    ]);
    assert.equal(
      await fs.access(packageReport).then(
        () => true,
        () => false,
      ),
      false,
    );
    for (const transientDir of [
      path.dirname(packageReport),
      path.dirname(untouchedReport),
    ]) {
      assert.equal(
        await fs.access(transientDir).then(
          () => true,
          () => false,
        ),
        false,
      );
    }
    assert.equal(
      await fs.readFile(retainedArtifact, "utf8"),
      "preserve non-JUnit output",
    );
    const state = await readWorkspaceState(path.join(reportDir, "report.xlsx"));
    assert.equal(state.results.length, 2);
    const { default: JSZip } = await import("jszip");
    const deck = await JSZip.loadAsync(
      await fs.readFile(path.join(reportDir, "report.pptx")),
    );
    const slide = await deck.file("ppt/slides/slide1.xml").async("string");
    assert.match(
      slide.replace(/<[^>]+>/gu, ""),
      /No browser test results were collected in this run/,
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

// @terra-test-id standards.reporting.workspace.prepare
test("workspace preparation removes stale JUnit while preserving other package results", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "reporting-prepare-"));
  const junit = path.join(root, "packages/example/tests/results/junit.xml");
  const retained = path.join(root, "packages/example/tests/results/keep.txt");
  const emptyJunit = path.join(root, "apps/example/tests/results/junit.xml");
  try {
    await fs.mkdir(path.dirname(junit), { recursive: true });
    await fs.mkdir(path.dirname(emptyJunit), { recursive: true });
    await fs.writeFile(junit, "<testsuites />");
    await fs.writeFile(emptyJunit, "<testsuites />");
    await fs.writeFile(retained, "keep");

    await prepareWorkspaceResults(root);

    assert.equal(await fs.readFile(retained, "utf8"), "keep");
    await assert.rejects(fs.access(junit), { code: "ENOENT" });
    assert.equal(
      await fs.access(path.dirname(junit)).then(
        () => true,
        () => false,
      ),
      true,
    );
    assert.equal(
      await fs.access(path.dirname(emptyJunit)).then(
        () => true,
        () => false,
      ),
      false,
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
