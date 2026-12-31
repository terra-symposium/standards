/**
 * packages/reporting/src/lib/slideshow.ts
 * Slideshow evidence writer for screenshot-backed test runs.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { colors as terraColors, invert } from '@terra-symposium/styling';
import { createRequire } from 'node:module';
import { loadGradeCounts } from './load-testing.js';
import { diagnosticCount, isVisualNotApplicable } from './core.js';
import { neutralizeApplicationMetadata } from './metadata.js';

// DATA
import { VISUAL_VIEWPORTS } from './viewports.js';

// TYPES
import type { VisualResult } from './core.js';

const require = createRequire(import.meta.url);

/*//////////////////////////////////////////////////
TYPES
//////////////////////////////////////////////////*/

/**
 * Minimal presentation surface required from the slideshow library.
 */
type Presentation = {
	layout: string;
	author: string;
	company: string;
	subject: string;
	title: string;
	theme: Record<string, string>;
	ShapeType: { line: string; roundRect: string };
	addTable: (rows: unknown[][], opts: Record<string, unknown>) => void;
	/**
	 * Minimal slide surface used by the writer's runtime-compatible adapter.
	 */
	addSlide: () => {
		background: { color: string };
		addText: (text: string, opts: Record<string, unknown>) => void;
		addShape: (shape: string, opts: Record<string, unknown>) => void;
		addImage: (opts: Record<string, unknown>) => void;
		addNotes: (notes: string) => void;
	};
	writeFile: (opts: { fileName: string }) => Promise<string>;
};
/**
 * Styling tokens translated to the format expected by the PowerPoint writer.
 */
type TerraDocBrand = {
	colors: {
		ink: string;
		line: string;
		muted: string;
		paper: string;
		primaryStrong: string;
		primarySoft: string;
		secondary: string;
	};
	fonts: { body: string };
};
/**
 * Office-compatible hex colors used to keep slide layout code independent of brand tokens.
 */
type ReportColors = {
	accent: string;
	ink: string;
	line: string;
	muted: string;
	surface: string;
	secondary: string;
	selected: string;
};

/**
 * Holds screenshot dimensions and review cues for one slide image.
 */
type ImgReview = { cues: string[]; height: number; width: number };

/**
 * Optional visible and metadata overrides for a slideshow artifact.
 */
export type SlideshowOpts = {
	title?: string;
	author?: string;
	company?: string;
	subject?: string;
	loadTestingEnabled?: boolean;
	allAttempts?: boolean;
};

/**
 * A named screenshot collected by the shared Playwright visual-capture fixture.
 */
export type ScreenshotCapture = {
	/**
	 * Stable test- and application-scoped group key shared across viewports.
	 */
	group: string;
	/**
	 * Stable capture key shared across responsive projects.
	 */
	key: string;
	/**
	 * Human-readable scenario label shown above its screenshot group.
	 */
	title: string;
	/**
	 * Responsive viewport name.
	 */
	viewport: string;
	/**
	 * Human-readable viewport dimensions.
	 */
	viewportSize: string;
	/**
	 * Accessible screenshot file.
	 */
	screenshot: string;
	/**
	 * Retry number used to select the final capture for each viewport.
	 */
	retry?: number;
	/**
	 * Run that produced this capture. Missing IDs identify legacy evidence.
	 */
	runId?: string;
	/**
	 * Time this capture was persisted.
	 */
	capturedAt?: string;
	/**
	 * True when the capture predates the latest run marker in its directory.
	 */
	historical?: boolean;
	/**
	 * True when this capture belongs to the active run and that run has not finalized.
	 */
	incomplete?: boolean;
};

/**
 * Presentation metadata and optional logical-run selection for screenshot-only captures.
 */
export type ScreenshotSlideshowOpts = {
	title?: string;
	author?: string;
	company?: string;
	subject?: string;
	/**
	 * Restrict a directory rebuild to this run; omit it to include historical captures.
	 */
	currentRunId?: string;
	/**
	 * Internal finalizing writer may render its pending current run before the marker is committed.
	 */
	finalizing?: boolean;
	/**
	 * Restrict a directory-tree rebuild to one or more current run IDs per top-level repository folder.
	 */
	currentRunIdsBySource?: Record<string, string | string[]>;
};

/**
 * One repository's durable screenshot directory and optional exact Playwright run.
 */
export type ScreenshotDirSrc = {
	label: string;
	directory: string;
	runId?: string;
};

/**
 * Semantic tonal surfaces from Styling's native presentation guide, rather than the randomized hue.
 * Keep failure and caution recognizable across generated reports.
 */
const STATUS_TONES = {
	failure: { fill: 'FFF1F2', border: 'FDA4AF', text: '881337' },
	caution: { fill: 'FFFBEB', border: 'FCD34D', text: '78350F' },
};

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

/**
 * Normalizes a CSS hex color for the Office presentation API.
 *
 * @param val CSS hex color, with or without its leading `#`.
 *
 * @return Uppercase hexadecimal digits without the leading `#`.
 */
