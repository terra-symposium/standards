/**
 * packages/reporting/src/lib/spreadsheet.ts
 * Spreadsheet evidence writer for Playwright test runs.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import fs from 'node:fs';
import sharp from 'sharp';
import { diagnosticCount, isVisualNotApplicable, orderedFiles, resultsForFile, statusCounts, statusLabel } from './core.js';
import { loadGradeCounts } from './load-testing.js';
import { neutralizeApplicationMetadata } from './metadata.js';

// COMPONENTS
import ExcelJS from 'exceljs';

// DATA
import { VISUAL_STATUSES } from './core.js';

// TYPES
import type { ReportRun, VisualResult } from './core.js';

/*//////////////////////////////////////////////////
TYPES
//////////////////////////////////////////////////*/

/**
 * A report workbook and its repository label for an aggregate evidence workbook.
 */
export type SpreadsheetSrc = { label: string; file: string };

/**
 * Optional state persisted only by the explicit workspace aggregation command.
 */
type WorkspaceState = { version: 1; results: VisualResult[]; runDiagnostics: string[]; captures?: string[]; screenshotData?: Record<string, string> };

// STATUS AND TIMING STYLES
const STATUS_STYLES: Record<string, { fill: string; font: string }> = {
	passed: { fill: 'FFDCEFE0', font: 'FF166534' },
	failed: { fill: 'FFFEE2E2', font: 'FF991B1B' },
	timedOut: { fill: 'FFFEE2E2', font: 'FF991B1B' },
	interrupted: { fill: 'FFFEE2E2', font: 'FF991B1B' },
	skipped: { fill: 'FFFEF3C7', font: 'FF92400E' },
};
const LOAD_STYLES: Record<string, { fill: string; font: string }> = {
	pass: { fill: 'FFDCEFE0', font: 'FF166534' },
	warning: { fill: 'FFFEF3C7', font: 'FF92400E' },
	fail: { fill: 'FFFEE2E2', font: 'FF991B1B' },
};

// CELL FORMATTING
/**
 * Applies the shared header layout to a worksheet.
 *
 * @param sheet Worksheet whose header and columns should be styled.
 *
 * @return Nothing; the worksheet is mutated in place.
 */
const styleHeader = (sheet: ExcelJS.Worksheet): void => {
	sheet.views = [{ showGridLines: false, state: 'frozen', ySplit: 1 }];
	sheet.columns = [{ width: 18 }, { width: 24 }, { width: 42 }, { width: 12 }, { width: 14 }, { width: 12 }, { width: 12 }, { width: 8 }, { width: 28 }, { width: 14 }, { width: 14 }, { width: 18 }];
	sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
	sheet.getRow(1).fill = { fgColor: { argb: 'FF1F4E78' }, pattern: 'solid', type: 'pattern' };
	sheet.getRow(1).alignment = { vertical: 'middle' };
	sheet.getRow(1).height = 22;
};
/**
 * Applies a timing grade and its semantic color treatment to a cell.
 *
 * @param cell Cell that will display the timing grade.
 * @param grade Grade key used to select the timing color treatment.
 */
const styleLoadGrade = (cell: ExcelJS.Cell, grade: string): void => {
	const style = LOAD_STYLES[grade] || LOAD_STYLES.fail;
	cell.value = grade;
	cell.fill = { fgColor: { argb: style.fill }, pattern: 'solid', type: 'pattern' };
	cell.font = { bold: true, color: { argb: style.font } };
	cell.alignment = { horizontal: 'center', vertical: 'middle' };
};
/**
 * Reads the populated cell values in worksheet order, including empty positions within the row.
 *
 * @param row Worksheet row whose values are copied into the aggregate summary.
 *
 * @return Cell values from the first column through the row's last populated cell.
 */
const valsForRow = (row: ExcelJS.Row): (ExcelJS.CellValue | null)[] => Array.from({ length: row.cellCount }, (_, i) => row.getCell(i + 1).value);
/**
 * Chooses the worst timing grade recorded for one test result.
 *
 * @param val Result whose timing measurements contribute to the displayed grade.
 *
 * @return `fail`, `warning`, `pass`, or an empty string when the result has no timing samples.
 */
