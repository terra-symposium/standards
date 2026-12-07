/** Applies the Hygiene dashboard schema migrations in filename order. */
import { neon } from '@neondatabase/serverless';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

export function orderSqlMigrations(files: string[]): string[] {
	return files.filter(f => /^\d+.*\.sql$/.test(f)).sort();
}

export function splitMigrationStatements(contents: string): string[] {
	return contents
		.split(';')
		.map(s => s.trim())
		.filter(Boolean);
}

export async function applySqlMigrations(
	files: string[],
	dir: URL,
	readFile: (file: URL, encoding: BufferEncoding) => string = (file, encoding) => readFileSync(file, encoding),
	query: (statement: string) => Promise<unknown> = async () => undefined,
): Promise<number> {
	let count = 0;
	for (const file of files) {
		for (const statement of splitMigrationStatements(readFile(new URL(file, dir), 'utf8'))) {
			await query(statement);
			count++;
		}
	}
	return count;
}

export async function main(
	opts: {
		env?: NodeJS.ProcessEnv;
		directory?: URL;
		listFiles?: (dir: URL) => string[];
		readFile?: (file: URL, encoding: BufferEncoding) => string;
		connect?: (url: string) => { query(statement: string): Promise<unknown> };
		log?: (message: string) => void;
	} = {},
): Promise<number> {
	const env = opts.env ?? process.env;
	const url = env.DATABASE_URL_UNPOOLED ?? env.NETLIFY_DATABASE_URL_UNPOOLED ?? env.DATABASE_URL ?? env.NETLIFY_DATABASE_URL;
	if (!url) throw new Error('A direct database URL is required');
	const dir = opts.directory ?? new URL('../migrations/', import.meta.url);
	const files = orderSqlMigrations((opts.listFiles ?? (dir => readdirSync(dir)))(dir));
	const connection = (
		opts.connect ??
		(connectionUrl => {
			const sql = neon(connectionUrl);
			return { query: async (statement: string) => sql.query(statement) };
		})
	)(url);
	const count = await applySqlMigrations(files, dir, opts.readFile, connection.query.bind(connection));
	(opts.log ?? console.info)(`Applied ${count} schema statements from ${files.length} migrations.`);
	return count;
}

if ((process.argv[1] ? pathToFileURL(process.argv[1]).href : '') === import.meta.url || fileURLToPath(import.meta.url) === process.argv[1])
	void main().catch((err: unknown) => {
		console.error(err instanceof Error ? err.message : 'Migration failed.');
		process.exitCode = 1;
	});
