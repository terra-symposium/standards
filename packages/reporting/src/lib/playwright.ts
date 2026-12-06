/**
 * packages/reporting/src/lib/playwright.ts
 * Playwright fixtures and reporter for reusable test evidence.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { baseVisualProjectName, projectViewportName, viewportSizeLabel } from './viewports.js';
import { createHash, randomUUID } from 'node:crypto';
import { diagnosticCount, normVisualStatus } from './core.js';
import { gradeLoadMeasurement, loadGradeCounts, loadTestId, readLoadTestingCfg, timeLoadOp, validLoadBudgetOverride } from './load-testing.js';
import { test as base } from '@playwright/test';
import { writeScreenshotSlideshowFromDir, writeSlideshow } from './slideshow.js';
import { readWorkspaceState, writeSpreadsheet } from './spreadsheet.js';

// DATA
import { VISUAL_VIEWPORTS } from './viewports.js';

// TYPES
import type { LoadBudgetOverride, LoadMeasurement, LoadMeasurementInput, LoadTestingCfg, ProjectDefinition, VisualResult } from './core.js';
import type { Page } from '@playwright/test';
import type { ScreenshotCapture } from './slideshow.js';
import type { ViewportCatalog } from './viewports.js';

/*//////////////////////////////////////////////////
TYPES
//////////////////////////////////////////////////*/

/**
 * Browser diagnostic captured by the reusable page fixture.
 */
export type BrowserDiagnostic = { level: string; message: string; url?: string };

/**
 * Test-local load helpers exposed by the reusable load fixture.
 */
export type LoadTestController = {
	/**
	 * Sets a budget override for this test's total elapsed duration.
	 */
	setTestBudget: (budget: LoadBudgetOverride) => void;
	/**
	 * Measures a named asynchronous or synchronous operation and preserves its return value.
	 */
	measure: <T>(name: string, op: () => T | Promise<T>, budget?: LoadBudgetOverride) => Promise<T>;
};

/**
 * Screenshot settings accepted by the reusable visual-capture fixture.
 */
export type VisualCaptureOpts = {
	/**
	 * Optional label recorded with the capture; it is not printed on screenshot-only slides.
	 */
	title?: string;
	/**
	 * Playwright screenshot options, excluding the output path owned by the fixture.
	 */
	screenshot?: Omit<NonNullable<Parameters<Page['screenshot']>[0]>, 'path'>;
};

/**
 * Captures keyed screenshots and attaches their metadata for cross-viewport reporting.
 */
export type VisualCaptureController = {
	/**
	 * Captures the current page and associates it with a stable key across projects/viewports.
	 */
	capture: (key: string, opts?: VisualCaptureOpts) => Promise<void>;
};

/**
 * Application-specific paths and catalog settings for the shared reporter.
 */
export type ReportingOpts = {
	featureFiles?: readonly string[];
	projects?: readonly ProjectDefinition[];
	viewportCatalog?: ViewportCatalog;
	outputRoot?: string;
	/**
	 * Folder for durable screenshot captures shared across partial and repeated test runs.
	 */
	screenshotsDirectory?: string;
	reportFile?: string;
	slideshowFile?: string;
	supplementalResultsFile?: string;
	qualityConfigFile?: string;
	loadTesting?: LoadTestingCfg;
	/**
	 * Write report.pptx using only keyed screenshots, with no text or diagnostic slides.
	 */
	screenshotOnlySlideshow?: boolean;
};

/**
 * Describes one Playwright attachment supplied to the shared reporter.
 */
type ReporterAttch = { body?: Buffer; contentType?: string; name?: string; path?: string };

/**
 * Expected test identity paired with the viewports discovered across one logical run.
 */
type ExpectedScreenshotGroup = { group: string; viewports: string[] };

/**
 * Latest reporter collection state persisted beside accumulated screenshots.
 */
type ScreenshotRun = {
	runId: string;
	startedAt: string;
	expectedTestCount: number;
	completedTestCount: number;
	expectedTestIds?: string[];
	completedTestIds?: string[];
	expectedCaptureGroups?: ExpectedScreenshotGroup[];
	finishedAt?: string;
	collectionFinished: boolean;
};

/*//////////////////////////////////////////////////
REGEX
//////////////////////////////////////////////////*/

/**
 * Creates a fresh matcher for characters that cannot appear in artifact names.
 *
 * @return Global matcher for characters outside the test-id filename alphabet.
 */
const A_Z0_9_GI_REGEX = () => /[^a-z0-9_-]/gi;

/*//////////////////////////////////////////////////
FIXTURES
//////////////////////////////////////////////////*/

/**
 * Playwright fixture that records browser console, page, and request failures.
 */
export const diagnosticsTest = base.extend({
	page: async ({ page: p, context: c }, u, i): Promise<void> => {
		const diagnostics: BrowserDiagnostic[] = [];
		/**
		 * Attaches console, page-error, and failed-request listeners to a page.
		 *
		 * @param tgt Page whose browser events should be collected for this test.
		 */
		const obs = (tgt: typeof p): void => {
			tgt.on('console', m => {
				if (!['error', 'warning'].includes(m.type())) return;
				diagnostics.push({ level: m.type(), message: m.text(), url: tgt.url() });
			});
			tgt.on('pageerror', e => diagnostics.push({ level: 'pageerror', message: e.message, url: tgt.url() }));
			tgt.on('requestfailed', r => diagnostics.push({ level: 'requestfailed', message: `${r.method()} ${r.url()} ${r.failure()?.errorText || 'Request failed.'}`, url: r.url() }));
		};
		obs(p);
		c.on('page', obs);
		try {
			await u(p);
		} finally {
			c.off('page', obs);
			if (diagnostics.length) {
				try {
					await i.attach('browser-diagnostics', { body: Buffer.from(JSON.stringify(diagnostics)), contentType: 'application/json' });
				} catch {
					// Preserve the test result if Playwright has already closed its attachment store.
				}
			}
		}
	},
});

/**
 * Playwright fixture that records navigations and named operation timings.
 * Import as `test` in suites that need page and operation-level measurements.
 */
export const loadTest = diagnosticsTest.extend<{ load: LoadTestController }>({
	load: [
		async ({ page, context: ctx }, use, info): Promise<void> => {
			const cfgdEnabled = (info.config as unknown as { metadata?: Record<string, unknown> }).metadata?.terraLoadTestingEnabled;
			const enabled = typeof cfgdEnabled === 'boolean' ? cfgdEnabled : readLoadTestingCfg().enabled;
			const measurements: LoadMeasurementInput[] = [];
			const pending: Promise<void>[] = [];
			let testBudget: LoadBudgetOverride | undefined;
			/**
			 * Records navigation timing for a page when its load event fires.
			 *
			 * @param tgt Page whose navigation entries should be measured.
			 */
			const obs = (tgt: typeof page): void => {
				tgt.on('load', () => {
					if (!enabled || tgt.url() === 'about:blank') return;
					pending.push(
						tgt
							.evaluate(() => {
								const entry = performance.getEntries().find(i => String(i.entryType) === 'navigation') as PerformanceNavigationTiming | undefined;
								return entry ? { durationMs: entry.duration, pathname: location.pathname } : undefined;
							})
							.then(navigation => {
								if (!navigation || navigation.durationMs <= 0) return;
								measurements.push({ name: `page load: ${navigation.pathname || '/'}`, kind: 'page', durationMs: navigation.durationMs });
							})
							.catch(() => undefined),
					);
				});
			};
			obs(page);
			ctx.on('page', obs);
			try {
				await use({
					setTestBudget: budget => {
						testBudget = validLoadBudgetOverride(budget);
					},
					measure: async <T>(name: string, op: () => T | Promise<T>, budget?: LoadBudgetOverride): Promise<T> => {
						if (!enabled) return op();
						return timeLoadOp(
							name,
							op,
							measurement => {
								measurements.push(measurement);
							},
							budget,
						);
					},
				});
			} finally {
				ctx.off('page', obs);
				await Promise.all(pending);
				if (enabled && (measurements.length || testBudget)) {
					try {
						await info.attach('load-testing', { body: Buffer.from(JSON.stringify({ measurements, testBudget })), contentType: 'application/json' });
					} catch {
						// Preserve the test result if Playwright has already closed its attachment store.
					}
				}
			}
		},
		{ auto: true },
	],
});