const resultLoadGrade = (val: VisualResult): string => {
	const counts = loadGradeCounts(val.loadMeasurements || []);
	return counts.fail ? 'fail' : counts.warning ? 'warning' : counts.pass ? 'pass' : '';
};

/**
 * Writes the neutral spreadsheet artifact for a normalized report run.
 *
 * @param file Output path for the spreadsheet artifact.
 * @param run Normalized results, project metadata, and diagnostics to write.
 *
 * @return A promise that resolves after the workbook has been written.
 */
export const writeSpreadsheet = async (file: string, run: ReportRun & { workspaceState?: WorkspaceState }): Promise<void> => {
	const loadEnabled = run.loadTestingEnabled ?? run.results.some(r => !!r.loadMeasurements?.length);
	const book = new ExcelJS.Workbook();
	book.creator = 'Test evidence reporter';
	book.lastModifiedBy = 'Test evidence reporter';
	book.title = 'Test evidence spreadsheet';
	book.subject = 'Test evidence and diagnostics';
	book.description = 'Spreadsheet evidence from an automated test run.';
	{
		const sheet = book.addWorksheet('Summary');
		sheet.addRow(['File', 'Passed', 'Failed', 'Timed out', 'Skipped', 'Interrupted', 'Total', ...(loadEnabled ? ['Load passes', 'Load warnings', 'Load failures'] : [])]);
		for (const file of orderedFiles(run)) {
			const vals = resultsForFile(run, file);
			const counts = statusCounts(vals);
			const loadCounts = loadGradeCounts(vals.flatMap(r => r.loadMeasurements || []));
			sheet.addRow([file, ...VISUAL_STATUSES.map(s => counts[s]), VISUAL_STATUSES.reduce((t, s) => t + counts[s], 0), ...(loadEnabled ? [loadCounts.pass, loadCounts.warning, loadCounts.fail] : [])]);
		}
		styleHeader(sheet);
		sheet.columns = [{ width: 32 }, ...Array.from({ length: loadEnabled ? 9 : 6 }, () => ({ width: 14 }))];
	}
	for (const fileName of orderedFiles(run)) {
		const base =
			[...fileName]
				.map(c => ('\\/:*?[]'.includes(c) ? '_' : c))
				.join('')
				.replace(/^'+|'+$/g, '')
				.slice(0, 31) || 'Results';
		let sheetName = base;
		let suffix = 2;
		while (new Set([...book.worksheets.map(s => s.name.toLowerCase()), ...['summary', 'projects', 'run diagnostics']]).has(sheetName.toLowerCase())) {
			const label = ` (${suffix})`;
			suffix += 1;
			sheetName = `${base.slice(0, 31 - label.length)}${label}`;
		}
		const sheet = book.addWorksheet(sheetName);
		sheet.addRow([
			'Project',
			'Groups',
			'Test title',
			'Viewport',
			'Viewport size',
			'Status',
			...(loadEnabled ? ['Load grade'] : []),
			'Duration (ms)',
			'Retries',
			'Error',
			'Browser errors',
			'Terminal errors',
			'Evidence',
		]);
		styleHeader(sheet);
		if (loadEnabled)
			sheet.columns = [
				{ width: 18 },
				{ width: 24 },
				{ width: 42 },
				{ width: 12 },
				{ width: 14 },
				{ width: 12 },
				{ width: 12 },
				{ width: 14 },
				{ width: 8 },
				{ width: 28 },
				{ width: 14 },
				{ width: 14 },
				{ width: 18 },
			];
		for (const val of resultsForFile(run, fileName)) {
			const row = sheet.addRow([
				val.project,
				val.groups,
				val.title,
				val.viewport,
				val.viewportSize,
				statusLabel(val.status),
				...(loadEnabled ? [resultLoadGrade(val)] : []),
				val.duration,
				val.retry,
				val.error,
				diagnosticCount(val.browserErrors),
				diagnosticCount(val.terminalErrors),
				isVisualNotApplicable(val) ? 'Not applicable' : val.visual === 'Embedded' ? '' : val.visual,
			]);
			row.alignment = { vertical: 'top' };
			row.getCell(loadEnabled ? 8 : 7).numFmt = '0';
			row.getCell(loadEnabled ? 9 : 8).numFmt = '0';
			const statusCell = row.getCell(6);
			const status = val.status;
			const style = STATUS_STYLES[status] || STATUS_STYLES.failed;
			statusCell.value = statusLabel(status as VisualResult['status']);
			statusCell.fill = { fgColor: { argb: style.fill }, pattern: 'solid', type: 'pattern' };
			statusCell.font = { bold: true, color: { argb: style.font } };
			statusCell.alignment = { horizontal: 'center', vertical: 'middle' };
			statusCell.border = {
				bottom: { color: { argb: style.font }, style: 'thin' },
				left: { color: { argb: style.font }, style: 'thin' },
				right: { color: { argb: style.font }, style: 'thin' },
				top: { color: { argb: style.font }, style: 'thin' },
			};
			if (loadEnabled && resultLoadGrade(val)) styleLoadGrade(row.getCell(7), resultLoadGrade(val));
			if (val.browserErrors) row.getCell(loadEnabled ? 11 : 10).note = val.browserErrors;
			if (val.terminalErrors) row.getCell(loadEnabled ? 12 : 11).note = val.terminalErrors;
			const evidenceCell = row.getCell(loadEnabled ? 13 : 12);
			if (isVisualNotApplicable(val)) {
				evidenceCell.note = [val.visualApplicabilityReason, `Recorded evidence: ${val.visual}`].filter(Boolean).join('\n');
				continue;
			}
			if (!val.screenshot || !fs.existsSync(val.screenshot)) {
				if (val.screenshot || val.visual === 'Embedded' || val.visual === 'No visual surface') {
					evidenceCell.value = 'Screenshot missing';
					evidenceCell.note = `Recorded evidence: ${val.visual}`;
				}
				continue;
			}
			try {
				const img = fs.readFileSync(val.screenshot);
				const { width, height, format: fmt } = await sharp(img).metadata();
				if (!width || !height || (fmt !== 'png' && fmt !== 'jpeg')) throw new Error('Unsupported or dimensionless screenshot');
				const scale = Math.min(180 / width, 135 / height);
				const size = { height: Math.round(height * scale), width: Math.round(width * scale) };
				row.height = Math.ceil(size.height * 0.75) + 6;
				sheet.addImage(book.addImage({ buffer: img as unknown as ExcelJS.Image['buffer'], extension: fmt }), {
					editAs: 'oneCell',
					ext: size,
					tl: { col: loadEnabled ? 12 : 11, row: row.number - 1 },
				});
			} catch {
				evidenceCell.value = 'Screenshot unreadable';
				evidenceCell.note = `Recorded evidence: ${val.visual}`;
			}
		}
	}
	if (loadEnabled) {
		const sheet = book.addWorksheet('Load timings');
		sheet.addRow(['File', 'Test title', 'Project', 'Viewport', 'Kind', 'Measurement', 'Duration (ms)', 'Warn at (ms)', 'Fail at (ms)', 'Grade']);
		for (const result of run.results) {
			for (const measurement of result.loadMeasurements || []) {
				const row = sheet.addRow([
					result.file,
					result.title,
					result.project,
					result.viewport,
					measurement.kind,
					measurement.name,
					measurement.durationMs,
					measurement.budget.warnMs,
					measurement.budget.failMs,
					measurement.grade,
				]);
				row.getCell(7).numFmt = '0.0';
				row.getCell(8).numFmt = '0';
				row.getCell(9).numFmt = '0';
				styleLoadGrade(row.getCell(10), measurement.grade);
				row.alignment = { vertical: 'top' };
			}
		}
		sheet.columns = [{ width: 32 }, { width: 42 }, { width: 24 }, { width: 12 }, { width: 14 }, { width: 42 }, { width: 16 }, { width: 16 }, { width: 16 }, { width: 14 }];
		styleHeader(sheet);
	}
	{
		const sheet = book.addWorksheet('Projects');
		sheet.addRow(['Project', 'Configured files', 'Passed', 'Failed', 'Timed out', 'Skipped', 'Interrupted', 'Total']);
		for (const project of run.projects) {
			const counts = statusCounts(run.results.filter(r => r.project === project.name));
			sheet.addRow([project.name, project.configuredFiles.join(', '), ...VISUAL_STATUSES.map(s => counts[s]), VISUAL_STATUSES.reduce((t, s) => t + counts[s], 0)]);
		}
		sheet.columns = [{ width: 30 }, { width: 48 }, ...Array.from({ length: 6 }, () => ({ width: 14 }))];
		styleHeader(sheet);
		for (const row of sheet.getRows(2, sheet.rowCount) || []) row.alignment = { vertical: 'top', wrapText: true };
	}
	{
		const sheet = book.addWorksheet('Run diagnostics');
		sheet.addRow(['Source', 'Message']);
		for (const val of run.runDiagnostics) sheet.addRow(['Terminal', val]);
		if (!run.runDiagnostics.length) sheet.addRow(['Run', 'No run-level diagnostics captured.']);
		sheet.columns = [{ width: 18 }, { width: 120 }];
		styleHeader(sheet);
		for (const row of sheet.getRows(2, sheet.rowCount) || []) row.alignment = { vertical: 'top', wrapText: true };
	}
	book.views = [{ x: 0, y: 0, width: 19200, height: 10800, visibility: 'visible', activeTab: 0, firstSheet: 0 }];
	if (run.workspaceState) {
		const state = book.addWorksheet('Workspace state', { state: 'veryHidden' });
		const data = Buffer.from(JSON.stringify(run.workspaceState)).toString('base64');
		for (let offset = 0; offset < data.length; offset += 30000) state.addRow([data.slice(offset, offset + 30000)]);
	}
	await book.xlsx.writeFile(file);
	await neutralizeApplicationMetadata(file);
};

