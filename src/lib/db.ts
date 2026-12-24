import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

// One pool per server process. It opens no connection until the first query.
const cache = globalThis as unknown as { pgPool?: Pool };

function createPool() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 5 });
  // Neon closes idle connections when it goes to sleep. Without this the process would crash.
  pool.on("error", (error) => console.error("database connection lost", error.message));
  return pool;
}

export const pool = (cache.pgPool ??= createPool());
export const db = drizzle(pool, { schema });
export type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