const officeColor = (val: string): string => val.replace(/^#/, '').toUpperCase();
/**
 * Converts space-separated RGB channels into a padded CSS hex color.
 *
 * @param channels RGB channel values separated by spaces.
 *
 * @return Hex color including its leading `#`.
 */
const hexColor = (channels: string): string =>
	`#${channels
		.split(' ')
		.map(c => Math.round(Number(c)).toString(16).padStart(2, '0'))
		.join('')}`;
/**
 * Creates the low-saturation report palette from Styling's shared hue generator.
 *
 * @return A randomized Terra palette and body font for one generated presentation.
 */
const createDocBrand = (): TerraDocBrand => {
	const hue = Math.random() * 300;
	const opts = { accentChroma: 0.04 };
	const [primary] = terraColors(hue, opts);
	const [secondary] = terraColors(invert(hue), opts);
	return {
		colors: {
			ink: hexColor(primary.light[11]),
			line: hexColor(primary.light[5]),
			muted: hexColor(primary.light[10]),
			paper: hexColor(primary.light[0]),
			primaryStrong: hexColor(primary.light[10]),
			primarySoft: hexColor(primary.light[1]),
			secondary: hexColor(secondary.light[8]),
		},
		fonts: { body: 'Authentic Sans' },
	};
};
/**
 * Maps the shared Terra document brand colors to slideshow palette names.
 *
 * @param brand Styling colors and fonts selected for the generated document.
 *
 * @return Palette entries normalized for the Office presentation API.
 */
const reportColors = (brand: TerraDocBrand): ReportColors => ({
	accent: officeColor(brand.colors.primaryStrong),
	ink: officeColor(brand.colors.ink),
	line: officeColor(brand.colors.line),
	muted: officeColor(brand.colors.muted),
	surface: officeColor(brand.colors.paper),
	secondary: officeColor(brand.colors.secondary),
	selected: officeColor(brand.colors.primarySoft),
});
/**
 * Shared left-aligned heading treatment for every report slide.
 *
 * @param slide Slide that receives the heading.
 * @param text Heading text shown at the top-left of the slide.
 * @param colors Resolved presentation palette used for the heading color.
 * @param fontSize Heading size in points, defaulting to the report title size.
 */
const addReportTitle = (slide: ReturnType<Presentation['addSlide']>, text: string, colors: ReportColors, fontSize = 24): void => {
	slide.addText(text, {
		color: colors.ink,
		fontFace: 'Authentic Sans',
		fontSize,
		fit: 'shrink',
		margin: 0,
		x: 0.55,
		y: 0.4,
		w: 12.2,
		h: 0.5,
	});
};
/**
 * Derives visual-review prompts from screenshot dimensions and test diagnostics.
 *
 * @param file Screenshot path used for dimension analysis.
 * @param r Result metadata and diagnostics used to derive review cues.
 *
 * @return Screenshot dimensions and prompts for visual review.
 */
const reviewImg = async (file: string, r: VisualResult): Promise<ImgReview> => {
	const metadata = await sharp(file).metadata();
	const width = metadata.width || 0;
	const height = metadata.height || 0;
	const cues: string[] = [];
	if (height > width * 2.2) cues.push('Long full-page capture: inspect vertical rhythm, repeated whitespace, and section transitions.');
	if (r.viewport !== 'xl') cues.push(`Responsive capture: inspect breakpoint changes at ${r.viewportSize}, especially wrapping, navigation, grids, and overflow.`);
	if (r.browserErrors) cues.push('Browser diagnostics were captured; check whether the visible surface reflects the reported error.');
	if (r.terminalErrors) cues.push('Terminal diagnostics were captured; compare the visible state with the runtime warning or failure.');
	if (r.status !== 'passed') cues.push(`Test status is ${r.status}; confirm whether the visible defect is causal or incidental.`);
	if (!cues.length) cues.push('Inspect alignment, text wrapping, control density, whitespace, and visual hierarchy for issues not covered by assertions.');
	return { cues, height, width };
};
/**
 * Fits an image into a bounded slide region while preserving its aspect ratio.
 *
 * @param width Source image width.
 * @param height Source image height.
 * @param x Left edge of the target region.
 * @param y Top edge of the target region.
 * @param maxWidth Maximum target width.
 * @param maxHeight Maximum target height.
 *
 * @return Positioned dimensions that fit inside the target region.
 */
const fitImg = (width: number, height: number, x: number, y: number, maxWidth: number, maxHeight: number): { h: number; w: number; x: number; y: number } => {
	const scale = Math.min(maxWidth / Math.max(width, 1), maxHeight / Math.max(height, 1));
	const fittedWidth = width * scale;
	const fittedHeight = height * scale;
	return {
		h: fittedHeight,
		w: fittedWidth,
		x: x + (maxWidth - fittedWidth) / 2,
		y: y + (maxHeight - fittedHeight) / 2,
	};
};
/**
 * Crops a tall screenshot into a slide-friendly preview while retaining the original in notes.
 *
 * @param file Screenshot path to preview.
 * @param viewportSize Rendered viewport dimensions, formatted as width-by-height.
 *
 * @return Base64 image data and preview dimensions.
 */
const previewImg = async (file: string, viewportSize: string): Promise<{ data: string; height: number; width: number }> => {
	const metadata = await sharp(file).metadata();
	const width = metadata.width || 1;
	const [viewportWidth, viewportHeight] = viewportSize.split('×').map(v => Number.parseInt(v, 10));
	const height = Math.min(metadata.height || 1, Math.max(1, viewportWidth && viewportHeight ? Math.round((width * viewportHeight) / viewportWidth) : Math.round(width / 0.38)));
	return {
		data: `data:image/png;base64,${(await sharp(file).extract({ height, left: 0, top: 0, width }).png().toBuffer()).toString('base64')}`,
		height,
		width,
	};
};
/**
 * Sorts responsive results by their rendered viewport width.
 *
 * @param r Result whose viewport label should be parsed.
 *
 * @return Numeric viewport width, or a final sort value when unavailable.
 */
const viewportWidth = (r: VisualResult): number => Number.parseInt(r.viewportSize.split('×')[0] || '', 10) || Number.MAX_SAFE_INTEGER;
/**
 * Returns the highest-priority load grade recorded for one result.
 *
 * @param r Result whose load measurements are summarized.
 *
 * @return `fail`, `warning`, or `pass`, or an empty string when no grade exists.
 */
const resultLoadGrade = (r: VisualResult): string => {
	const counts = loadGradeCounts(r.loadMeasurements || []);
	return counts.fail ? 'fail' : counts.warning ? 'warning' : counts.pass ? 'pass' : '';
};
/**
 * Formats recorded milliseconds as seconds for visible, consistent evidence.
 *
 * @param durationMs Recorded duration; undefined when no measurement exists.
 * @return A two-decimal seconds caption or an explicit missing placeholder.
 */
const secondsLabel = (durationMs?: number): string => (durationMs !== undefined && Number.isFinite(durationMs) && durationMs >= 0 ? (durationMs / 1000).toFixed(2) + ' s' : '--');
/**
 * Describes test duration separately from the slowest actual page/operation load.
 *
 * @param result Test result containing measured duration and named load operations.
 * @return A compact caption that never substitutes test duration for page load.
 */
const timingCaption = (result: VisualResult): string => {
	const loads = (result.loadMeasurements || []).filter(m => m.kind !== 'test' && Number.isFinite(m.durationMs) && m.durationMs >= 0);
	return `Test: ${secondsLabel(result.status === 'skipped' || (result.status === 'interrupted' && result.duration === 0) ? undefined : result.duration)}  ·  Load (max): ${secondsLabel(loads.length ? Math.max(...loads.map(m => m.durationMs)) : undefined)}`;
};
/**
 * Determines whether the viewport result contains a time-limit warning.
 *
 * @param result Final result including measured timing grades and timeout status.
 * @return True when at least one measurement exceeds a configured threshold or the test timed out.
 */
const isSlow = (result: VisualResult): boolean => result.status === 'timedOut' || (result.loadMeasurements || []).some(m => m.grade !== 'pass');

/**
 * Counts timing and diagnostic warning items without counting a recorded test timeout twice.
 *
 * @param result Final viewport evidence.
 * @return Over-budget measurement count, diagnostic line count, and unrepresented timeout count.
 */
const warningCount = (result: VisualResult): number => {
	const measurements = loadGradeCounts(result.loadMeasurements || []);
	return (
		measurements.warning +
		measurements.fail +
		diagnosticCount(result.browserErrors) +
		diagnosticCount(result.terminalErrors) +
		Number(result.status === 'timedOut' && !(result.loadMeasurements || []).some(m => m.kind === 'test' && m.grade !== 'pass'))
	);
};
/**
 * Builds the review copy and diagnostics retained in speaker notes.
 *
 * @param r Result metadata and diagnostics to describe.
 * @param review Screenshot review cues to include.
 *
 * @return Text retained exclusively in speaker notes.
 */
const slideCopy = (r: VisualResult, review: ImgReview): string => {
	const grade = resultLoadGrade(r);
	const lines = [
		`${r.project} · ${r.viewport} · ${r.viewportSize}`,
		r.groups || r.file,
		...(r.description ? [`Description: ${r.description}`] : []),
		...(r.visualApplicability ? [`Visual applicability: ${r.visualApplicability}${r.visualApplicabilityReason ? ` — ${r.visualApplicabilityReason}` : ''}`] : []),
		`Recorded evidence: ${r.visual}`,
		`Status: ${r.status} · retry ${r.retry} · ${timingCaption(r)}${grade ? ` · Load: ${grade}` : ''}`,
		...(r.loadMeasurements || []).map(i => `Load ${i.kind}: ${i.name} — ${secondsLabel(i.durationMs)} (${i.grade}; warn ${secondsLabel(i.budget.warnMs)} / fail ${secondsLabel(i.budget.failMs)})`),
		'',
		...review.cues.map(c => `• ${c}`),
	];
	if (r.error) lines.push('', `Test error: ${r.error}`);
	if (r.browserErrors) lines.push('', `Browser: ${r.browserErrors}`);
	if (r.terminalErrors) lines.push('', `Terminal: ${r.terminalErrors}`);
	return lines.join('\n');
};
/**
 * Distinguish nonstandard named acceptance evidence from canonical six-viewpoint cells.
 *
 * @param result Recorded viewport identity and dimensions.
 *
 * @return Whether this is supplemental evidence.
 */
const supplementalResult = (result: VisualResult): boolean => {
	const s = VISUAL_VIEWPORTS[result.viewport as keyof typeof VISUAL_VIEWPORTS];
	return !s || result.viewportSize !== s.width + '×' + s.height;
};

/**
 * Adds a responsive comparison slide for results sharing one test identity.
 *
 * @param presentation Presentation receiving the slide.
 * @param group Results for the same test across one or more viewports.
 * @param slideNum One-based slide number shown in the title.
 * @param colors Palette used for slide surfaces, labels, and separators.
 * @param pageLabel Supplemental page identity, if applicable.
 *
 * @return A promise that resolves after the comparison slide is added.
 */
const addResponsiveSlide = async (presentation: Presentation, group: readonly VisualResult[], slideNum: number, colors: ReportColors, pageLabel = ''): Promise<void> => {
	const first = group[0];
	if (!first) return;
	const slide = presentation.addSlide();
	// The slide carries status; every viewport card remains a neutral evidence surface.
	const testFails = group.filter(r => r.status === 'failed' || r.status === 'timedOut').length;
	const timingFails = group.filter(r => resultLoadGrade(r) === 'fail').length;
	const warnings = group.reduce((c, r) => c + warningCount(r), 0);
	const interrupted = group.filter(r => r.status === 'interrupted').length;
	const skipped = group.filter(r => r.status === 'skipped').length;
	const tone = testFails ? STATUS_TONES.failure : timingFails || warnings || interrupted ? STATUS_TONES.caution : { fill: colors.surface, border: colors.line, text: colors.accent };
	slide.background = { color: tone.fill };
	addReportTitle(slide, `${String(slideNum).padStart(3, '0')}  ${first.title}`, colors, 24);
	slide.addText(`${first.project} · ${first.file} · responsive evidence${pageLabel ? ' · ' + pageLabel : ''}`, {
		color: colors.muted,
		fontFace: 'Authentic Sans',
		fontSize: 10,
		fit: 'shrink',
		margin: 0,
		x: 0.55,
		y: 0.93,
		w: 6.55,
		h: 0.24,
	});
	slide.addText(
		`${testFails} test failure${testFails === 1 ? '' : 's'} · ${timingFails} timing failure${timingFails === 1 ? '' : 's'} · ${warnings} warning${warnings === 1 ? '' : 's'}${skipped ? ` · ${skipped} skipped` : ''}${interrupted ? ` · ${interrupted} interrupted` : ''}`,
		{
			align: 'right',
			bold: true,
			color: tone.text,
			fontFace: 'Authentic Sans',
			fontSize: 10,
			fit: 'shrink',
			margin: 0,
			x: 7.05,
			y: 0.93,
			w: 5.7,
			h: 0.24,
		},
	);
	// Legacy reports have no description annotation; display recorded test hierarchy, not invented copy.
	slide.addText(group.find(r => r.description?.trim())?.description || first.groups || first.file, {
		color: colors.ink,
		fontFace: 'Authentic Sans',
		fontSize: 11,
		fit: 'shrink',
		margin: 0,
		x: 0.55,
		y: 1.22,
		w: 12.2,
		h: 0.32,
	});
	slide.addShape(presentation.ShapeType.line, {
		line: {
			color: tone.border,
			width: testFails || timingFails || warnings || interrupted ? 2 : 0.8,
		},
		x: 0.55,
		y: 1.64,
		w: 12.2,
		h: 0,
	});
	const notes: string[] = [
		`Slide summary: ${testFails}/${group.length} viewport test failures; ${timingFails}/${group.length} viewport timing failures (hard load budget); ${warnings} warning items; ${skipped} skipped; ${interrupted} interrupted.`,
		'Test failures include failed and timed-out test outcomes. Timing failures count viewports with at least one hard-budget breach, even when the test passed; the two counts can overlap. Warnings count over-budget timing measurements (including hard timing failures), browser and terminal diagnostic lines, plus timeouts without an over-budget test-duration measurement. Counts are final recorded retries, not distinct root causes.',
	];
	const gap = 0.12;
	const cols = Math.min(3, group.length);
	const rows = Math.ceil(group.length / cols);
	const width = (12.55 - gap * (cols - 1)) / cols;
	const height = (5.36 - gap * (rows - 1)) / rows;
	for (const [idx, r] of group.entries()) {
		const x = 0.38 + (idx % cols) * (width + gap);
		const y = 1.72 + Math.floor(idx / cols) * (height + gap);
		slide.addShape(presentation.ShapeType.roundRect, {
			fill: { color: colors.surface },
			line: { color: colors.line, width: 1 },
			x,
			y,
			w: width,
			h: height,
			rectRadius: 0.04,
		});
		slide.addText(`${r.viewport} · ${r.viewportSize}`, {
			color: colors.accent,
			fontFace: 'Authentic Sans',
			fontSize: 9,
			bold: true,
			margin: 0,
			x: x + 0.12,
			y: y + 0.1,
			w: width - 1.0,
			h: 0.2,
		});
		if (isSlow(r)) {
			slide.addText('⚠️', {
				color: STATUS_TONES.caution.text,
				fontFace: 'Segoe UI Emoji',
				fontSize: 10,
				margin: 0,
				x: x + width - 0.83,
				y: y + 0.09,
				w: 0.25,
				h: 0.23,
			});
			slide.addText('Slow', {
				color: STATUS_TONES.caution.text,
				fontFace: 'Authentic Sans',
				fontSize: 9,
				bold: true,
				margin: 0,
				x: x + width - 0.58,
				y: y + 0.1,
				w: 0.46,
				h: 0.2,
			});
		}
		slide.addText(timingCaption(r), {
			color: colors.ink,
			fontFace: 'Authentic Sans',
			fontSize: 8,
			margin: 0,
			x: x + 0.12,
			y: y + 0.31,
			w: width - 0.24,
			h: 0.2,
		});
		const preview = r.screenshot && fs.existsSync(r.screenshot) ? await previewImg(r.screenshot, r.viewportSize).catch(() => undefined) : undefined;
		if (preview) {
			// hygiene-ignore single-use -- Read review metadata before adding the image; a rejected metadata read must not mutate the selected slide before the report writer handles failure.
			const review = await reviewImg(r.screenshot, r);
			slide.addImage({
				data: preview.data,
				...fitImg(preview.width, preview.height, x + 0.08, y + 0.55, width - 0.16, height - 0.63),
			});
			notes.push(`${r.viewport}: browser screenshot images/${path.basename(r.screenshot)}\n${slideCopy(r, review)}`);
		} else {
			const evidence = isVisualNotApplicable(r) ? 'NO VISUAL SURFACE' : r.screenshot && fs.existsSync(r.screenshot) ? 'SCREENSHOT UNREADABLE' : 'SCREENSHOT MISSING';
			slide.addText(evidence, {
				align: 'center',
				color: isVisualNotApplicable(r) ? colors.muted : colors.secondary,
				fontFace: 'Authentic Sans',
				fontSize: 12,
				x: x + 0.2,
				y: y + height / 2 - 0.14,
				w: width - 0.4,
				h: 0.28,
			});
			notes.push(`${r.viewport}: ${evidence.toLowerCase()}\n${slideCopy(r, { cues: [], height: 0, width: 0 })}`);
		}
	}
	slide.addNotes(notes.join('\n\n'));
};
/**
 * Reads persisted screenshot records and labels captures outside the latest run as historical.
 *
 * @param dir Directory containing capture records and the optional run marker.
 * @param currRunId Run ID or IDs considered current; when omitted, the marker's run is selected.
 *
 * @return Valid captures with resolved image paths and current, historical, or incomplete provenance.
 */
export const readScreenshotCapturesFromDir = (dir: string, currRunId?: string | readonly string[]): ScreenshotCapture[] => {
	if (!fs.existsSync(dir)) return [];
	let markerRunId: string | undefined;
	let collectionFinished: boolean | undefined;
	const currRunIds = new Set(typeof currRunId === 'string' ? [currRunId] : currRunId || []);
	let currCaptureGroups: Map<string, Set<string>> | undefined;
	try {
		const run = JSON.parse(fs.readFileSync(path.join(dir, '.terra-playwright-run.json'), 'utf8')) as {
			runId: string;
			collectionFinished?: boolean;
			expectedCaptureGroups?: Array<{ group: string; viewports: string[] }>;
		};
		markerRunId = run.runId;
		collectionFinished = run.collectionFinished;
		if (!currRunIds.size) currRunIds.add(run.runId);
		if (currRunIds.has(run.runId) && Array.isArray(run.expectedCaptureGroups))
			currCaptureGroups = new Map(
				run.expectedCaptureGroups
					.filter(i => i && typeof i.group === 'string' && Array.isArray(i.viewports) && i.viewports.every(v => typeof v === 'string'))
					.map(({ group: g, viewports: v }) => [g, new Set(v)]),
			);
	} catch {
		// Legacy folders have no current-run marker; their captures are historical.
	}
	return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e): ScreenshotCapture[] => {
		if (!e.isFile() || !e.name.endsWith('.json')) return [];
		try {
			const row: unknown = JSON.parse(fs.readFileSync(path.join(dir, e.name), 'utf8'));
			if (!row || typeof row !== 'object') return [];
			const capture = row as Record<string, unknown>;
			if (
				typeof capture.group !== 'string' ||
				typeof capture.key !== 'string' ||
				typeof capture.title !== 'string' ||
				typeof capture.viewport !== 'string' ||
				typeof capture.viewportSize !== 'string' ||
				typeof capture.screenshot !== 'string'
			)
				return [];
			const group = capture.group;
			const viewport = capture.viewport;
			const captureRunId = typeof capture.runId === 'string' ? capture.runId : undefined;
			const currTest =
				currCaptureGroups?.size && captureRunId === markerRunId
					? [...currCaptureGroups].some(([e, v]) => group.startsWith(`${e}\u0000`) && v.has(viewport))
					: currCaptureGroups && captureRunId === markerRunId
						? false
						: true;
			return [
				{
					group: capture.group,
					key: capture.key,
					title: capture.title,
					viewport: capture.viewport,
					viewportSize: capture.viewportSize,
					screenshot: path.isAbsolute(capture.screenshot)
						? capture.screenshot
						: ([path.resolve(dir, capture.screenshot), path.resolve(capture.screenshot)].find(c => fs.existsSync(c)) ?? path.resolve(dir, capture.screenshot)),
					retry: typeof capture.retry === 'number' ? capture.retry : 0,
					runId: typeof capture.runId === 'string' ? capture.runId : undefined,
					capturedAt: typeof capture.capturedAt === 'string' ? capture.capturedAt : undefined,
					historical: !captureRunId || !currRunIds.has(captureRunId) || !currTest,
					incomplete: typeof captureRunId === 'string' && captureRunId === markerRunId && currRunIds.has(captureRunId) && collectionFinished === false && currTest,
				},
			];
		} catch {
			return [];
		}
	});
};
// hygiene-ignore single-use -- Keep the documented addLoadSummarySlide declaration so its parameter and return contract remains attached.
/**
 * Adds a run-level load summary slide and names the slowest measurements.
 *
 * @param presentation Presentation receiving the summary slide.
 * @param results Results whose load measurements are summarized.
 * @param colors Palette used for the summary slide's background and text.
 */