// AGGREGATE WORKBOOK
/**
 * Copies tabular content, cell styling, merges, and embedded images into one named worksheet.
 *
 * @param src Worksheet whose cells, formatting, merges, and images are copied.
 * @param tgt Empty destination worksheet receiving the copied content.
 * @param srcBook Workbook that owns image references in the source worksheet.
 * @param tgtBook Workbook that receives cloned image references.
 */
const copyWorksheet = (src: ExcelJS.Worksheet, tgt: ExcelJS.Worksheet, srcBook: ExcelJS.Workbook, tgtBook: ExcelJS.Workbook): void => {
	tgt.properties = structuredClone(src.properties);
	tgt.views = structuredClone(src.views);
	tgt.pageSetup = structuredClone(src.pageSetup);
	tgt.headerFooter = structuredClone(src.headerFooter);
	tgt.state = src.state;
	tgt.columns = src.columns.map(c => ({ width: c.width, hidden: c.hidden, outlineLevel: c.outlineLevel, style: structuredClone(c.style), header: structuredClone(c.header), key: c.key }));
	src.eachRow({ includeEmpty: true }, (r, v) => {
		const tgtRow = tgt.getRow(v);
		tgtRow.height = r.height;
		tgtRow.hidden = r.hidden;
		tgtRow.outlineLevel = r.outlineLevel;
		r.eachCell({ includeEmpty: true }, (cell, colNumber) => {
			const tgtCell = tgtRow.getCell(colNumber);
			tgtCell.value = structuredClone(cell.value);
			tgtCell.style = structuredClone(cell.style);
			if (cell.note) tgtCell.note = structuredClone(cell.note);
			if (cell.dataValidation) tgtCell.dataValidation = structuredClone(cell.dataValidation);
		});
	});
	for (const range of src.model.merges || []) tgt.mergeCells(range);
	for (const { imageId: imgId, range } of src.getImages()) {
		tgt.addImage(tgtBook.addImage(srcBook.getImage(Number(imgId))), structuredClone(range));
	}
};
/**
 * Combines per-repository Reporting workbooks into an all-tests workbook.
 *
 * @param file Output path for the aggregate workbook.
 * @param srcs Repository labels and source report.xlsx paths.
 *
 * @return A promise that resolves after summaries, detailed rows, and screenshot images are copied.
 */
