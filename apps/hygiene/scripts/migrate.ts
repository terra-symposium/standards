/** Applies the Hygiene dashboard schema migrations in filename order. */
import { neon } from "@neondatabase/serverless";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

export function orderSqlMigrations(files: string[]): string[] {
  return files.filter((file) => /^\d+.*\.sql$/.test(file)).sort();
}

export function splitMigrationStatements(contents: string): string[] {
  return contents
    .split(";")
    .map((statement) => statement.trim())
    .filter(Boolean);
}

export async function applySqlMigrations(
  files: string[],
  directory: URL,
  readFile: (file: URL, encoding: BufferEncoding) => string = (
    file,
    encoding,
  ) => readFileSync(file, encoding),
  query: (statement: string) => Promise<unknown> = async () => undefined,
): Promise<number> {
  let count = 0;
  for (const file of files) {
    for (const statement of splitMigrationStatements(
      readFile(new URL(file, directory), "utf8"),
    )) {
      await query(statement);
      count++;
    }
  }
  return count;
}

type MigrationOptions = {
  env?: NodeJS.ProcessEnv;
  directory?: URL;
  listFiles?: (directory: URL) => string[];
  readFile?: (file: URL, encoding: BufferEncoding) => string;
  connect?: (url: string) => { query(statement: string): Promise<unknown> };
  log?: (message: string) => void;
};

export async function main(options: MigrationOptions = {}): Promise<number> {
  const env = options.env ?? process.env;
  const url =
    env.DATABASE_URL_UNPOOLED ??
    env.NETLIFY_DATABASE_URL_UNPOOLED ??
    env.DATABASE_URL ??
    env.NETLIFY_DATABASE_URL;
  if (!url) throw new Error("A direct database URL is required");
  const directory =
    options.directory ?? new URL("../migrations/", import.meta.url);
  const files = orderSqlMigrations(
    (options.listFiles ?? ((dir) => readdirSync(dir)))(directory),
  );
  const connection = (
    options.connect ??
    ((connectionUrl) => {
      const sql = neon(connectionUrl);
      return { query: async (statement: string) => sql.query(statement) };
    })
  )(url);
  const count = await applySqlMigrations(
    files,
    directory,
    options.readFile,
    connection.query.bind(connection),
  );
  (options.log ?? console.info)(
    `Applied ${count} schema statements from ${files.length} migrations.`,
  );
  return count;
}

const invokedPath = process.argv[1] ? pathToFileURL(process.argv[1]).href : "";
if (
  invokedPath === import.meta.url ||
  fileURLToPath(import.meta.url) === process.argv[1]
) {
  void main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "Migration failed.");
    process.exitCode = 1;
  });
}