const addLoadSummarySlide = (presentation: Presentation, results: readonly VisualResult[], colors: ReportColors): void => {
	const measurements = results.flatMap(r => (r.loadMeasurements || []).map(m => ({ result: r, measurement: m })));
	const counts = loadGradeCounts(measurements.map(({ measurement: m }) => m));
	const slowest = [...measurements].sort((a, b) => b.measurement.durationMs - a.measurement.durationMs).slice(0, 6);
	const slide = presentation.addSlide();
	slide.background = { color: colors.surface };
	addReportTitle(slide, 'Load timing summary', colors);
	slide.addText(`${measurements.length} measurements   ·   ${counts.pass} pass   ·   ${counts.warning} warning   ·   ${counts.fail} fail`, {
		color: colors.accent,
		fontFace: 'Authentic Sans',
		fontSize: 17,
		margin: 0,
		x: 0.58,
		y: 1.18,
		w: 12.1,
		h: 0.35,
	});
	slide.addText(
		measurements.length
			? 'Each test slide shows its recorded duration and maximum measured page/operation load. Amber indicates timing-budget breaches or diagnostic warnings; rose indicates failed or timed-out tests. Hard timing-budget breaches still fail the timing gate independently of test outcomes. View individual measurements, thresholds, and failure details in speaker notes.'
			: 'Load timings: -- (no measurements collected).',
		{
			color: colors.ink,
			fontFace: 'Authentic Sans',
			fontSize: 16,
			fit: 'shrink',
			margin: 0,
			x: 0.58,
			y: 2.05,
			w: 11.7,
			h: 1.2,
		},
	);
	slide.addNotes(
		slowest.length
			? `Slowest measurements\n${slowest.map(({ result: r, measurement: m }) => `${m.grade.toUpperCase()}  ${secondsLabel(m.durationMs)}  ${r.file} · ${r.title} · ${m.name}`).join('\n')}`
			: 'No measurements collected.',
	);
};
/**
 * Writes screenshot-backed results as single-viewport or responsive review slides.
 *
 * @param file Output path for the slideshow artifact.
 * @param results Normalized results to group and render.
 * @param opts Optional visible title and document metadata overrides.
 *
 * @return A promise that resolves after the slideshow has been written.
 */
