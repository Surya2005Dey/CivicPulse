// A real Postgres for the tests, started from node_modules. Nothing has to be installed,
// its files live in a temporary folder, and they are deleted when the run ends.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";

const PORT = 54393; // not the usual port, so it does not clash with other projects

export const localUrl = (database: string) => `postgres://postgres:postgres@127.0.0.1:${PORT}/${database}`;

/** Starts the server with one empty database. Returns the function that stops it. */
export async function startLocalPostgres(database: string) {
  const server = new EmbeddedPostgres({
    databaseDir: mkdtempSync(path.join(tmpdir(), "civicpulse-pg-")),
    user: "postgres",
    password: "postgres",
    port: PORT,
    persistent: false,
    // Windows would otherwise pick a character set that cannot hold every language.
    initdbFlags: ["--encoding=UTF8", "--locale=C"],
    onLog: () => {},
    onError: () => {},
  });
  await server.initialise();
  await server.start();
  await server.createDatabase(database);
  return () => server.stop();
}