/**
 * Playwright fixture for collecting any number of named screenshots from a test.
 * The shared reporter matches equal keys across responsive projects.
 */
export const visualTest = loadTest.extend<{ visuals: VisualCaptureController }>({
	visuals: async ({ page: p }, u, i): Promise<void> => {
		const captures: Array<{ attachmentName: string; contentType: string; key: string; title: string }> = [];
		const keys = new Set<string>();
		await u({
			capture: async (key, opts = {}): Promise<void> => {
				const normKey = key.trim();
				if (!normKey) throw new Error('A visual capture key is required.');
				if (keys.has(normKey)) throw new Error(`Duplicate visual capture key: ${normKey}`);
				keys.add(normKey);
				const attchName = `visual-capture-${String(captures.length + 1).padStart(5, '0')}`;
				const screenshotOpts: NonNullable<Parameters<Page['screenshot']>[0]> = {
					type: 'jpeg',
					quality: 65,
					fullPage: false,
					animations: 'disabled' as const,
					caret: 'hide' as const,
					...opts.screenshot,
				};
				const contentType = screenshotOpts.type === 'png' ? 'image/png' : 'image/jpeg';
				const screenshotPath = i.outputPath(`${attchName}.${screenshotOpts.type === 'png' ? 'png' : 'jpg'}`);
				await fs.promises.writeFile(screenshotPath, await p.screenshot(screenshotOpts));
				await i.attach(attchName, { path: screenshotPath, contentType });
				captures.push({ attachmentName: attchName, contentType, key: normKey, title: opts.title?.trim() || normKey });
			},
		});
		if (captures.length) {
			try {
				await i.attach('visual-captures', { body: Buffer.from(JSON.stringify(captures)), contentType: 'application/json' });
			} catch {
				// Preserve the test result if Playwright has already closed its attachment store.
			}
		}
	},
});

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

/**
 * Removes terminal color escapes before diagnostics enter an artifact.
 *
 * @param val Terminal output that may contain ANSI escape sequences.
 *
 * @return Terminal output with ANSI formatting removed.
 */
export const stripAnsi = (val: string): string => val.replace(new RegExp(`${String.fromCharCode(27)}\\[[0-?]*[ -/]*[@-~]`, 'g'), '');

/**
 * Parses browser diagnostic attachments into readable artifact lines.
 *
 * @param raw JSON attachment text or a plain diagnostic message.
 *
 * @return Normalized diagnostic lines.
 */
export const parseDiagnostics = (raw: string): string[] => {
	if (!raw) return [];
	try {
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		return parsed.flatMap((v: unknown) => {
			if (!v || typeof v !== 'object') return [];
			const rec = v as { level?: string; message?: string; url?: string };
			return rec.message ? [`${rec.level || 'diagnostic'}: ${rec.message}${rec.url ? ` (${rec.url})` : ''}`] : [];
		});
	} catch {
		return [raw];
	}
};

/**
 * Normalizes a terminal output chunk for diagnostic matching and storage.
 *
 * @param chunk Terminal text or bytes emitted by Playwright.
 *
 * @return Trimmed, ANSI-free terminal text.
 */
const terminalText = (chunk: string | Buffer): string => stripAnsi(chunk.toString('utf8')).trim();

/**
 * Reads an inline or file-backed Playwright attachment.
 *
 * @param attch Attachment metadata supplied by Playwright.
 *
 * @return Attachment text, or an empty string when it is unavailable.
 */
const readAttch = (attch: ReporterAttch): string => {
	if (attch.body) return attch.body.toString('utf8');
	if (attch.path && fs.existsSync(attch.path)) return fs.readFileSync(attch.path, 'utf8');
	return '';
};

// hygiene-ignore single-use -- Keep the documented diagnosticText declaration so its parameter and return contract remains attached.
/**
 * Extracts one named JSON diagnostic attachment.
 *
 * @param attchs Attachments emitted for one test result.
 * @param name Diagnostic attachment name to locate.
 *
 * @return Parsed diagnostic lines from the matching attachment.
 */
const diagnosticText = (attchs: readonly ReporterAttch[], name: string): string[] => {
	const attch = attchs.find(v => v.name === name && v.contentType === 'application/json');
	const raw = attch ? readAttch(attch) : '';
	if (!raw) return [];
	return parseDiagnostics(raw);
};

// hygiene-ignore single-use -- Keep the documented screenshotAttachment declaration so its parameter and return contract remains attached.
/**
 * Resolves the path of a captured screenshot attachment.
 *
 * @param attchs Attachments emitted for one test result.
 *
 * @return Matching screenshot attachment, or `undefined` when no image attachment exists.
 */
const screenshotAttch = (attchs: readonly ReporterAttch[]): ReporterAttch | undefined => attchs.find(v => ['visual', 'screenshot'].includes(v.name || '') && v.contentType === 'image/png');

/**
 * Saves one capture under a stable identity so reruns replace it without duplicating the deck.
 *
 * @param dir Persistent directory for screenshot records and image files.
 * @param capture Capture metadata and the source screenshot path to persist.
 *
 * @return The capture with its persisted screenshot path, or the original capture when its source image is unavailable.
 */
const persistScreenshotCapture = (dir: string, capture: ScreenshotCapture): ScreenshotCapture => {
	if (!capture.screenshot || !fs.existsSync(capture.screenshot)) return capture;
	const key = createHash('sha256').update([capture.group, capture.key, capture.viewport].join('\0')).digest('hex');
	const screenshot = path.join(dir, `${key}${path.extname(capture.screenshot) || '.png'}`);
	const recordFile = path.join(dir, `${key}.json`);
	fs.mkdirSync(dir, { recursive: true });
	if (fs.existsSync(recordFile)) {
		try {
			const prev = JSON.parse(fs.readFileSync(recordFile, 'utf8')) as ScreenshotCapture;
			if (prev.runId === capture.runId && (prev.retry || 0) > (capture.retry || 0)) return { ...prev, screenshot };
		} catch {
			// Replace an incomplete record with the next valid result.
		}
	}
	const tmpImg = `${screenshot}.${process.pid}.tmp`;
	fs.copyFileSync(capture.screenshot, tmpImg);
	fs.renameSync(tmpImg, screenshot);
	const persisted = { ...capture, screenshot };
	const tmpRecord = `${recordFile}.${process.pid}.tmp`;
	fs.writeFileSync(tmpRecord, JSON.stringify(persisted));
	fs.renameSync(tmpRecord, recordFile);
	return persisted;
};