export const writeSlideshow = async (file: string, results: readonly VisualResult[], opts: SlideshowOpts = {}): Promise<void> => {
	const brand = createDocBrand();
	const colors = reportColors(brand);
	const presentation = new /* The runtime package is CommonJS while NodeNext exposes its constructor through a namespace type. */ (require('pptxgenjs') as new () => Presentation)();
	presentation.layout = 'LAYOUT_WIDE';
	presentation.theme = {
		headFontFace: brand.fonts.body,
		bodyFontFace: brand.fonts.body,
		lang: 'en-AU',
	};
	presentation.author = opts.author || 'Test evidence reporter';
	presentation.company = opts.company || 'Test evidence';
	presentation.subject = opts.subject || 'Screenshot evidence and UI review prompts';
	presentation.title = opts.title || 'Test evidence slideshow';
	let slideNum = 0;
	if (opts.loadTestingEnabled ?? results.some(r => !!r.loadMeasurements?.length)) {
		addLoadSummarySlide(presentation, results, colors);
		slideNum += 1;
	}

	// GROUP RESULTS BY TEST IDENTITY AND SELECT THE FINAL RETRY PER VIEWPORT
	const groups = new Map<string, VisualResult[]>();
	for (const r of results) {
		const key = JSON.stringify([r.project, r.file, r.groups, r.title, ...(opts.allAttempts ? [r.retry, supplementalResult(r)] : [])]);
		groups.set(key, [...(groups.get(key) || []), r]);
	}
	for (const group of groups.values()) {
		const byViewport = new Map<string, VisualResult>();
		for (const result of group) {
			const prev = byViewport.get(result.viewport);
			if (!prev || result.retry >= prev.retry) byViewport.set(result.viewport, result);
		}
		const ordered = [...byViewport.values()].sort((a, b) => viewportWidth(a) - viewportWidth(b));
		for (let i = 0; i < ordered.length; i += 6) {
			await addResponsiveSlide(
				presentation,
				ordered.slice(i, i + 6),
				++slideNum,
				colors,
				opts.allAttempts && supplementalResult(ordered[i]) ? `Supplemental ${Math.floor(i / 6) + 1}/${Math.ceil(ordered.length / 6)}` : '',
			);
		}
	}

	// ENSURE EMPTY RUNS STILL PRODUCE A REVIEWABLE DECK
	if (!slideNum) {
		const slide = presentation.addSlide();
		slide.background = { color: colors.surface };
		addReportTitle(slide, 'Test evidence slideshow', colors);
		slide.addText('No browser test results were collected in this run.', {
			color: colors.ink,
			fontFace: 'Authentic Sans',
			fontSize: 16,
			x: 0.55,
			y: 1.05,
			w: 12.2,
			h: 0.5,
		});
	}

	// WRITE THE DECK WITHOUT SEPARATE TIMING DETAILS; THEY REMAIN IN THE TEST NOTES.
	await presentation.writeFile({ fileName: file });
	await neutralizeApplicationMetadata(file);
};
/**
 * Writes keyed Playwright screenshots as responsive comparison slides with run provenance labels.
 *
 * @param file Output path for the slideshow artifact.
 * @param captures Screenshots collected across test projects and viewports.
 * @param opts Optional presentation metadata overrides.
 *
 * @return A promise that resolves after the screenshot-backed slideshow has been written.
 */
