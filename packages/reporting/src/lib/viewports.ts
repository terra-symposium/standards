/**
 * packages/reporting/src/lib/viewports.ts
 * Responsive viewport selection and Playwright project naming helpers.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { readLoadTestingCfg } from './load-testing.js';

// TYPES
import type { LoadTestingCfg } from './core.js';
import type { PlaywrightTestConfig } from '@playwright/test';

/*//////////////////////////////////////////////////
TYPES
//////////////////////////////////////////////////*/

/**
 * A named viewport catalog supplied by an application or test suite.
 */
export type ViewportCatalog = Readonly<Record<string, { height: number; width: number }>>;

/**
 * Names available in the default viewport catalog.
 */
export type VisualViewportName = keyof typeof VISUAL_VIEWPORTS;

/**
 * A resolved viewport with the name retained for project and artifact labels.
 */
export type VisualViewport = { name: string; height: number; width: number };

/**
 * Options for the shared responsive Playwright configuration helper.
 */
export type ResponsivePlaywrightOpts = {
	/**
	 * Run scenarios only in projects named by native @viewport:<name> tags.
	 */
	viewportPolicy?: 'all' | 'declared';
	/**
	 * Viewports available to this suite; defaults to the shared catalog.
	 */
	viewportCatalog?: ViewportCatalog;
	/**
	 * Project names that represent manual, single-run browser captures.
	 */
	singleRunProjects?: readonly string[];
	/**
	 * Disposable Playwright output directory, separate from timestamped reports.
	 */
	outputDir?: string;
	/**
	 * Parent directory for timestamped reports and their shared images folder.
	 */
	outputRoot?: string;
	/**
	 * Opt in to canonical merging of incremental workspace runs.
	 */
	incrementalWorkspace?: boolean;
	/**
	 * Persistent directory used to accumulate screenshot and metadata pairs across runs.
	 */
	screenshotsDirectory?: string;
	/**
	 * Optional structured results file to add to the workbook exactly once.
	 */
	supplementalResultsFile?: string;
	/**
	 * Optional path to the repository's quality.json; defaults to the current directory.
	 */
	qualityConfigFile?: string;
	/**
	 * Optional current Hygiene configuration path; supersedes legacy Quality alias.
	 */
	hygieneConfigFile?: string;
	/**
	 * Explicit timing settings that override matching quality.json values.
	 */
	loadTesting?: LoadTestingCfg;
	/**
	 * Capture full-page automatic screenshots (default); false captures the actual viewport.
	 * Explicit test screenshot attachments remain unchanged.
	 */
	fullPageScreenshots?: boolean;
	/**
	 * Write the shared PowerPoint from keyed screenshots only, with no text slides.
	 */
	screenshotOnlySlideshow?: boolean;
};

/*//////////////////////////////////////////////////
REGEX
//////////////////////////////////////////////////*/

/**
 * Creates a fresh matcher for characters excluded from Playwright project names.
 *
 * @return Global matcher for characters outside the viewport-name alphabet.
 */
const A_Z0_9_GI_REGEX = () => /[^a-z0-9-]/gi;

/**
 * The default responsive viewport catalog used by the shared reporter.
 */
export const VISUAL_VIEWPORTS = {
	xs: { height: 844, width: 390 },
	sm: { height: 800, width: 640 },
	md: { height: 900, width: 768 },
	lg: { height: 768, width: 1024 },
	xl: { height: 720, width: 1280 },
	'2xl': { height: 864, width: 1536 },
} as const;

/*//////////////////////////////////////////////////
HELPERS
//////////////////////////////////////////////////*/

/**
 * Resolves an environment selection or alias list against an application catalog.
 *
 * @param raw Optional comma- or whitespace-separated viewport names, aliases, or `all`; defaults to `PW_VIEWPORTS`.
 * @param catalog Viewport catalog against which names are validated.
 *
 * @return The selected viewport definitions in request order.
 *
 * @throws When the selection contains a name absent from the catalog.
 */
