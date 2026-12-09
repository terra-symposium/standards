/**
 * packages/reporting/src/lib/metadata.ts
 * Neutral metadata helpers for Open XML spreadsheet and slideshow artifacts.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import fs from 'node:fs/promises';

// COMPONENTS
import JSZip from 'jszip';

/*//////////////////////////////////////////////////
CONFIG
//////////////////////////////////////////////////*/

/**
 * Replaces library-generated application labels with neutral evidence metadata.
 *
 * @param file Open XML artifact whose application metadata should be neutralized.
 */
// @terra-test-source reporting.metadata.neutralize-application
export const neutralizeApplicationMetadata = async (file: string): Promise<void> => {
	const archive = await JSZip.loadAsync(await fs.readFile(file));
	const appProps = archive.file('docProps/app.xml');
	if (!appProps) return;
	archive.file(
		'docProps/app.xml',
		(await appProps.async('string'))
			.replace(/<Application>[^<]*<\/Application>/, '<Application>Test evidence reporter</Application>')
			.replace(/<Company>[^<]*<\/Company>/, '<Company>Test evidence</Company>'),
	);
	await fs.writeFile(file, await archive.generateAsync({ type: 'nodebuffer' }));
};