export const writeScreenshotSlideshow = async (file: string, captures: readonly ScreenshotCapture[], opts: ScreenshotSlideshowOpts = {}): Promise<void> => {
	if (!captures.length) throw new Error('No keyed Playwright screenshots were captured for the screenshot slideshow.');
	const brand = createDocBrand();
	const colors = reportColors(brand);
	const presentation = new /* The runtime package is CommonJS while NodeNext exposes its constructor through a namespace type. */ (require('pptxgenjs') as new () => Presentation)();
	presentation.layout = 'LAYOUT_WIDE';
	presentation.theme = {
		headFontFace: brand.fonts.body,
		bodyFontFace: brand.fonts.body,
		lang: 'en-AU',
	};
	presentation.author = opts.author || 'Test evidence reporter';
	presentation.company = opts.company || 'Test evidence';
	presentation.subject = opts.subject || 'Responsive Playwright screenshots';
	presentation.title = opts.title || 'Playwright screenshots';
	const groups = new Map<string, ScreenshotCapture[]>();
	for (const capture of captures) {
		const groupKey = `${capture.group}\0${capture.historical ? 'historical' : capture.incomplete ? 'incomplete' : 'current'}`;
		groups.set(groupKey, [...(groups.get(groupKey) || []), capture]);
	}
	const knownViewports = Object.keys(VISUAL_VIEWPORTS);
	const viewportWidth = (capture: ScreenshotCapture): number => Number.parseInt(capture.viewportSize.split('×')[0] || '', 10) || Number.MAX_SAFE_INTEGER;
	const orderedGroups = [...groups.entries()].sort(([f], [s]) => f.localeCompare(s));
	const slideWidth = 13.333;
	const margin = 0.08;
	const gap = 0.08;
	const cols = 3;
	const cellWidth = (slideWidth - margin * 2 - gap * (cols - 1)) / cols;
	for (const [, group] of orderedGroups) {
		const byViewport = new Map<string, ScreenshotCapture>();
		for (const capture of group) {
			const prev = byViewport.get(capture.viewport);
			const isNewer = (Date.parse(capture.capturedAt || '') || 0) >= (Date.parse(prev?.capturedAt || '') || 0);
			if (!prev || (capture.runId === prev.runId ? (capture.retry || 0) > (prev.retry || 0) || ((capture.retry || 0) === (prev.retry || 0) && isNewer) : isNewer))
				byViewport.set(capture.viewport, capture);
		}
		const ordered = [...byViewport.values()].sort((f, s) => {
			const firstIndex = knownViewports.indexOf(f.viewport);
			const secondIndex = knownViewports.indexOf(s.viewport);
			if (firstIndex >= 0 || secondIndex >= 0) return (firstIndex < 0 ? Number.MAX_SAFE_INTEGER : firstIndex) - (secondIndex < 0 ? Number.MAX_SAFE_INTEGER : secondIndex);
			return viewportWidth(f) - viewportWidth(s);
		});
		const rows = Math.ceil(ordered.length / cols);
		const cellHeight = (7.5 - margin * 2 - 0.22 - gap * Math.max(0, rows - 1)) / rows;
		const slide = presentation.addSlide();
		slide.background = { color: colors.surface };
		const historical = group[0]?.historical === true;
		const incomplete = group[0]?.incomplete === true;
		slide.addText(`${historical ? 'HISTORICAL CAPTURE' : incomplete ? 'INCOMPLETE RUN' : 'CURRENT RUN'} · ${group[0]?.title || 'Playwright capture'}`, {
			color: historical ? colors.secondary : incomplete ? colors.accent : colors.ink,
			fontFace: 'Authentic Sans',
			fontSize: 9,
			fit: 'shrink',
			margin: 0,
			x: margin,
			y: 0.025,
			w: slideWidth - margin * 2,
			h: 0.18,
		});
		for (const [index, capture] of ordered.entries()) {
			const x = margin + (index % cols) * (cellWidth + gap);
			const y = margin + 0.22 + Math.floor(index / cols) * (cellHeight + gap);
			const preview = await sharp(capture.screenshot)
				.rotate()
				.resize({
					width: 720,
					height: 405,
					fit: 'inside',
					withoutEnlargement: true,
				})
				.jpeg({ quality: 62, mozjpeg: true })
				.toBuffer({ resolveWithObject: true })
				.catch(() => undefined);
			if (!preview) {
				slide.addText(`CAPTURE UNAVAILABLE · ${capture.viewport} · ${fs.existsSync(capture.screenshot) ? 'Screenshot could not be read' : 'Screenshot file is missing'}`, {
					color: colors.ink,
					align: 'center',
					fontSize: 12,
					x,
					y,
					w: cellWidth,
					h: cellHeight,
				});
				continue;
			}
			slide.addImage({
				data: `data:image/jpeg;base64,${preview.data.toString('base64')}`,
				...fitImg(preview.info.width, preview.info.height, x, y, cellWidth, cellHeight),
			});
		}
	}
	await fs.promises.mkdir(path.dirname(file), { recursive: true });
	await presentation.writeFile({ fileName: file });
	await neutralizeApplicationMetadata(file);
};
// hygiene-ignore single-use -- Keep the documented readScreenshotCapturesFromDirTree declaration so its parameter and return contract remains attached.
/**
 * Reads current and historical screenshots beneath a folder, with stable source names for multi-repository reports.
 *
 * @param root Root capture directory or repository tree to scan recursively.
 * @param opts Run IDs used to mark or select the current capture set.
 *
 * @return Valid captures found in the tree, with their group and title prefixed by the top-level source folder.
 */