export const resVisualViewports = (raw = process.env.PW_VIEWPORTS, catalog: ViewportCatalog = VISUAL_VIEWPORTS): VisualViewport[] => {
	const names = Object.keys(catalog);
	const selection = raw?.trim().toLowerCase() || 'all';
	const phoneViewport = names.includes('xs') ? 'xs' : names.includes('mobile') ? 'mobile' : 'xs';
	const selected =
		selection === 'all'
			? names
			: selection
					.split(/[\s,]+/)
					.filter(Boolean)
					.map(n =>
						names.includes(n)
							? n
							: {
									computer: 'xl',
									default: 'xl',
									desktop: 'xl',
									phone: phoneViewport,
									tablet: 'md',
									wide: '2xl',
								}[n] || n,
					);
	const unique = selected.filter((n, i) => selected.indexOf(n) === i);
	const invalid = unique.filter(n => !names.includes(n));
	if (invalid.length) throw new Error(`Unknown PW_VIEWPORTS value(s): ${invalid.join(', ')}. Use default, all, or ${names.join(', ')}.`);
	return unique.map(n => ({ name: n, ...catalog[n] }));
};

/**
 * Adds a viewport suffix unless the default single-xl project can retain its base name.
 *
 * @param baseName Base Playwright project name.
 * @param viewport Viewport being assigned to the project.
 * @param selected All viewports selected for the run.
 *
 * @return The project name used for this viewport.
 */
export const visualProjectName = (baseName: string, viewport: VisualViewport, selected: readonly VisualViewport[]): string =>
	selected.length === 1 && viewport.name === 'xl' ? baseName : `${baseName}-${viewport.name}`;

/**
 * Finds the viewport suffix represented by a Playwright project name.
 *
 * @param projectName Playwright project name to inspect.
 * @param catalog Viewport catalog containing recognized suffixes.
 *
 * @return The matching viewport name, or the default `xl` name.
 */
export const projectViewportName = (projectName: string, catalog: ViewportCatalog = VISUAL_VIEWPORTS): string => {
	const names = Object.keys(catalog).sort((a, b) => b.length - a.length);
	const match = names.find(n => projectName.endsWith(`-${n}`));
	if (match) return match;
	if (!('mobile' in catalog) && 'xs' in catalog && projectName.endsWith('-mobile')) return 'xs';
	return names.includes(projectName) ? projectName : 'xl';
};

/**
 * Removes a recognized viewport suffix from a Playwright project name.
 *
 * @param projectName Playwright project name to normalize.
 * @param catalog Viewport catalog containing recognized suffixes.
 *
 * @return The base project name without its viewport suffix.
 */
export const baseVisualProjectName = (projectName: string, catalog: ViewportCatalog = VISUAL_VIEWPORTS): string => {
	const viewport = projectViewportName(projectName, catalog);
	if (viewport === 'xs' && projectName.endsWith('-mobile')) return projectName.slice(0, -'-mobile'.length);
	return projectName.endsWith(`-${viewport}`) ? projectName.slice(0, -(viewport.length + 1)) : projectName;
};

/**
 * Formats a viewport's dimensions for result tables and review slides.
 *
 * @param viewport Viewport name to format.
 * @param catalog Viewport catalog containing dimensions.
 *
 * @return A width-by-height label using the multiplication sign.
 */
export const viewportSizeLabel = (viewport: string, catalog: ViewportCatalog = VISUAL_VIEWPORTS): string => {
	const size = catalog[viewport] || catalog.xl || VISUAL_VIEWPORTS.xl;
	return `${size.width}×${size.height}`;
};

/**
 * Expands every regular Playwright project across Terra's shared responsive viewport set.
 *
 * Setup projects (projects referenced as dependencies, setup-named projects, or projects
 * matching a `.setup.*` file) run once. Manual browser capture projects can be listed in
 * `singleRunProjects`. The helper adds automatic screenshots (full-page by default) and the shared
 * evidence reporter while preserving any other configured reporters.
 *
 * @param cfg Existing Playwright configuration to extend.
 * @param opts Shared matrix and reporting options.
 *
 * @return Configuration with responsive projects, native screenshots, and reporting.
 */
