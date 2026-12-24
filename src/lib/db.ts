import { attachDatabasePool } from "@vercel/functions";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

// One pool per server process. It opens no connection until the first query.
const cache = globalThis as unknown as { pgPool?: Pool };

function createPool() {
  // The timeouts turn a stuck connection into an error instead of a page that never loads.
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 5, connectionTimeoutMillis: 10_000, idleTimeoutMillis: 5_000 });
  // On Vercel, closes idle connections before the function is frozen. Does nothing elsewhere.
  attachDatabasePool(pool);
  // Neon closes idle connections when it goes to sleep. Without this the process would crash.
  pool.on("error", (error) => console.error("database connection lost", error.message));
  return pool;
}

export const pool = (cache.pgPool ??= createPool());
export const db = drizzle(pool, { schema });
export type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