const readScreenshotCapturesFromDirTree = (root: string, opts: ScreenshotSlideshowOpts): ScreenshotCapture[] => {
	const visited = new Set<string>();
	const read = (dir: string, isRoot = false): ScreenshotCapture[] => {
		let realDir: string;
		try {
			realDir = fs.realpathSync(dir);
			if (visited.has(realDir)) return [];
			visited.add(realDir);
		} catch {
			return [];
		}
		let entries: fs.Dirent[];
		try {
			entries = fs.readdirSync(dir, { withFileTypes: true });
		} catch {
			return [];
		}
		const srcPath = path.relative(root, dir);
		const srcName = srcPath ? srcPath.split(path.sep)[0] : '';
		const prefix = srcName ? `${srcName} · ` : '';
		return [
			...readScreenshotCapturesFromDir(dir, isRoot ? opts.currentRunId : opts.currentRunIdsBySource?.[srcName]).map(c => ({
				...c,
				group: `${prefix}${c.group}`,
				key: srcName ? `${srcName}:${c.key}` : c.key,
				title: `${prefix}${c.title}`,
			})),
			...entries
				.filter(e => !['.git', 'node_modules'].includes(e.name))
				.filter(e => e.isDirectory() || e.isSymbolicLink())
				.sort((f, s) => f.name.localeCompare(s.name))
				.flatMap(e => {
					const child = path.join(dir, e.name);
					try {
						return fs.statSync(child).isDirectory() ? read(child) : [];
					} catch {
						return [];
					}
				}),
		];
	};
	return read(root);
};
/**
 * Rebuilds a screenshot-only slideshow from one capture folder or a tree of repository capture folders.
 *
 * @param dir Capture directory or repository tree to scan.
 * @param file Destination PowerPoint file path.
 * @param opts Presentation metadata and optional run selection.
 */
