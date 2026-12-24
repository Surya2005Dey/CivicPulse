// A real Postgres for the tests, started from node_modules. Nothing has to be installed,
// its files live in a temporary folder, and they are deleted when the run ends.
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";

const PORT = 54393; // not the usual port, so it does not clash with other projects

export const localUrl = (database: string) => `postgres://postgres:postgres@127.0.0.1:${PORT}/${database}`;

/** Starts the server with one empty database. Returns the function that stops it. */
export async function startLocalPostgres(database: string) {
  const directory = mkdtempSync(path.join(tmpdir(), "civicpulse-pg-"));
  const server = new EmbeddedPostgres({
    databaseDir: directory,
    user: "postgres",
    password: "postgres",
    port: PORT,
    persistent: true, // deleted below, because the library's own delete fails on a locked file
    // Windows would otherwise pick a character set that cannot hold every language.
    initdbFlags: ["--encoding=UTF8", "--locale=C"],
    onLog: () => {},
    onError: () => {},
  });
  await server.initialise();
  await server.start();
  await server.createDatabase(database);
  return async () => {
    await server.stop();
    // Windows can hold the files for a moment after the server exits. A leftover folder does no harm.
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }).catch((error) =>
      console.warn("test database folder not removed", error.message),
    );
  };
}