export const withResponsivePlaywright = <T extends PlaywrightTestConfig>(cfg: T, opts: ResponsivePlaywrightOpts = {}): T => {
	const phase = process.env.TERRA_ACCEPTANCE_PHASE_DIR;
	let htmlReport = true;
	if (phase) {
		if (!path.isAbsolute(phase) || !fs.existsSync(path.join(phase, 'phase.json'))) throw new Error('Acceptance requires a prepared absolute phase directory.');
		const identity = JSON.parse(fs.readFileSync(path.join(phase, 'phase.json'), 'utf8'));
		if (!identity.runId || identity.runId !== process.env.TERRA_SCREENSHOT_RUN_ID || identity.name !== path.basename(phase) || process.env.TERRA_SCREENSHOT_RUN_FINALIZE !== '1')
			throw new Error('Acceptance phase must match the prepared run and finalize independently.');
		if (identity.matrix === 'supplement') {
			if (
				!opts.viewportCatalog ||
				!identity.catalog ||
				Object.keys(opts.viewportCatalog).join(',') !== Object.keys(identity.catalog).join(',') ||
				Object.entries(opts.viewportCatalog).some(([n, s]) => identity.catalog[n]?.width !== s.width || identity.catalog[n]?.height !== s.height)
			)
				throw new Error('Supplemental acceptance requires the exact prepared named viewport catalog.');
		} else if (identity.matrix !== undefined && identity.matrix !== 'standard') throw new Error('Unknown acceptance matrix.');
		else if (
			opts.viewportCatalog &&
			(Object.keys(opts.viewportCatalog).join(',') !== Object.keys(VISUAL_VIEWPORTS).join(',') ||
				Object.entries(VISUAL_VIEWPORTS).some(([n, s]) => opts.viewportCatalog?.[n]?.width !== s.width || opts.viewportCatalog?.[n]?.height !== s.height))
		)
			throw new Error('Acceptance requires exactly the six standard Terra viewports.');
		htmlReport = identity.htmlReport !== false;
	}
	const viewports = resVisualViewports(phase ? 'all' : process.env.PW_VIEWPORTS, opts.viewportCatalog);
	const loadTesting = readLoadTestingCfg(opts.hygieneConfigFile ?? opts.qualityConfigFile, opts.loadTesting);
	const sharedDistCandidates = [
		path.resolve(process.cwd(), 'node_modules/@terra-symposium/reporting/dist'),
		path.resolve(process.cwd(), 'dist'),
		path.resolve(process.cwd(), 'packages/reporting/dist'),
	];
	const sharedDist = sharedDistCandidates.find(c => fs.existsSync(c)) || sharedDistCandidates[0];
	// hygiene-ignore single-use -- Snapshot build externals before expanding project and reporter configuration.
	const external = [...(cfg.build?.external || []), path.join(fs.existsSync(sharedDist) ? fs.realpathSync(sharedDist) : sharedDist, '**')];
	const projects = (cfg.projects || []) as Array<{
		dependencies?: readonly string[];
		name?: string;
		testMatch?: unknown;
		grep?: unknown;
		use?: Record<string, unknown>;
	}>;
	// hygiene-ignore single-use -- Build the dependency set once before testing each project for setup status.
	const dependencyProjects = new Set(projects.flatMap(p => p.dependencies || []));
	const singleRun = new Set(opts.singleRunProjects || []);
	/**
	 * Identifies projects that should run once instead of expanding across viewports.
	 *
	 * @param project Playwright project whose dependencies and test pattern are inspected.
	 * @param idx Project index used to create a stable fallback name.
	 *
	 * @return `true` when the project is setup-only and should not expand across viewports.
	 */
	const isSetup = (project: (typeof projects)[number], idx: number): boolean => {
		const name = project.name || `project-${idx + 1}`;
		return (
			dependencyProjects.has(name) ||
			/setup/i.test(name) ||
			/\.setup\.[cm]?[jt]sx?/i.test((Array.isArray(project.testMatch) ? project.testMatch : [project.testMatch]).map(e => (e instanceof RegExp ? e.source : String(e || ''))).join(' '))
		);
	};
	// hygiene-ignore single-use -- Expand project variants before building reporter configuration from the original config.
	const responsiveProjects = projects.flatMap((p, i) => {
		const baseName = p.name || `project-${i + 1}`;
		if (isSetup(p, i) || singleRun.has(baseName)) return [p];
		return viewports.map(v => ({
			...p,
			name: phase ? `${baseName}-${v.name}` : visualProjectName(baseName, v, viewports),
			...(!phase && opts.viewportPolicy === 'declared'
				? {
						grep: p.grep
							? new RegExp(
									`(?=[\\s\\S]*(?:${p.grep instanceof RegExp ? p.grep.source : p.grep}))(?=[\\s\\S]*@viewport:${v.name.replace(A_Z0_9_GI_REGEX(), '\\$&')}(?=\\s|$))`,
									p.grep instanceof RegExp ? p.grep.flags : '',
								)
							: new RegExp(`(?:^|\\s)@viewport:${v.name.replace(A_Z0_9_GI_REGEX(), '\\$&')}(?=\\s|$)`),
					}
				: {}),
			use: {
				...(p.use || {}),
				viewport: { width: v.width, height: v.height },
				screenshot: {
					mode: 'on',
					fullPage: opts.fullPageScreenshots ?? true,
					caret: 'initial',
				},
			},
		}));
	});
	// hygiene-ignore single-use -- Capture reporting options before filtering configured reporters.
	const reportingOpts = {
		viewportCatalog: opts.viewportCatalog,
		outputRoot: phase ? path.join(phase, 'reports') : opts.outputRoot,
		incrementalWorkspace: opts.incrementalWorkspace,
		screenshotsDirectory: phase ? path.join(phase, 'captures') : opts.screenshotsDirectory,
		supplementalResultsFile: phase ? undefined : opts.supplementalResultsFile,
		qualityConfigFile: opts.hygieneConfigFile ?? opts.qualityConfigFile,
		loadTesting,
		screenshotOnlySlideshow: phase ? false : (opts.screenshotOnlySlideshow ?? process.env.TERRA_SCREENSHOT_ONLY_SLIDESHOW !== '0'),
	};
	// hygiene-ignore single-use -- Assemble reporters before spreading the returned Playwright configuration.
	const reporters = [
		...(cfg.reporter ? (Array.isArray(cfg.reporter) ? cfg.reporter : [cfg.reporter]) : [])
			.map(r => (Array.isArray(r) ? r : [r]))
			.filter(r => !(phase && (r[0] === 'html' || r[0] === 'json')) && !(typeof r[0] === 'string' && r[0].includes('@terra-symposium/reporting/playwright'))),
		...(phase ? [['json', { outputFile: path.join(phase, 'playwright.json') }], ...(htmlReport ? [['html', { open: 'never', outputFolder: path.join(phase, 'html') }]] : [])] : []),
		[phase ? fileURLToPath(new URL('./playwright.js', import.meta.url)) : '@terra-symposium/reporting/playwright', reportingOpts],
	];
	return {
		...cfg,
		metadata: {
			...(cfg.metadata || {}),
			terraLoadTestingEnabled: loadTesting.enabled,
		},
		build: { ...(cfg.build || {}), external },
		outputDir: phase ? path.join(phase, 'output') : opts.outputDir || path.resolve(process.cwd(), 'tests/.staging/playwright-output'),
		projects: responsiveProjects,
		reporter: reporters,
		use: {
			...(cfg.use || {}),
			screenshot: {
				mode: 'on',
				fullPage: opts.fullPageScreenshots ?? true,
				caret: 'initial',
			},
		},
	} as T;
};