export const writeScreenshotSlideshowFromDir = async (dir: string, file: string, opts: ScreenshotSlideshowOpts = {}): Promise<void> => {
	const captures = readScreenshotCapturesFromDirTree(dir, opts).filter(c => {
		if (opts.currentRunId) return c.runId === opts.currentRunId && !c.historical;
		const currRunIds = opts.currentRunIdsBySource?.[c.group.includes(' · ') ? c.group.slice(0, c.group.indexOf(' · ')) : ''];
		const selectedRunIds = typeof currRunIds === 'string' ? [currRunIds] : currRunIds;
		return !selectedRunIds?.length || (c.runId !== undefined && selectedRunIds.includes(c.runId) && !c.historical);
	});
	if (captures.length) await writeScreenshotSlideshow(file, opts.finalizing && opts.currentRunId ? captures.map(c => ({ ...c, incomplete: false })) : captures, opts);
};
/**
 * Builds one screenshot-only deck from any completed or partial set of repository capture folders.
 *
 * @param file Destination PowerPoint file path.
 * @param srcs Repository labels, capture directories, and optional run IDs to include.
 * @param opts Presentation metadata applied to the aggregate deck.
 */
export const writeScreenshotSlideshowFromDirs = async (file: string, srcs: readonly ScreenshotDirSrc[], opts: ScreenshotSlideshowOpts = {}): Promise<void> => {
	await writeScreenshotSlideshow(
		file,
		srcs.flatMap(({ label: l, directory: d, runId: r }) =>
			readScreenshotCapturesFromDir(d, r)
				.filter(c => !r || c.runId === r)
				.map(c => ({
					...c,
					group: `${l}/${c.group}`,
					key: `${l}/${c.key}`,
					title: `${l} · ${c.title}`,
				})),
		),
		opts,
	);
};
