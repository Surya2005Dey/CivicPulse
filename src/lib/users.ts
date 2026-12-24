import { and, asc, eq, ilike, or } from "drizzle-orm";
import type { Role } from "./constants";
import { db } from "./db";
import { user } from "./schema";

export type AppUser = {
  id: string;
  name: string;
  email: string;
  role: Role;
  departmentKey?: string;
  emailVerified?: boolean;
};

// Better Auth owns the "user" table. We only read it here, and change roles.
function toUser(row: typeof user.$inferSelect): AppUser {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    departmentKey: row.departmentKey || undefined,
    emailVerified: row.emailVerified,
  };
}

export async function getUserById(id: string): Promise<AppUser | null> {
  const [row] = await db.select().from(user).where(eq(user.id, id));
  return row ? toUser(row) : null;
}

export async function listUsers(
  filter: { role?: Role; departmentKey?: string } = {},
  options: { search?: string; limit?: number } = {},
): Promise<AppUser[]> {
  // The search is plain text: % and _ must not act as wildcards. ilike() skips the column's
  // own clean-up, so the NUL character that Postgres refuses is removed here.
  const search = options.search?.replaceAll("\0", "");
  const pattern = search ? `%${search.replace(/[\\%_]/g, "\\$&")}%` : undefined;
  const rows = await db
    .select()
    .from(user)
    .where(
      and(
        filter.role ? eq(user.role, filter.role) : undefined,
        filter.departmentKey ? eq(user.departmentKey, filter.departmentKey) : undefined,
        pattern ? or(ilike(user.name, pattern), ilike(user.email, pattern)) : undefined,
      ),
    )
    .orderBy(asc(user.name))
    .limit(options.limit ?? 500);
  return rows.map(toUser);
}

/** Officers who should hear about an issue: those of its department, and those not tied to one. */
export async function officersFor(departmentKey?: string): Promise<AppUser[]> {
  const officers = await listUsers({ role: "officer" });
  return officers.filter((o) => !o.departmentKey || o.departmentKey === departmentKey);
}

export async function updateUserRole(id: string, role: Role, departmentKey?: string) {
  await db.update(user).set({ role, departmentKey: departmentKey ?? null }).where(eq(user.id, id));
}