/**
 * Rejects screenshots with no visible pixel variation while preserving test outcomes.
 *
 * @param file Screenshot file to inspect.
 * @return Whether at least one RGB channel varies across the image.
 */
const hasVisualContent = async (file: string): Promise<boolean> => {
	const { channels } = await sharp(file).stats();
	return channels.slice(0, 3).some(c => c.stdev > 0);
};
const screenshotRunFile = '.terra-playwright-run.json';
/**
 * Reads the latest marker while treating malformed or legacy state as absent.
 *
 * @param dir Directory containing the run marker.
 *
 * @return Validated run state, or `undefined` when the marker is missing, malformed, or from an unsupported format.
 */
const readScreenshotRun = (dir: string): ScreenshotRun | undefined => {
	try {
		const run: unknown = JSON.parse(fs.readFileSync(path.join(dir, screenshotRunFile), 'utf8'));
		if (!run || typeof run !== 'object') return undefined;
		const val = run as Record<string, unknown>;
		if (typeof val.runId !== 'string' || typeof val.startedAt !== 'string' || typeof val.expectedTestCount !== 'number' || typeof val.completedTestCount !== 'number') return undefined;
		return {
			runId: val.runId,
			startedAt: val.startedAt,
			expectedTestCount: val.expectedTestCount,
			completedTestCount: val.completedTestCount,
			expectedTestIds: Array.isArray(val.expectedTestIds) ? val.expectedTestIds.filter((i): i is string => typeof i === 'string') : undefined,
			completedTestIds: Array.isArray(val.completedTestIds) ? val.completedTestIds.filter((i): i is string => typeof i === 'string') : undefined,
			expectedCaptureGroups: Array.isArray(val.expectedCaptureGroups)
				? val.expectedCaptureGroups.flatMap((i): ExpectedScreenshotGroup[] => {
						if (!i || typeof i !== 'object') return [];
						const row = i as Record<string, unknown>;
						if (typeof row.group !== 'string' || !Array.isArray(row.viewports)) return [];
						return [{ group: row.group, viewports: row.viewports.filter((v): v is string => typeof v === 'string') }];
					})
				: undefined,
			finishedAt: typeof val.finishedAt === 'string' ? val.finishedAt : undefined,
			collectionFinished: val.collectionFinished === true,
		};
	} catch {
		return undefined;
	}
};
/**
 * Atomically writes the latest run marker so interrupted captures remain identifiable.
 *
 * @param dir Directory in which the run marker is stored.
 * @param run Run state to serialize as the latest marker.
 */
const writeScreenshotRun = (dir: string, run: ScreenshotRun): void => {
	fs.mkdirSync(dir, { recursive: true });
	const file = path.join(dir, screenshotRunFile);
	const tmpFile = `${file}.${process.pid}.tmp`;
	fs.writeFileSync(tmpFile, JSON.stringify(run));
	fs.renameSync(tmpFile, file);
};

/**
 * Validates the keyed-capture manifest emitted by the `visualTest` fixture.
 *
 * @param attchs Attachments emitted by the test result.
 *
 * @return Valid keyed-capture entries from the manifest, or an empty list when it is absent or malformed.
 */
const visualCaptureManifest = (attchs: readonly ReporterAttch[]): Array<{ attachmentName: string; contentType: string; key: string; title: string }> => {
	const attch = attchs.find(i => i.name === 'visual-captures' && i.contentType === 'application/json');
	if (!attch) return [];
	try {
		const parsed: unknown = JSON.parse(readAttch(attch));
		if (!Array.isArray(parsed)) return [];
		return parsed.flatMap((i): Array<{ attachmentName: string; contentType: string; key: string; title: string }> => {
			if (!i || typeof i !== 'object') return [];
			const row = i as Record<string, unknown>;
			if (typeof row.attachmentName !== 'string' || typeof row.contentType !== 'string' || typeof row.key !== 'string' || typeof row.title !== 'string') return [];
			return [{ attachmentName: row.attachmentName, contentType: row.contentType, key: row.key, title: row.title }];
		});
	} catch {
		return [];
	}
};

// hygiene-ignore single-use -- Keep the documented loadAttachment declaration so its parameter and return contract remains attached.
/**
 * Reads timing samples and a test override from the fixture attachment.
 *
 * @param attchs Attachments emitted by the test result.
 *
 * @return Valid timing measurements and optional test budget, or an empty measurement list when the attachment is absent or invalid.
 */
const loadAttch = (attchs: readonly ReporterAttch[]): { measurements: LoadMeasurementInput[]; testBudget?: LoadBudgetOverride } => {
	const attch = attchs.find(v => v.name === 'load-testing' && v.contentType === 'application/json');
	if (!attch) return { measurements: [] };
	try {
		const parsed = JSON.parse(readAttch(attch)) as Record<string, unknown>;
		// hygiene-ignore single-use -- Validate each measurement before validating the separate test budget.
		const measurements = Array.isArray(parsed.measurements)
			? parsed.measurements.flatMap((v): LoadMeasurementInput[] => {
					if (!v || typeof v !== 'object') return [];
					const row = v as Record<string, unknown>;
					if (typeof row.name !== 'string' || !row.name.trim() || !['page', 'operation'].includes(String(row.kind))) return [];
					if (typeof row.durationMs !== 'number' || !Number.isFinite(row.durationMs) || row.durationMs < 0) return [];
					let budget: LoadBudgetOverride | undefined;
					if (row.budget && typeof row.budget === 'object') budget = validLoadBudgetOverride(row.budget as LoadBudgetOverride);
					return [{ name: redactEvidence(row.name), kind: row.kind as LoadMeasurementInput['kind'], durationMs: row.durationMs, ...(budget ? { budget } : {}) }];
				})
			: [];
		const testBudget = parsed.testBudget && typeof parsed.testBudget === 'object' ? validLoadBudgetOverride(parsed.testBudget as LoadBudgetOverride) : undefined;
		return { measurements, ...(testBudget ? { testBudget } : {}) };
	} catch {
		return { measurements: [] };
	}
};

/**
 * Grades the test duration and attached page/operation samples for one result.
 *
 * @param result Normalized test result whose duration is graded alongside its attached timings.
 * @param id Stable test identity used to find per-test budget settings.
 * @param inputs Page-load and named-operation measurements collected by the fixture.
 * @param testBudget Optional test-level budget supplied by the fixture attachment.
 * @param cfg Validated timing configuration that controls whether and how measurements are graded.
 *
 * @return The original result when timing is disabled, otherwise a result containing graded measurements and its stable load-test key.
 */
const addLoadMeasurements = (
	result: VisualResult,
	id: string,
	inputs: readonly LoadMeasurementInput[],
	testBudget: LoadBudgetOverride | undefined,
	cfg: ReturnType<typeof readLoadTestingCfg>,
): VisualResult => {
	if (!cfg.enabled) return result;
	// hygiene-ignore single-use -- Grade measurements before copying result fields into the returned record.
	const measurements: LoadMeasurement[] = [
		gradeLoadMeasurement({ name: 'test duration', kind: 'test', durationMs: result.duration, ...(testBudget ? { budget: testBudget } : {}) }, cfg, id),
		...inputs.map(i => gradeLoadMeasurement(i, cfg, id)),
	];
	return { ...result, loadMeasurements: measurements, loadTestId: id };
};

