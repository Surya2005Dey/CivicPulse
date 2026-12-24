// Direct access to the TEST database only, for things a browser cannot do (such as letting days pass).
import { eq, gt } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "../src/lib/schema";
import { E2E_DATABASE_URL, E2E_DB_NAME } from "./env";

const { areas, comments, departments, issues, media } = schema;

let pool: Pool | undefined;

export function testDb() {
  if (new URL(E2E_DATABASE_URL).pathname !== `/${E2E_DB_NAME}`) throw new Error(`Only "${E2E_DB_NAME}" may be used.`);
  pool ??= new Pool({ connectionString: E2E_DATABASE_URL, max: 3 });
  return drizzle(pool, { schema });
}

export async function closeDb() {
  await pool?.end();
  pool = undefined;
}

export const issueDoc = async (id: string) => (await testDb().select().from(issues).where(eq(issues.id, id)))[0];
export const departmentDoc = async (key: string) => (await testDb().select().from(departments).where(eq(departments.key, key)))[0];
export const areaDoc = async (key: string) => (await testDb().select().from(areas).where(eq(areas.key, key)))[0];

export const updateIssue = (id: string, values: Partial<typeof issues.$inferInsert>) =>
  testDb().update(issues).set(values).where(eq(issues.id, id));

/**
 * The app limits reports, comments and uploads per person per hour or day. A test run files
 * far more than a person would, so what earlier tests made is moved back in time.
 */
export async function ageEarlierActivity() {
  const db = testDb();
  const twoDaysAgo = new Date(Date.now() - 48 * 3600_000);
  const hourAgo = new Date(Date.now() - 3600_000);
  const earlier = new Date(Date.now() - 2 * 3600_000);
  await db.update(issues).set({ createdAt: earlier }).where(gt(issues.createdAt, hourAgo));
  await db.update(comments).set({ createdAt: earlier }).where(gt(comments.createdAt, hourAgo));
  await db.update(media).set({ createdAt: twoDaysAgo }).where(gt(media.createdAt, twoDaysAgo));
}
