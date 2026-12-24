import { localUrl, startLocalPostgres } from "./local-postgres";

/** Starts the local database, unless TEST_DATABASE_URL points the tests somewhere else. */
export default async function setup() {
  if (process.env.TEST_DATABASE_URL) return;
  console.log(`Starting a local Postgres for the tests (${localUrl("civicpulse_test")})`);
  return startLocalPostgres("civicpulse_test");
}