/**
 * Creates the framework-neutral identity fields shared by all result records.
 *
 * @param test Playwright test identity.
 * @param cfgdProject Playwright project name used to resolve its base project and viewport.
 * @param viewportCatalog Catalog used to resolve viewport labels and sizes.
 *
 * @return Framework-neutral identity fields for a visual result.
 */
const testIdentity = (
	test: { location: { file: string }; title: string; titlePath: () => string[] },
	cfgdProject: string,
	viewportCatalog: ViewportCatalog,
): Omit<VisualResult, 'status' | 'duration' | 'retry' | 'error' | 'browserErrors' | 'terminalErrors' | 'screenshot' | 'visual'> => {
	const file = path.basename(test.location.file);
	const fullTitlePath = test.titlePath();
	const fileIdx = fullTitlePath.findIndex(v => v.endsWith(file));
	const titlePath = fullTitlePath.slice(fileIdx >= 0 ? fileIdx + 1 : 0);
	const viewport = projectViewportName(cfgdProject, viewportCatalog);
	return {
		file: redactEvidence(file),
		groups: redactEvidence(titlePath.join(' › ')),
		project: redactEvidence(baseVisualProjectName(cfgdProject, viewportCatalog)),
		title: redactEvidence(titlePath.pop() || test.title),
		viewport,
		viewportSize: viewportSizeLabel(viewport, viewportCatalog),
	};
};

/**
 * Builds the stable key shared by a test's default and keyed screenshots across viewports.
 *
 * @param test Playwright test whose file and title path form the screenshot identity.
 * @param cfgdProject Configured project name used to remove the viewport suffix.
 * @param viewportCatalog Viewport definitions used to normalize the project identity.
 *
 * @return Stable identity shared by default screenshots and keyed captures across viewports.
 */
const screenshotTestGroup = (test: { location: { file: string }; title: string; titlePath: () => string[] }, cfgdProject: string, viewportCatalog: ViewportCatalog): string => {
	const identity = testIdentity(test, cfgdProject, viewportCatalog);
	return [identity.project, path.relative(process.cwd(), test.location.file), identity.groups, identity.title].join('\u0000');
};

// hygiene-ignore single-use -- Keep the documented testTitleParts declaration so its parameter and return contract remains attached.
/**
 * Resolves the title path portion used by the stable test budget key.
 *
 * @param test Playwright test whose runner title path supplies the stable title segments.
 *
 * @return Non-empty suite and test title segments, excluding the spec file entry.
 */
const testTitleParts = (test: { location: { file: string }; title: string; titlePath: () => string[] }): string[] => {
	const file = path.basename(test.location.file);
	const fullTitlePath = test.titlePath();
	const fileIdx = fullTitlePath.findIndex(v => v.endsWith(file));
	return fullTitlePath.slice(fileIdx >= 0 ? fileIdx + 1 : 0).filter(Boolean);
};

/**
 * Redacts personal identifiers and configured secrets from report text.
 *
 * @param val Untrusted text or value to sanitize before it enters report artifacts.
 *
 * @return Text with control characters, personal identifiers, configured secrets, ANSI codes, and the workspace path redacted.
 */
const redactEvidence = (val: unknown): string => {
	let text = Array.from(stripAnsi(String(val ?? '')))
		.filter(c => {
			const code = c.codePointAt(0) ?? 0;
			return code === 9 || code === 10 || code === 13 || (code > 31 && code !== 0xfffe && code !== 0xffff);
		})
		.join('')
		.replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, '[redacted email]')
		.replace(/\b[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\b/gi, '[redacted id]');
	for (const [name, secret] of Object.entries(process.env)) {
		if (secret && /(?:secret|token|password|credential|private.?key|api.?key|publishable.?key|service[_-]?role.?key)/i.test(name)) text = text.replaceAll(secret, '[redacted secret]');
	}
	return text.replaceAll(process.cwd(), '[workspace]');
};

/**
 * Creates the reusable Playwright reporter with application-specific output configuration.
 */
export default class ProgressReporter {
	private readonly options: Required<Pick<ReportingOpts, 'featureFiles' | 'projects' | 'viewportCatalog' | 'outputRoot' | 'reportFile' | 'slideshowFile' | 'screenshotsDirectory' | 'playwrightOutputDir'>> &
		Pick<ReportingOpts, 'supplementalResultsFile'> & { loadTesting: ReturnType<typeof readLoadTestingCfg>; screenshotOnlySlideshow: boolean };
	private readonly results: VisualResult[] = [];
	private readonly screenshotCaptures: ScreenshotCapture[] = [];
	private readonly terminalDiagnostics = new Map<object, string[]>();
	private readonly runDiagnostics: string[] = [];
	private readonly expectedTests = new Map<string, { location: { file: string }; title: string; titlePath: () => string[]; parent: { project: () => { name: string } | undefined } }>();
	private readonly completedTests = new Set<string>();
	private readonly expectedCaptureGroups = new Map<string, Set<string>>();
	private readonly screenshotRunId = process.env.TERRA_SCREENSHOT_RUN_ID?.trim() || randomUUID();
	private readonly finalizeScreenshotRun = process.env.TERRA_SCREENSHOT_RUN_FINALIZE !== '0';
	private readonly screenshotRunStartedAt = new Date().toISOString();

	/**
	 * Creates a reporter that writes application-specific visual test artifacts.
	 *
	 * @param opts Application-specific reporter configuration.
	 */
	constructor(opts: ReportingOpts = {}) {
		const outputRoot = opts.outputRoot || 'tests/results';
		const canonicalRoot = path.basename(path.resolve(outputRoot)) === 'results' && path.basename(path.dirname(path.resolve(outputRoot))) === 'tests';
		const runFolder = this.screenshotRunId.replace(/[^a-zA-Z0-9_-]/g, '-');
		this.options = {
			featureFiles: opts.featureFiles || [],
			projects: opts.projects || [],
			viewportCatalog: opts.viewportCatalog || VISUAL_VIEWPORTS,
			outputRoot,
			playwrightOutputDir: opts.playwrightOutputDir || (canonicalRoot ? path.join(path.dirname(path.resolve(outputRoot)), '.staging', 'playwright-output') : path.join(outputRoot, 'playwright-output')),
			screenshotsDirectory: opts.screenshotsDirectory || (canonicalRoot ? path.join(path.dirname(path.resolve(outputRoot)), '.staging', 'reporting', runFolder, 'screenshots') : path.join(outputRoot, 'screenshots')),
			reportFile: opts.reportFile || 'report.xlsx',
			slideshowFile: opts.slideshowFile || 'report.pptx',
			supplementalResultsFile: opts.supplementalResultsFile,
			loadTesting: readLoadTestingCfg(opts.hygieneConfigFile, opts.loadTesting),
			screenshotOnlySlideshow: opts.screenshotOnlySlideshow ?? process.env.TERRA_SCREENSHOT_ONLY_SLIDESHOW !== '0',
		};
	}

