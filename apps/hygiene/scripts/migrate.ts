/**
 * apps/hygiene/scripts/migrate.ts
 * Applies authored SQL schema migrations in filename order using a configured direct database connection.
 */

/*//////////////////////////////////////////////////
IMPORTS
//////////////////////////////////////////////////*/

// API
import { neon } from '@neondatabase/serverless';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * Selects migration filenames in deterministic execution order.
 *
 * @param files Candidate filenames from the migration directory.
 *
 * @returns Sorted SQL migration filenames.
 */
export function orderSqlMigrations(files: string[]): string[] {
	return files.filter(f => /^\d+.*\.sql$/.test(f)).sort();
}

/**
 * Splits SQL without breaking quoted strings or dollar-quoted blocks.
 *
 * @param contents Complete SQL migration text.
 *
 * @returns Ordered nonempty SQL statements.
 */
export function splitMigrationStatements(contents: string): string[] {
	const statements: string[] = [];
	let start = 0;
	let cursor = 0;
	let quote: string | undefined;
	let inString = false;
	while (cursor < contents.length) {
		if (quote) {
			if (contents.startsWith(quote, cursor)) {
				cursor += quote.length;
				quote = undefined;
			} else cursor++;
			continue;
		}
		const char = contents[cursor];
		if (char === "'") {
			if (inString && contents[cursor + 1] === "'") cursor += 2;
			else {
				inString = !inString;
				cursor++;
			}
			continue;
		}
		if (!inString && char === '$') {
			const tag = contents.slice(cursor).match(/^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/u)?.[0];
			if (tag) {
				quote = tag;
				cursor += tag.length;
				continue;
			}
		}
		if (!inString && char === ';') {
			const statement = contents.slice(start, cursor).trim();
			if (statement) statements.push(statement);
			start = cursor + 1;
		}
		cursor++;
	}
	const finalStatement = contents.slice(start).trim();
	if (finalStatement) statements.push(finalStatement);
	return statements;
}

/**
 * Reads and executes each selected migration statement sequentially.
 *
 * @param files Ordered migration filenames.
 * @param dir Migration directory URL.
 * @param readFile Migration file reader.
 * @param query Statement executor.
 *
 * @returns Number of executed SQL statements.
 */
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

/**
 * Selects the configured direct database connection and applies all migration files.
 *
 * @param opts Optional explicit environment, directory, IO and connection dependencies.
 *
 * @returns Number of applied statements.
 */
export async function main(
	opts: {
		env?: NodeJS.ProcessEnv;
		directory?: URL;
		listFiles?: (dir: URL) => string[];
		readFile?: (file: URL, encoding: BufferEncoding) => string;
		connect?: (url: string) => { query(statement: string): Promise<unknown> };
		log?: (msg: string) => void;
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
			// hygiene-ignore single-use -- Create one SQL client before closing over it; inlining would construct a new client for each migration statement.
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