export const mergeSpreadsheets = async (file: string, srcs: readonly SpreadsheetSrc[]): Promise<void> => {
	if (!srcs.length) throw new Error('At least one Reporting workbook is required to create an aggregate spreadsheet.');
	const aggregate = new ExcelJS.Workbook();
	aggregate.creator = 'Test evidence reporter';
	aggregate.lastModifiedBy = 'Test evidence reporter';
	aggregate.title = 'Aggregate test evidence spreadsheet';
	aggregate.subject = 'Cross-repository Playwright results and screenshots';
	aggregate.description = 'Programmatically combined repository test evidence.';
	const summary = aggregate.addWorksheet('All tests');
	let summaryHeader: ExcelJS.CellValue[] | undefined;
	const usedSheetNames = new Set(['all tests']);
	for (const { label, file: srcFile } of srcs) {
		const srcBook = new ExcelJS.Workbook();
		await srcBook.xlsx.readFile(srcFile);
		const srcSummary = srcBook.getWorksheet('Summary');
		if (!srcSummary) throw new Error(`Reporting workbook has no Summary worksheet: ${srcFile}`);
		const header = valsForRow(srcSummary.getRow(1)) as ExcelJS.CellValue[];
		if (!summaryHeader) {
			summaryHeader = ['Repository', ...header];
			summary.addRow(summaryHeader);
		} else if (header.length !== summaryHeader.length - 1 || header.some((v, i) => v !== summaryHeader?.[i + 1])) {
			throw new Error(`Reporting workbook Summary columns do not match the aggregate contract: ${srcFile}`);
		}
		for (let rowNum = 2; rowNum <= srcSummary.rowCount; rowNum++) {
			const row = srcSummary.getRow(rowNum);
			if (!row.hasValues) continue;
			// hygiene-ignore single-use -- Keep this new row so each copied cell style targets the same aggregate row.
			const aggregateRow = summary.addRow([label, ...valsForRow(row)]);
			row.eachCell({ includeEmpty: true }, (s, c) => {
				aggregateRow.getCell(c + 1).style = structuredClone(s.style);
			});
		}
		for (const srcSheet of srcBook.worksheets) {
			if (srcSheet.name === 'Summary') continue;
			const base =
				`${label} ${srcSheet.name}`
					.replace(/[\\/*?:[\]]/gu, '_')
					.replace(/^'+|'+$/gu, '')
					.slice(0, 31) || 'Results';
			let sheetName = base;
			let suffix = 2;
			while (usedSheetNames.has(sheetName.toLowerCase())) {
				const postfix = ` (${suffix++})`;
				sheetName = `${base.slice(0, 31 - postfix.length)}${postfix}`;
			}
			usedSheetNames.add(sheetName.toLowerCase());
			copyWorksheet(srcSheet, aggregate.addWorksheet(sheetName), srcBook, aggregate);
		}
	}
	if (!summaryHeader) throw new Error('No summary rows were available in the Reporting workbooks.');
	summary.columns = [{ width: 18 }, ...summaryHeader.slice(1).map(() => ({ width: 18 }))];
	summary.views = [{ showGridLines: false, state: 'frozen', ySplit: 1 }];
	summary.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
	summary.getRow(1).fill = { fgColor: { argb: 'FF1F4E78' }, pattern: 'solid', type: 'pattern' };
	for (const row of summary.getRows(2, summary.rowCount) || []) row.alignment = { vertical: 'top', wrapText: true };
	aggregate.views = [{ x: 0, y: 0, width: 19200, height: 10800, visibility: 'visible', activeTab: 0, firstSheet: 0 }];
	await aggregate.xlsx.writeFile(file);
	await neutralizeApplicationMetadata(file);
};

/**
 * Recovers the versioned workspace result inventory from an aggregation workbook.
 *
 * @param file Workbook from a preceding workspace aggregation.
 * @return Previous structured results when the workbook carries a state sheet.
 */
export async function readWorkspaceState(file: string): Promise<WorkspaceState | undefined> {
	const book = new ExcelJS.Workbook();
	await fs.promises.access(file);
	await book.xlsx.readFile(file);
	const sheet = book.getWorksheet('Workspace state');
	if (!sheet) return undefined;
	const chunks: string[] = [];
	for (let row = 1; row <= sheet.rowCount; row++) chunks.push(sheet.getCell(row, 1).text);
	const state = JSON.parse(Buffer.from(chunks.join(''), 'base64').toString('utf8'));
	if (state?.version !== 1 || !Array.isArray(state.results) || !Array.isArray(state.runDiagnostics)) throw new Error('Invalid workspace report state.');
	return state;
}