	/**
	 * Records the full expected suite so interrupted tests can be represented.
	 *
	 * @param _config Playwright configuration supplied by the reporter lifecycle.
	 * @param suite Playwright suite containing all discovered tests.
	 *
	 * @return Nothing; the expected-test registry is updated in place.
	 */
	onBegin(
		_config: Parameters<NonNullable<import('@playwright/test/reporter').Reporter['onBegin']>>[0],
		suite: Parameters<NonNullable<import('@playwright/test/reporter').Reporter['onBegin']>>[1],
	): void {
		for (const test of suite.allTests()) this.expectedTests.set(test.id, test);
		if (!process.argv.includes('--list')) {
			const dir = path.resolve(this.options.screenshotsDirectory);
			const prev = readScreenshotRun(dir);
			const sameRun = prev?.runId === this.screenshotRunId ? prev : undefined;
			for (const { group, viewports } of sameRun?.expectedCaptureGroups || []) this.expectedCaptureGroups.set(group, new Set(viewports));
			for (const test of suite.allTests()) {
				const configuredProject = test.parent.project()?.name || test.titlePath().find(v => v.startsWith('root-')) || 'unknown';
				const group = screenshotTestGroup(test, configuredProject, this.options.viewportCatalog);
				const viewports = this.expectedCaptureGroups.get(group) || new Set<string>();
				viewports.add(projectViewportName(configuredProject, this.options.viewportCatalog));
				this.expectedCaptureGroups.set(group, viewports);
			}
			const expectedTestIds = [...new Set([...(sameRun?.expectedTestIds || []), ...this.expectedTests.keys()])].sort();
			const completedTestIds = [...new Set(sameRun?.completedTestIds || [])].sort();
			writeScreenshotRun(dir, {
				collectionFinished: false,
				completedTestCount: Math.max(sameRun?.completedTestCount || 0, completedTestIds.length),
				completedTestIds,
				expectedTestCount: Math.max(sameRun?.expectedTestCount || 0, expectedTestIds.length),
				expectedTestIds,
				expectedCaptureGroups: [...this.expectedCaptureGroups].map(([g, v]) => ({ group: g, viewports: [...v] })),
				runId: this.screenshotRunId,
				startedAt: sameRun?.startedAt || this.screenshotRunStartedAt,
			});
		}
		if (!this.options.featureFiles.length || !this.options.projects.length) {
			const projectFiles = new Map<string, Set<string>>();
			const files = new Set<string>();
			for (const test of suite.allTests()) {
				const file = path.basename(test.location.file);
				const project = baseVisualProjectName(test.parent.project()?.name || test.titlePath().find(v => v.startsWith('root-')) || 'unknown', this.options.viewportCatalog);
				files.add(file);
				projectFiles.set(project, new Set([...(projectFiles.get(project) || []), file]));
			}
			if (!this.options.featureFiles.length) this.options.featureFiles = [...files];
			if (!this.options.projects.length) this.options.projects = [...projectFiles].map(([n, c]) => ({ name: n, configuredFiles: [...c] }));
		}
	}

	/**
	 * Associates stderr with a test result or the run when no test is active.
	 *
	 * @param chunk Terminal output emitted by Playwright.
	 * @param test Active test identity, when available.
	 * @param result Active test result, when available.
	 *
	 * @return Nothing; diagnostic state is updated in place.
	 */
	onStdErr(chunk: string | Buffer, test?: object, result?: object): void {
		const val = terminalText(chunk);
		if (!val) return;
		if (!test || !result) {
			this.runDiagnostics.push(val);
			return;
		}
		this.terminalDiagnostics.set(result, [...(this.terminalDiagnostics.get(result) || []), val]);
	}

	/**
	 * Retains diagnostic-looking stdout without treating ordinary output as failure evidence.
	 *
	 * @param chunk Terminal output emitted by Playwright.
	 * @param test Active test identity, when available.
	 * @param result Active test result, when available.
	 *
	 * @return Nothing; diagnostic state is updated in place.
	 */
	onStdOut(chunk: string | Buffer, test?: object, result?: object): void {
		const val = terminalText(chunk);
		if (!val || !/\b(?:error|errors|failed|failure|exception|warning|warn|timeout|requestfailed|pageerror)\b/i.test(val)) return;
		if (!test || !result) {
			this.runDiagnostics.push(val);
			return;
		}
		this.terminalDiagnostics.set(result, [...(this.terminalDiagnostics.get(result) || []), val]);
	}

