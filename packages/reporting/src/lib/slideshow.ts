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
import { neutralizeApplicationMetadata } from './metadata.js';

// DATA
import { VISUAL_VIEWPORTS } from './viewports.js';

// TYPES
import type { VisualResult } from './core.js';

const require = createRequire(import.meta.url);

/*//////////////////////////////////////////////////
TYPES
//////////////////////////////////////////////////*/

/** Minimal presentation surface required from the slideshow library. */
type Presentation = {
	layout: string;
	author: string;
	company: string;
	subject: string;
	title: string;
	theme: Record<string, string>;
	ShapeType: { line: string; roundRect: string };
	addTable: (rows: unknown[][], options: Record<string, unknown>) => void;
	addSlide: () => /** Minimal slide surface used by the writer's runtime-compatible adapter. */ {
		background: { color: string };
		addText: (text: string, options: Record<string, unknown>) => void;
		addShape: (shape: string, options: Record<string, unknown>) => void;
		addImage: (options: Record<string, unknown>) => void;
		addNotes: (notes: string) => void;
	};
	writeFile: (options: { fileName: string }) => Promise<string>;
};
/** Styling tokens translated to the format expected by the PowerPoint writer. */
type TerraDocumentBrand = { colors: { ink: string; line: string; muted: string; paper: string; primaryStrong: string; primarySoft: string; secondary: string }; fonts: { body: string } };
/** Office-compatible hex colors used to keep slide layout code independent of brand tokens. */
type ReportColors = { accent: string; ink: string; line: string; muted: string; surface: string; secondary: string; selected: string };

/** Holds screenshot dimensions and review cues for one slide image. */
type ImgReview = { cues: string[]; height: number; width: number };

/** Optional visible and metadata overrides for a slideshow artifact. */
export type SlideshowOptions = { title?: string; author?: string; company?: string; subject?: string; loadTestingEnabled?: boolean };

/** A named screenshot collected by the shared Playwright visual-capture fixture. */
export type ScreenshotCapture = {
	/** Stable test- and application-scoped group key shared across viewports. */
	group: string;
	/** Stable capture key shared across responsive projects. */
	key: string;
	/** Human-readable scenario label shown above its screenshot group. */
	title: string;
	/** Responsive viewport name. */
	viewport: string;
	/** Human-readable viewport dimensions. */
	viewportSize: string;
	/** Accessible screenshot file. */
	screenshot: string;
	/** Retry number used to select the final capture for each viewport. */
	retry?: number;
	/** Run that produced this capture. Missing IDs identify legacy evidence. */
	runId?: string;
	/** Time this capture was persisted. */
	capturedAt?: string;
	/** True when the capture predates the latest run marker in its directory. */
	historical?: boolean;
	/** True when this capture belongs to the active run and that run has not finalized. */
	incomplete?: boolean;
};

/** Presentation metadata and optional logical-run selection for screenshot-only captures. */
export type ScreenshotSlideshowOptions = {
	title?: string;
	author?: string;
	company?: string;
	subject?: string;
	/** Restrict a directory rebuild to this run; omit it to include historical captures. */
	currentRunId?: string;
	/** Restrict a directory-tree rebuild to one or more current run IDs per top-level repository folder. */
	currentRunIdsBySource?: Record<string, string | string[]>;
};

/** One repository's durable screenshot directory and optional exact Playwright run. */
export type ScreenshotDirectorySource = { label: string; directory: string; runId?: string };

/** One test result paired with a graded timing measurement for the report. */
type LoadRow = { result: VisualResult; measurement: NonNullable<VisualResult['loadMeasurements']>[number] };

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

/**
 * Normalizes a CSS hex color for the Office presentation API.
 *
 * @param value CSS hex color, with or without its leading `#`.
 *
 * @return Uppercase hexadecimal digits without the leading `#`.
 */
