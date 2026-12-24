import { execSync } from "node:child_process";
import { rmSync } from "node:fs";
import { Pool } from "pg";
import { startLocalPostgres } from "../tests/local-postgres";
import { E2E_DATABASE_URL, E2E_DB_NAME, E2E_ENV } from "./env";

/** Empties the test database (and no other), then seeds it. */
export default async function globalSetup() {
  const stop = process.env.E2E_DATABASE_URL ? undefined : await startLocalPostgres(E2E_DB_NAME);
  const pool = new Pool({ connectionString: E2E_DATABASE_URL });
  try {
    const { rows } = await pool.query<{ name: string }>("select current_database() as name");
    if (rows[0].name !== E2E_DB_NAME) throw new Error(`Refusing to empty "${rows[0].name}".`);
    await pool.query("drop schema if exists drizzle cascade; drop schema public cascade; create schema public;");
  } finally {
    await pool.end();
  }
  rmSync("e2e/.auth", { recursive: true, force: true });
  const env = { ...process.env, ...E2E_ENV };
  execSync("npm run db:migrate", { stdio: "inherit", env });
  execSync("npm run seed -- --allow-remote", { stdio: "inherit", env });
  return stop; // Playwright calls this when the run ends
}