	/**
	 * Merges this collection into the repository's durable workbook and deck.
	 * Screenshots remain embedded in the workbook ledger so later partial runs can
	 * rebuild the complete deck without retaining image or timestamped report files.
	 */
	private async writeCanonicalArtifacts(results: VisualResult[]): Promise<void> {
		const outputRoot = path.resolve(this.options.outputRoot);
		const workbook = path.join(outputRoot, this.options.reportFile);
		const slideshow = path.join(outputRoot, this.options.slideshowFile);
		const staging = path.join(path.dirname(outputRoot), '.staging', `reporting-${process.pid}-${randomUUID()}`);
		const previousRaw = await readWorkspaceState(workbook);
		const previous = previousRaw && typeof previousRaw === 'object' ? previousRaw as Partial<ReporterWorkspaceState> : {};
		const resultMap = new Map((Array.isArray(previous.results) ? previous.results : []).filter((item): item is VisualResult => !!item && typeof item === 'object').map(result => [reportResultKey(result), { ...result, screenshot: '' }]));
		const imageData = { ...(previous.screenshotData && typeof previous.screenshotData === 'object' ? previous.screenshotData : {}) };
		for (const result of results) {
			const key = reportResultKey(result);
			const saved = { ...result, screenshot: '' };
			if (result.screenshot && fs.existsSync(result.screenshot)) {
				imageData[key] = fs.readFileSync(result.screenshot).toString('base64');
				saved.visual = 'Embedded';
			} else delete imageData[key];
			resultMap.set(key, saved);
		}

		const captures = new Map<string, StoredScreenshotCapture>();
		for (const capture of Array.isArray(previous.captures) ? previous.captures : [])
			if (capture && typeof capture === 'object' && typeof capture.screenshotData === 'string') captures.set(reportCaptureKey(capture), capture);
		for (const testId of this.completedTests) {
			const test = this.expectedTests.get(testId);
			if (!test) continue;
			const configuredProject = test.parent.project()?.name || test.titlePath().find(v => v.startsWith('root-')) || 'unknown';
			const group = screenshotTestGroup(test, configuredProject, this.options.viewportCatalog);
			const viewport = projectViewportName(configuredProject, this.options.viewportCatalog);
			for (const [key, capture] of captures)
				if (capture.group.startsWith(`${group}\u0000`) && capture.viewport === viewport) captures.delete(key);
		}
		for (const capture of this.screenshotCaptures) {
			if (!capture.screenshot || !fs.existsSync(capture.screenshot)) continue;
			const { screenshot, ...metadata } = capture;
			captures.set(reportCaptureKey(capture), { ...metadata, screenshotData: fs.readFileSync(screenshot).toString('base64') });
		}

		const currentFeatureFiles = [...new Set([...this.options.featureFiles, ...results.map(result => result.file)])];
		const featureFiles = [...new Set([...(Array.isArray(previous.featureFiles) ? previous.featureFiles : []), ...currentFeatureFiles])].sort();
		const projectMap = new Map<string, Set<string>>();
		for (const project of [...(Array.isArray(previous.projects) ? previous.projects : []), ...this.options.projects]) {
			const files = projectMap.get(project.name) || new Set<string>();
			for (const file of project.configuredFiles) files.add(file);
			projectMap.set(project.name, files);
		}
		const projects = [...projectMap].map(([name, files]) => ({ name, configuredFiles: [...files].sort() }));
		const runDiagnostics = [...new Set([...(Array.isArray(previous.runDiagnostics) ? previous.runDiagnostics : []), ...this.runDiagnostics.map(redactEvidence)])];
		const storedResults = [...resultMap.values()];
		const storedCaptures = [...captures.values()];
		const workspaceState: ReporterWorkspaceState = { version: 1, results: storedResults, screenshotData: imageData, captures: storedCaptures, featureFiles, projects, runDiagnostics };
		fs.mkdirSync(staging, { recursive: true });
		const materialize = (data: string, name: string): string => {
			const file = path.join(staging, name);
			fs.writeFileSync(file, Buffer.from(data, 'base64'));
			return file;
		};
		const reportResults = storedResults.map(result => {
			const key = reportResultKey(result);
			const data = imageData[key];
			return data ? { ...result, screenshot: materialize(data, `row-${createHash('sha256').update(key).digest('hex')}.png`) } : result;
		});
		const captureDir = path.join(staging, 'captures');
		fs.mkdirSync(captureDir, { recursive: true });
		const canonicalRunId = 'canonical';
		const expectedCaptureGroups = new Map<string, Set<string>>();
		for (const [index, stored] of storedCaptures.entries()) {
			const screenshot = materialize(stored.screenshotData, `capture-${index}.png`);
			const { screenshotData: _screenshotData, ...metadata } = stored;
			persistScreenshotCapture(captureDir, { ...metadata, screenshot, runId: canonicalRunId });
			const captureGroup = stored.group.slice(0, stored.group.lastIndexOf('\u0000'));
			const viewports = expectedCaptureGroups.get(captureGroup) || new Set<string>();
			viewports.add(stored.viewport);
			expectedCaptureGroups.set(captureGroup, viewports);
		}
		writeScreenshotRun(captureDir, {
			runId: canonicalRunId,
			startedAt: new Date().toISOString(),
			expectedTestCount: storedResults.length,
			completedTestCount: storedResults.length,
			expectedTestIds: [...resultMap.keys()].sort(),
			completedTestIds: [...resultMap.keys()].sort(),
			expectedCaptureGroups: [...expectedCaptureGroups].map(([group, viewports]) => ({ group, viewports: [...viewports] })),
			collectionFinished: true,
		});

		const workbookTemp = path.join(staging, this.options.reportFile);
		const slideshowTemp = path.join(staging, this.options.slideshowFile);
		try {
			await writeSpreadsheet(workbookTemp, {
				featureFiles,
				projects,
				results: reportResults,
				runDiagnostics,
				loadTestingEnabled: this.options.loadTesting.enabled,
				workspaceState,
			});
			if (this.options.screenshotOnlySlideshow) {
				await writeScreenshotSlideshowFromDir(captureDir, slideshowTemp, { currentRunId: canonicalRunId });
				if (!fs.existsSync(slideshowTemp)) await writeSlideshow(slideshowTemp, [], { loadTestingEnabled: this.options.loadTesting.enabled });
			} else await writeSlideshow(slideshowTemp, reportResults, { loadTestingEnabled: this.options.loadTesting.enabled });
			fs.mkdirSync(outputRoot, { recursive: true });
			fs.renameSync(workbookTemp, workbook);
			fs.renameSync(slideshowTemp, slideshow);
		} finally {
			fs.rmSync(staging, { recursive: true, force: true });
		}
		if (this.finalizeScreenshotRun) {
			fs.rmSync(this.options.screenshotsDirectory, { recursive: true, force: true });
			fs.rmSync(this.options.playwrightOutputDir, { recursive: true, force: true });
		}
	}

	/**
	 * Retains reporter-level errors in the run diagnostics.
	 *
	 * @param err Reporter-level error emitted by Playwright.
	 *
	 * @return Nothing; run diagnostics are updated in place.
	 */
	onError(err: { message: string }): void {
		this.runDiagnostics.push(err.message);
	}

	/**
	 * Normalizes a completed Playwright result and associates its evidence.
	 *
	 * @param test Completed Playwright test case.
	 * @param result Completed Playwright test result and attachments.
	 *
	 * @return Nothing; the normalized result is appended to the run.
	 */
	onTestEnd(test: import('@playwright/test/reporter').TestCase, result: import('@playwright/test/reporter').TestResult): void {
		this.completedTests.add(test.id);

		// RESOLVE TEST IDENTITY AND DEFAULT SCREENSHOT
		const attch = screenshotAttch(result.attachments);
		let screenshot = attch?.path || '';
		if (!screenshot && attch?.body) {
			screenshot = path.resolve(this.options.playwrightOutputDir, `${test.id.replace(A_Z0_9_GI_REGEX(), '-')}-screenshot.png`);
			fs.mkdirSync(path.dirname(screenshot), { recursive: true });
			fs.writeFileSync(screenshot, attch.body);
		}
		// hygiene-ignore single-use -- Resolve the test ID before parsing attachments and assembling the result.
		const testId = loadTestId(test.location.file, testTitleParts(test), this.options.loadTesting.root);
		const attachedLoad = loadAttch(result.attachments);
		// hygiene-ignore single-use -- Capture the visual result before adding graded load measurements and mutating results.
		const norm: VisualResult = {
			...testIdentity(test, test.parent.project()?.name || test.titlePath().find(v => v.startsWith('root-')) || 'unknown', this.options.viewportCatalog),
			browserErrors: redactEvidence(diagnosticText(result.attachments, 'browser-diagnostics').join('\n')),
			duration: result.duration,
			error: redactEvidence(result.error?.message?.split('\n')[0] || ''),
			retry: result.retry,
			screenshot,
			status: normVisualStatus(result.status),
			terminalErrors: redactEvidence(this.terminalDiagnostics.get(result)?.join('\n') || ''),
			visual: screenshot ? 'Embedded' : result.attachments.some(v => v.name === 'visual-error') ? 'Capture failed' : 'No visual surface',
		};
		this.results.push(addLoadMeasurements(norm, testId, attachedLoad.measurements, attachedLoad.testBudget, this.options.loadTesting));
		// PERSIST THE TEST'S EXPECTED RESPONSIVE CAPTURES
		const identity = testIdentity(test, test.parent.project()?.name || test.titlePath().find(v => v.startsWith('root-')) || 'unknown', this.options.viewportCatalog);
		const stableTestGroup = screenshotTestGroup(test, test.parent.project()?.name || test.titlePath().find(v => v.startsWith('root-')) || 'unknown', this.options.viewportCatalog);
		const expectedViewports = this.expectedCaptureGroups.get(stableTestGroup) || new Set<string>();
		expectedViewports.add(identity.viewport);
		this.expectedCaptureGroups.set(stableTestGroup, expectedViewports);
		if (screenshot)
			this.screenshotCaptures.push(
				persistScreenshotCapture(path.resolve(this.options.screenshotsDirectory), {
					group: `${stableTestGroup}\u0000test-result`,
					key: 'test-result',
					title: identity.title,
					viewport: identity.viewport,
					viewportSize: identity.viewportSize,
					screenshot,
					retry: result.retry,
					runId: this.screenshotRunId,
					capturedAt: new Date().toISOString(),
				}),
			);

		// RESOLVE AND PERSIST EACH KEYED SCREENSHOT
		for (const capture of visualCaptureManifest(result.attachments)) {
			const img = result.attachments.find(i => i.name === capture.attachmentName && i.contentType === capture.contentType);
			if (!img) {
				this.runDiagnostics.push(`Missing screenshot attachment ${capture.attachmentName} for ${capture.key} (${identity.viewport}).`);
				continue;
			}
			let capturePath = img.path || '';
			if (!capturePath && img.body) {
				capturePath = path.resolve(this.options.screenshotsDirectory, 'attachments', `${test.id.replace(A_Z0_9_GI_REGEX(), '-')}-${capture.attachmentName}.${capture.contentType === 'image/png' ? 'png' : 'jpg'}`);
				fs.mkdirSync(path.dirname(capturePath), { recursive: true });
				fs.writeFileSync(capturePath, img.body);
			}
			if (!capturePath) {
				this.runDiagnostics.push(`Screenshot data unavailable for ${capture.key} (${identity.viewport}).`);
				continue;
			}
			this.screenshotCaptures.push(
				persistScreenshotCapture(path.resolve(this.options.screenshotsDirectory), {
					group: `${stableTestGroup}\u0000${capture.key}`,
					key: capture.key,
					title: redactEvidence(capture.title),
					viewport: identity.viewport,
					viewportSize: identity.viewportSize,
					screenshot: capturePath,
					retry: result.retry,
					runId: this.screenshotRunId,
					capturedAt: new Date().toISOString(),
				}),
			);
		}
		this.terminalDiagnostics.delete(result);
	}