const officeColor = (value: string): string => value.replace(/^#/, '').toUpperCase();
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
		.map((c) => Math.round(Number(c)).toString(16).padStart(2, '0'))
		.join('')}`;
/**
 * Creates the low-saturation report palette from Styling's shared hue generator.
 *
 * @return A randomized Terra palette and body font for one generated presentation.
 */
const createDocumentBrand = (): TerraDocumentBrand => {
	const hue = Math.random() * 300;
	const options = { accentChroma: 0.04 };
	const [primary] = terraColors(hue, options);
	const [secondary] = terraColors(invert(hue), options);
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
const reportColors = (brand: TerraDocumentBrand): ReportColors => ({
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
	slide.addText(text, { color: colors.ink, fontFace: 'Authentic Sans', fontSize, fit: 'shrink', margin: 0, x: 0.55, y: 0.4, w: 12.2, h: 0.5 });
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
	return { h: fittedHeight, w: fittedWidth, x: x + (maxWidth - fittedWidth) / 2, y: y + (maxHeight - fittedHeight) / 2 };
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
	const [viewportWidth, viewportHeight] = viewportSize.split('×').map((v) => Number.parseInt(v, 10));
	const viewportPreviewHeight = viewportWidth && viewportHeight ? Math.round((width * viewportHeight) / viewportWidth) : Math.round(width / 0.38);
	const height = Math.min(metadata.height || 1, Math.max(1, viewportPreviewHeight));
	return { data: `data:image/png;base64,${(await sharp(file).extract({ height, left: 0, top: 0, width }).png().toBuffer()).toString('base64')}`, height, width };
};
/**
 * Sorts responsive results by their rendered viewport width.
 *
 * @param r Result whose viewport label should be parsed.
 *
 * @return Numeric viewport width, or a final sort value when unavailable.
 */
const viewportWidth = (r: VisualResult): number => Number.parseInt(r.viewportSize.split('×')[0] || '', 10) || Number.MAX_SAFE_INTEGER;
/** Optional visible and metadata overrides for a slideshow artifact. */
export type SlideshowOptions = { title?: string; author?: string; company?: string; subject?: string; loadTestingEnabled?: boolean };
/** One test result paired with a graded timing measurement for the report. */
type LoadRow = { result: VisualResult; measurement: NonNullable<VisualResult['loadMeasurements']>[number] };
/**
 * Writes screenshot-backed results as single-viewport or responsive review slides.
 *
 * @param file Output path for the slideshow artifact.
 * @param results Normalized results to group and render.
 * @param opts Optional visible title and document metadata overrides.
 *
 * @return A promise that resolves after the slideshow has been written.
 */
export const writeSlideshow = async (file: string, results: readonly VisualResult[], opts: SlideshowOptions = {}): Promise<void> => {
	const loadEnabled = opts.loadTestingEnabled ?? results.some((r) => !!r.loadMeasurements?.length);
	const brand = createDocumentBrand();
	const colors = reportColors(brand);
	const presentation = new /* The runtime package is CommonJS while NodeNext exposes its constructor through a namespace type. */ (require('pptxgenjs') as new () => Presentation)();
	presentation.layout = 'LAYOUT_WIDE';
	presentation.theme = { headFontFace: brand.fonts.body, bodyFontFace: brand.fonts.body, lang: 'en-AU' };
	presentation.author = opts.author || 'Test evidence reporter';
	presentation.company = opts.company || 'Test evidence';
	presentation.subject = opts.subject || 'Screenshot evidence and UI review prompts';
	presentation.title = opts.title || 'Test evidence slideshow';
	let slideNumber = 0;
	if (loadEnabled) {
		const measurements: LoadRow[] = results.flatMap((r) => (r.loadMeasurements || []).map((measurement) => ({ result: r, measurement })));
		const counts = loadGradeCounts(measurements.map(({ measurement }) => measurement));
		const slowest = [...measurements].sort((a, b) => b.measurement.durationMs - a.measurement.durationMs).slice(0, 6);
		const slide = presentation.addSlide();
		slide.background = { color: COLOURS.surface };
		slide.addText('Load timing summary', { bold: true, color: COLOURS.ink, fontFace: 'Aptos Display', fontSize: 26, margin: 0, x: 0.55, y: 0.45, w: 12.2, h: 0.5 });
		slide.addText(`${measurements.length} measurements   ·   ${counts.pass} pass   ·   ${counts.warning} warning   ·   ${counts.fail} fail`, {
			bold: true,
			color: COLOURS.accent,
			fontFace: 'Aptos',
			fontSize: 17,
			margin: 0,
			x: 0.58,
			y: 1.28,
			w: 12.1,
			h: 0.35,
		});
		slide.addText(
			slowest.length
				? `Slowest measurements\n${slowest.map(({ result: r, measurement }) => `${measurement.grade.toUpperCase()}  ${measurement.durationMs.toFixed(1)} ms  ${r.file} · ${r.title} · ${measurement.name}`).join('\n')}`
				: 'No load measurements were collected.',
			{ color: COLOURS.ink, fontFace: 'Aptos', fontSize: 13, fit: 'shrink', margin: 0.08, valign: 'mid', x: 0.58, y: 2.05, w: 12.1, h: 4.3 },
		);
		slideNumber += 1;
	}

	// GROUP RESULTS BY TEST IDENTITY AND SELECT THE FINAL RETRY PER VIEWPORT
	const groups = new Map<string, VisualResult[]>();
	for (const r of results) {
		const key = [r.project, r.file, r.groups, r.title].join('|');
		groups.set(key, [...(groups.get(key) || []), r]);
	}
	for (const group of groups.values()) {
		const byViewport = new Map<string, VisualResult>();
		for (const result of group) {
			const prev = byViewport.get(result.viewport);
			if (!prev || result.retry >= prev.retry) byViewport.set(result.viewport, result);
		}
		const responsiveGroup = [...byViewport.values()].sort((a, b) => viewportWidth(a) - viewportWidth(b));
		const first = responsiveGroup[0];
		if (!first) continue;
		slideNumber += 1;
		const slide = presentation.addSlide();
		slide.background = { color: COLOURS.surface };
		slide.addText(`${String(slideNumber).padStart(3, '0')}  ${first.title}`, {
			bold: true,
			color: COLOURS.ink,
			fit: 'shrink',
			fontFace: 'Aptos Display',
			fontSize: 18,
			margin: 0,
			x: 0.38,
			y: 0.22,
			w: 12.55,
			h: 0.34,
		});
		slide.addText(`${first.project} · responsive comparison · ${first.groups || first.file}`, {
			color: COLOURS.muted,
			fontFace: 'Aptos',
			fontSize: 8.5,
			margin: 0,
			x: 0.38,
			y: 0.62,
			w: 12.55,
			h: 0.2,
		});
		slide.addShape(presentation.ShapeType.line, { line: { color: COLOURS.line, width: 1 }, x: 0.38, y: 0.9, w: 12.55, h: 0 });
		const notes: string[] = [];
		const gap = 0.12;
		const cols = Math.min(3, responsiveGroup.length);
		const rows = Math.ceil(responsiveGroup.length / cols);
		const width = (12.55 - gap * (cols - 1)) / cols;
		const height = (6.02 - gap * (rows - 1)) / rows;
		for (const [idx, r] of responsiveGroup.entries()) {
			const x = 0.38 + (idx % cols) * (width + gap);
			const y = 1.02 + Math.floor(idx / cols) * (height + gap);
			slide.addShape(presentation.ShapeType.roundRect, { fill: { color: 'FFFFFF' }, line: { color: COLOURS.line, width: 1 }, x, y, w: width, h: height, rectRadius: 0.04 });
			const gradeCounts = loadGradeCounts(r.loadMeasurements || []);
			const loadGrade = gradeCounts.fail ? 'fail' : gradeCounts.warning ? 'warning' : gradeCounts.pass ? 'pass' : '';
			slide.addText(`${r.viewport} · ${r.viewportSize} · ${r.status}${loadGrade ? ` · Load ${loadGrade}` : ''}`, {
				bold: true,
				color: COLOURS.accent,
				fontFace: 'Aptos',
				fontSize: 7.2,
				margin: 0,
				x: x + 0.12,
				y: y + 0.1,
				w: width - 0.24,
				h: 0.2,
			});
			if (r.screenshot && fs.existsSync(r.screenshot)) {
				const reviewMetadata = await sharp(r.screenshot).metadata();
				const cues: string[] = [];
				if ((reviewMetadata.height || 0) > (reviewMetadata.width || 0) * 2.2) cues.push('Long full-page capture: inspect vertical rhythm, repeated whitespace, and section transitions.');
				if (r.viewport !== 'xl') cues.push(`Responsive capture: inspect breakpoint changes at ${r.viewportSize}, especially wrapping, navigation, grids, and overflow.`);
				if (r.browserErrors) cues.push('Browser diagnostics were captured; check whether the visible surface reflects the reported error.');
				if (r.terminalErrors) cues.push('Terminal diagnostics were captured; compare the visible state with the runtime warning or failure.');
				if (r.status !== 'passed') cues.push(`Test status is ${r.status}; confirm whether the visible defect is causal or incidental.`);
				if (!cues.length) cues.push('Inspect alignment, text wrapping, control density, whitespace, and visual hierarchy for issues not covered by assertions.');
				const previewMetadata = await sharp(r.screenshot).metadata();
				const previewWidth = previewMetadata.width || 1;
				const [viewportWidth, viewportHeight] = r.viewportSize.split('×').map((value) => Number.parseInt(value, 10));
				const previewHeight = Math.min(
					previewMetadata.height || 1,
					Math.max(1, viewportWidth && viewportHeight ? Math.round((previewWidth * viewportHeight) / viewportWidth) : Math.round(previewWidth / 0.38)),
				);
				const scale = Math.min((width - 0.16) / Math.max(previewWidth, 1), (height - 0.46) / Math.max(previewHeight, 1));
				const fittedWidth = previewWidth * scale;
				const fittedHeight = previewHeight * scale;
				slide.addImage({
					data: `data:image/png;base64,${(await sharp(r.screenshot).extract({ height: previewHeight, left: 0, top: 0, width: previewWidth }).png().toBuffer()).toString('base64')}`,
					h: fittedHeight,
					w: fittedWidth,
					x: x + 0.08 + (width - 0.16 - fittedWidth) / 2,
					y: y + 0.38 + (height - 0.46 - fittedHeight) / 2,
				});
				notes.push(
					`${r.viewport}: full-page screenshot images/${path.basename(r.screenshot)}\n${[
						`${r.project} · ${r.viewport} · ${r.viewportSize}`,
						r.groups || r.file,
						`Status: ${r.status}${r.duration ? ` · ${r.duration} ms` : ''}${loadGrade ? ` · Load: ${loadGrade}` : ''}`,
						...(r.loadMeasurements || []).map(
							(measurement) =>
								`Load ${measurement.kind}: ${measurement.name} — ${measurement.durationMs.toFixed(1)} ms (${measurement.grade}; warn ${measurement.budget.warnMs} / fail ${measurement.budget.failMs} ms)`,
						),
						'',
						...cues.map((cue) => `• ${cue}`),
						...(r.error ? ['', `Test error: ${r.error}`] : []),
						...(r.browserErrors ? ['', `Browser: ${r.browserErrors}`] : []),
						...(r.terminalErrors ? ['', `Terminal: ${r.terminalErrors}`] : []),
					].join('\n')}`,
				);
			} else {
				slide.addText('SCREENSHOT MISSING', { align: 'center', bold: true, color: '9A3412', fontFace: 'Aptos', fontSize: 12, x: x + 0.2, y: y + height / 2 - 0.14, w: width - 0.4, h: 0.28 });
				notes.push(`${r.viewport}: no screenshot captured`);
			}
		}
		slide.addNotes(notes.join('\n\n'));
	}

	// ENSURE EMPTY RUNS STILL PRODUCE A REVIEWABLE DECK
	if (!slideNumber) {
		const slide = presentation.addSlide();
		slide.background = { color: colors.surface };
		addReportTitle(slide, 'Test evidence slideshow', colors);
		slide.addText('No browser test results were collected in this run.', { color: colors.ink, fontFace: 'Authentic Sans', fontSize: 16, x: 0.55, y: 1.05, w: 12.2, h: 0.5 });
	}
	if (loadEnabled) {
		const measurements: LoadRow[] = results.flatMap((r) => (r.loadMeasurements || []).map((measurement) => ({ result: r, measurement })));
		const pageSize = 12;
		const pages = Math.max(1, Math.ceil(measurements.length / pageSize));
		for (let page = 0; page < pages; page += 1) {
			const slide = presentation.addSlide();
			slide.background = { color: COLOURS.surface };
			slide.addText(`Load timing details ${page + 1}/${pages}`, { bold: true, color: COLOURS.ink, fontFace: 'Aptos Display', fontSize: 22, margin: 0, x: 0.55, y: 0.4, w: 12.2, h: 0.45 });
			slide.addText(
				measurements
					.slice(page * pageSize, (page + 1) * pageSize)
					.map(
						({ result: r, measurement }) =>
							`${measurement.grade.toUpperCase().padEnd(7)} ${measurement.durationMs.toFixed(1).padStart(9)} ms  ${measurement.kind.padEnd(9)} ${r.file} · ${r.title} · ${measurement.name}  [warn ${measurement.budget.warnMs} / fail ${measurement.budget.failMs} ms]`,
					)
					.join('\n') || 'No load measurements were collected.',
				{ color: COLOURS.ink, fontFace: 'Aptos', fontSize: 11, fit: 'shrink', margin: 0.08, valign: 'mid', x: 0.55, y: 1.05, w: 12.2, h: 5.95 },
			);
		}
	}
	if (loadEnabled) {
		const measurements: LoadRow[] = results.flatMap((r) => (r.loadMeasurements || []).map((measurement) => ({ result: r, measurement })));
		const pageSize = 12;
		const pages = Math.max(1, Math.ceil(measurements.length / pageSize));
		for (let page = 0; page < pages; page += 1) {
			const lines = measurements
				.slice(page * pageSize, (page + 1) * pageSize)
				.map(
					({ result: r, measurement }) =>
						`${measurement.grade.toUpperCase().padEnd(7)} ${measurement.durationMs.toFixed(1).padStart(9)} ms  ${measurement.kind.padEnd(9)} ${r.file} · ${r.title} · ${measurement.name}  [warn ${measurement.budget.warnMs} / fail ${measurement.budget.failMs} ms]`,
				);
			const slide = presentation.addSlide();
			slide.background = { color: COLOURS.surface };
			slide.addText(`Load timing details ${page + 1}/${pages}`, { bold: true, color: COLOURS.ink, fontFace: 'Aptos Display', fontSize: 22, margin: 0, x: 0.55, y: 0.4, w: 12.2, h: 0.45 });
			slide.addText(lines.join('\n') || 'No load measurements were collected.', {
				color: COLOURS.ink,
				fontFace: 'Aptos',
				fontSize: 11,
				fit: 'shrink',
				margin: 0.08,
				valign: 'mid',
				x: 0.55,
				y: 1.05,
				w: 12.2,
				h: 5.95,
			});
		}
	}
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
export const writeScreenshotSlideshow = async (file: string, captures: readonly ScreenshotCapture[], opts: ScreenshotSlideshowOptions = {}): Promise<void> => {
	if (!captures.length) throw new Error('No keyed Playwright screenshots were captured for the screenshot slideshow.');
	const brand = createDocumentBrand();
	const colors = reportColors(brand);
	const presentation = new /* The runtime package is CommonJS while NodeNext exposes its constructor through a namespace type. */ (require('pptxgenjs') as new () => Presentation)();
	presentation.layout = 'LAYOUT_WIDE';
	presentation.theme = { headFontFace: brand.fonts.body, bodyFontFace: brand.fonts.body, lang: 'en-AU' };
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
			const previous = byViewport.get(capture.viewport);
			const sameRun = previous && capture.runId === previous.runId;
			const isNewer = (Date.parse(capture.capturedAt || '') || 0) >= (Date.parse(previous?.capturedAt || '') || 0);
			if (!previous || (sameRun ? (capture.retry || 0) > (previous.retry || 0) || ((capture.retry || 0) === (previous.retry || 0) && isNewer) : isNewer)) byViewport.set(capture.viewport, capture);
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
			if (!fs.existsSync(capture.screenshot)) throw new Error(`Screenshot is missing for ${capture.key} (${capture.viewport}): ${capture.screenshot}`);
			const row = Math.floor(index / cols);
			const { data, info } = await sharp(capture.screenshot)
				.rotate()
				.resize({ width: 720, height: 405, fit: 'inside', withoutEnlargement: true })
				.jpeg({ quality: 62, mozjpeg: true })
				.toBuffer({ resolveWithObject: true });
			slide.addImage({
				data: `data:image/jpeg;base64,${data.toString('base64')}`,
				...fitImg(info.width, info.height, margin + (index % cols) * (cellWidth + gap), margin + 0.22 + row * (cellHeight + gap), cellWidth, cellHeight),
			});
		}
	}
	await fs.promises.mkdir(path.dirname(file), { recursive: true });
	await presentation.writeFile({ fileName: file });
	await neutralizeApplicationMetadata(file);
};
/**
 * Reads current and historical screenshots beneath a folder, with stable source names for multi-repository reports.
 *
 * @param root Root capture directory or repository tree to scan recursively.
 * @param opts Run IDs used to mark or select the current capture set.
 *
 * @return Valid captures found in the tree, with their group and title prefixed by the top-level source folder.
 */
const readScreenshotCapturesFromDirTree = (root: string, opts: ScreenshotSlideshowOptions): ScreenshotCapture[] => {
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
		const sourcePath = path.relative(root, dir);
		const sourceName = sourcePath ? sourcePath.split(path.sep)[0] : '';
		const prefix = sourceName ? `${sourceName} · ` : '';
		const local = readScreenshotCapturesFromDirectory(dir, isRoot ? opts.currentRunId : opts.currentRunIdsBySource?.[sourceName]).map((c) => ({
			...c,
			group: `${prefix}${c.group}`,
			key: sourceName ? `${sourceName}:${c.key}` : c.key,
			title: `${prefix}${c.title}`,
		}));
		const nested = entries
			.filter((e) => !['.git', 'node_modules'].includes(e.name))
			.filter((e) => e.isDirectory() || e.isSymbolicLink())
			.sort((f, s) => f.name.localeCompare(s.name))
			.flatMap((e) => {
				const child = path.join(dir, e.name);
				try {
					return fs.statSync(child).isDirectory() ? read(child) : [];
				} catch {
					return [];
				}
			});
		return [...local, ...nested];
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
export const writeScreenshotSlideshowFromDirectory = async (dir: string, file: string, opts: ScreenshotSlideshowOptions = {}): Promise<void> => {
	const captures = readScreenshotCapturesFromDirTree(dir, opts).filter((c) => {
		if (opts.currentRunId) return c.runId === opts.currentRunId && !c.historical;
		const sourceName = c.group.includes(' · ') ? c.group.slice(0, c.group.indexOf(' · ')) : '';
		const currentRunIds = opts.currentRunIdsBySource?.[sourceName];
		const selectedRunIds = typeof currentRunIds === 'string' ? [currentRunIds] : currentRunIds;
		return !selectedRunIds?.length || (c.runId !== undefined && selectedRunIds.includes(c.runId) && !c.historical);
	});
	if (captures.length) await writeScreenshotSlideshow(file, captures, opts);
};
/**
 * Builds one screenshot-only deck from any completed or partial set of repository capture folders.
 *
 * @param file Destination PowerPoint file path.
 * @param sources Repository labels, capture directories, and optional run IDs to include.
 * @param opts Presentation metadata applied to the aggregate deck.
 */
export const writeScreenshotSlideshowFromDirectories = async (file: string, sources: readonly ScreenshotDirectorySource[], opts: ScreenshotSlideshowOptions = {}): Promise<void> => {
	const captures = sources.flatMap(({ label: l, directory: d, runId: r }) =>
		readScreenshotCapturesFromDirectory(d, r)
			.filter((capture) => !r || capture.runId === r)
			.map((capture) => ({ ...capture, group: `${l}/${capture.group}`, key: `${l}/${capture.key}`, title: `${l} · ${capture.title}` })),
	);
	await writeScreenshotSlideshow(file, captures, opts);
};
