// The tests run on real Postgres, in a database whose name ends in "_test". It gets emptied.
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { db, pool } from "@/lib/db";

export async function resetDatabase() {
  const { rows } = await pool.query<{ name: string }>("select current_database() as name");
  if (!rows[0].name.endsWith("_test")) throw new Error(`Refusing to empty "${rows[0].name}".`);
  await migrate(db, { migrationsFolder: "drizzle" });
  const tables = await pool.query<{ name: string }>("select quote_ident(tablename) as name from pg_tables where schemaname = 'public'");
  await pool.query(`truncate ${tables.rows.map((table) => table.name).join(", ")} restart identity cascade`);
}

export const closeDatabase = () => pool.end();