	/**
	 * Emits interrupted results and writes the spreadsheet and slideshow artifacts.
	 *
	 * @return A promise that resolves after both report artifacts are written.
	 */
	async onEnd(): Promise<'failed' | void> {
		if (process.argv.includes('--list')) return;

		// REPRESENT TESTS THAT NEVER REACHED A RESULT CALLBACK
		for (const [id, test] of this.expectedTests) {
			if (this.completedTests.has(id)) continue;
			this.results.push({
				...testIdentity(test, test.parent.project()?.name || test.titlePath().find(v => v.startsWith('root-')) || 'unknown', this.options.viewportCatalog),
				browserErrors: '',
				duration: 0,
				error: 'Test did not start because an upstream dependency failed or the run was interrupted.',
				retry: 0,
				screenshot: '',
				status: 'interrupted',
				terminalErrors: '',
				visual: 'No visual surface',
			});
		}
		// OMIT EMPTY VISUAL EVIDENCE WITHOUT CHANGING TEST STATUS OR DIAGNOSTICS.
		for (const result of this.results) {
			if (!result.screenshot || !fs.existsSync(result.screenshot)) continue;
			try {
				if (await hasVisualContent(result.screenshot)) continue;
				this.runDiagnostics.push(`Uniform screenshot omitted for ${result.project} › ${result.title} (${result.viewport}).`);
				result.screenshot = '';
				result.visual = 'Uniform screenshot omitted';
			} catch (err) {
				this.runDiagnostics.push(`Could not inspect screenshot for ${result.project} › ${result.title} (${result.viewport}): ${err instanceof Error ? err.message : String(err)}`);
			}
		}
		const informativeCaptures: ScreenshotCapture[] = [];
		for (const capture of this.screenshotCaptures) {
			if (!capture.screenshot || !fs.existsSync(capture.screenshot)) continue;
			try {
				if (await hasVisualContent(capture.screenshot)) {
					informativeCaptures.push(capture);
					continue;
				}
				this.runDiagnostics.push(`Uniform screenshot omitted for ${capture.title} (${capture.viewport}).`);
				const key = createHash('sha256').update([capture.group, capture.key, capture.viewport].join('\0')).digest('hex');
				const dir = path.resolve(this.options.screenshotsDirectory);
				const recordFile = path.join(dir, `${key}.json`);
				if (fs.existsSync(recordFile)) {
					try {
						if ((JSON.parse(fs.readFileSync(recordFile, 'utf8')) as ScreenshotCapture).runId === this.screenshotRunId) {
							fs.rmSync(recordFile, { force: true });
							fs.rmSync(path.join(dir, `${key}${path.extname(capture.screenshot) || '.png'}`), { force: true });
						}
					} catch {
						// Keep malformed or unrelated historical records intact.
					}
				}
			} catch (err) {
				informativeCaptures.push(capture);
				this.runDiagnostics.push(`Could not inspect screenshot for ${capture.title} (${capture.viewport}): ${err instanceof Error ? err.message : String(err)}`);
			}
		}
		this.screenshotCaptures.splice(0, this.screenshotCaptures.length, ...informativeCaptures);

		// UPDATE THE LOGICAL RUN MARKER BEFORE WRITING ARTIFACTS
		if (!process.argv.includes('--list')) {
			const dir = path.resolve(this.options.screenshotsDirectory);
			const prev = readScreenshotRun(dir);
			const sameRun = prev?.runId === this.screenshotRunId ? prev : undefined;
			const expectedTestIds = [...new Set([...(sameRun?.expectedTestIds || []), ...this.expectedTests.keys()])].sort();
			const completedTestIds = [...new Set([...(sameRun?.completedTestIds || []), ...this.completedTests])].sort();
			writeScreenshotRun(dir, {
				collectionFinished: this.finalizeScreenshotRun,
				completedTestCount: Math.max(sameRun?.completedTestCount || 0, completedTestIds.length),
				completedTestIds,
				expectedTestCount: Math.max(sameRun?.expectedTestCount || 0, expectedTestIds.length),
				expectedTestIds,
				expectedCaptureGroups: [...this.expectedCaptureGroups].map(([g, v]) => ({ group: g, viewports: [...v] })),
				...(this.finalizeScreenshotRun ? { finishedAt: new Date().toISOString() } : {}),
				runId: this.screenshotRunId,
				startedAt: sameRun?.startedAt || this.screenshotRunStartedAt,
			});
		}
		const canonicalRoot = path.resolve(this.options.outputRoot);
		const isCanonicalRoot = path.basename(canonicalRoot) === 'results' && path.basename(path.dirname(canonicalRoot)) === 'tests';
		const runTempRoot = isCanonicalRoot ? path.join(path.dirname(canonicalRoot), '.staging', `reporting-run-${process.pid}-${randomUUID()}`) : this.options.outputRoot;
		const runDir = path.resolve(runTempRoot, new Date().toISOString().replace(/[:.]/g, '-'));
		fs.mkdirSync(runDir, { recursive: true });
		fs.mkdirSync(path.join(runDir, 'images'), { recursive: true });
		const browserResults = this.results.map((r, i) => {
			if (!r.screenshot || !fs.existsSync(r.screenshot)) return r;
			const dest = path.join(
				runDir,
				'images',
				`${String(i + 1).padStart(4, '0')}-${
					`${r.project}-${r.file}-${r.title}-${r.viewport}`
						.replace(/[^a-z0-9_-]+/gi, '-')
						.replace(/^-+|-+$/g, '')
						.toLowerCase() || 'screenshot'
				}.png`,
			);
			fs.copyFileSync(r.screenshot, dest);
			return { ...r, screenshot: dest };
		});
		const supplemental: { results: VisualResult[]; diagnostics: string[] } = { results: [], diagnostics: [] };
		if (this.options.supplementalResultsFile) {
			const supplementalFile = path.resolve(this.options.supplementalResultsFile);
			const unavailable = (err: string): VisualResult => ({
				browserErrors: '',
				duration: 0,
				error: err,
				file: path.basename(supplementalFile),
				groups: 'Supplemental results',
				project: 'supplemental',
				retry: 0,
				screenshot: '',
				status: 'interrupted',
				terminalErrors: '',
				title: 'Structured supplemental results unavailable',
				visual: 'No visual surface',
				viewport: 'supplemental',
				viewportSize: 'N/A',
			});
			if (!fs.existsSync(supplementalFile)) {
				supplemental.results.push(unavailable(`Supplemental results file was not found: ${supplementalFile}`));
			} else {
				try {
					const payload = JSON.parse(fs.readFileSync(supplementalFile, 'utf8')) as { complete?: unknown; results?: unknown; runDiagnostics?: unknown };
					supplemental.results = (Array.isArray(payload.results) ? payload.results : []).map((v): VisualResult => {
						const row = v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
						const rawDuration = Number(row.duration ?? row.duration_ms ?? 0);
						const result: VisualResult = {
							browserErrors: '',
							duration: Number.isFinite(rawDuration) && rawDuration >= 0 ? rawDuration : 0,
							error: redactEvidence(row.error),
							file: redactEvidence(row.file || path.basename(supplementalFile)),
							groups: redactEvidence(row.groups || row.file || 'Supplemental results'),
							project: redactEvidence(row.project || 'supplemental'),
							retry: Number(row.retry ?? 0) || 0,
							screenshot: '',
							status: normVisualStatus(String(row.status || 'failed')),
							terminalErrors: '',
							title: redactEvidence(row.title || 'Untitled supplemental result'),
							visual: 'No visual surface',
							viewport: 'supplemental',
							viewportSize: 'N/A',
						};
						if (!this.options.loadTesting.enabled) return result;
						return addLoadMeasurements(
							result,
							String(
								row.loadTestId ||
									row.testId ||
									loadTestId(
										String(row.file || path.basename(supplementalFile)),
										[String(row.groups || ''), String(row.title || 'Untitled supplemental result')].filter(Boolean).flatMap(p => p.split(' › ')),
										this.options.loadTesting.root,
									),
							),
							Array.isArray(row.loadMeasurements)
								? row.loadMeasurements.flatMap((m): LoadMeasurementInput[] => {
										if (!m || typeof m !== 'object') return [];
										const measurement = m as Record<string, unknown>;
										if (typeof measurement.name !== 'string' || !measurement.name.trim() || !['page', 'operation'].includes(String(measurement.kind))) return [];
										if (typeof measurement.durationMs !== 'number' || !Number.isFinite(measurement.durationMs) || measurement.durationMs < 0) return [];
										let budget: LoadBudgetOverride | undefined;
										try {
											if (measurement.budget && typeof measurement.budget === 'object') budget = validLoadBudgetOverride(measurement.budget as LoadBudgetOverride);
										} catch {
											return [];
										}
										return [{ name: redactEvidence(measurement.name), kind: measurement.kind as LoadMeasurementInput['kind'], durationMs: measurement.durationMs, ...(budget ? { budget } : {}) }];
									})
								: [],
							row.testBudget && typeof row.testBudget === 'object' ? validLoadBudgetOverride(row.testBudget as LoadBudgetOverride) : undefined,
							this.options.loadTesting,
						);
					});
					if (payload.complete === false) supplemental.results.unshift(unavailable('The supplemental test run reported an incomplete result inventory.'));
					supplemental.diagnostics = Array.isArray(payload.runDiagnostics) ? payload.runDiagnostics.map(redactEvidence) : [];
				} catch (err) {
					supplemental.results = [unavailable(`Could not read supplemental results: ${err instanceof Error ? err.message : String(err)}`)];
					supplemental.diagnostics = [];
				}
			}
		}
		// hygiene-ignore single-use -- Snapshot combined results before asynchronous report writes and final budget grading.
		const results = [...browserResults, ...supplemental.results];
		const loadCounts = loadGradeCounts(results.flatMap(r => r.loadMeasurements || []));
		if (isCanonicalRoot) {
			await this.writeCanonicalArtifacts(results);
			fs.rmSync(runTempRoot, { recursive: true, force: true });
			process.stdout.write(`Test slideshow: ${path.join(canonicalRoot, this.options.slideshowFile)}\n`);
			process.stdout.write(`Test spreadsheet: ${path.join(canonicalRoot, this.options.reportFile)}\n`);
			if (this.options.loadTesting.enabled) process.stdout.write(`Load budgets: ${loadCounts.pass} pass, ${loadCounts.warning} warning, ${loadCounts.fail} fail.\n`);
			return loadCounts.fail ? 'failed' : undefined;
		}
		const spreadsheet = path.join(runDir, this.options.reportFile);
		const slideshow = path.join(runDir, this.options.slideshowFile);
		await writeSpreadsheet(spreadsheet, {
			featureFiles: [...new Set([...this.options.featureFiles, ...supplemental.results.map(r => r.file)])],
			projects: [
				...this.options.projects,
				...[
					...supplemental.results.reduce((p, r) => {
						p.set(r.project, new Set([...(p.get(r.project) || []), r.file]));
						return p;
					}, new Map<string, Set<string>>()),
				].map(([n, c]) => ({ name: n, configuredFiles: [...c] })),
			],
			results: [...browserResults, ...supplemental.results],
			runDiagnostics: [...this.runDiagnostics.map(redactEvidence), ...supplemental.diagnostics],
			loadTestingEnabled: this.options.loadTesting.enabled,
		});
		if (this.options.screenshotOnlySlideshow && !this.finalizeScreenshotRun) process.stdout.write('Screenshot slideshow deferred until the logical run is finalized.\n');
		else {
			if (this.options.screenshotOnlySlideshow) await writeScreenshotSlideshowFromDir(path.resolve(this.options.screenshotsDirectory), slideshow, { currentRunId: this.screenshotRunId });
			else await writeSlideshow(slideshow, this.options.loadTesting.enabled ? [...browserResults, ...supplemental.results] : browserResults, { loadTestingEnabled: this.options.loadTesting.enabled });
			process.stdout.write(`Test slideshow: ${slideshow}\n`);
		}
		process.stdout.write(`Test spreadsheet: ${spreadsheet}\n`);
		if (this.options.loadTesting.enabled) process.stdout.write(`Load budgets: ${loadCounts.pass} pass, ${loadCounts.warning} warning, ${loadCounts.fail} fail.\n`);
		return loadCounts.fail ? 'failed' : undefined;
	}
}
export { diagnosticCount };
