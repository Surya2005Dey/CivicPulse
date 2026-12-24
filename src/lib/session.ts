import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { auth } from "./auth";
import type { Role } from "./constants";
import type { AppUser } from "./users";

export const HOME_BY_ROLE: Record<Role, string> = {
  citizen: "/citizen",
  officer: "/officer",
  worker: "/worker",
  admin: "/admin",
};

export const getSessionUser = cache(async (): Promise<AppUser | null> => {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return null;
  const user = session.user as typeof session.user & { role?: Role; departmentKey?: string | null };
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role ?? "citizen",
    departmentKey: user.departmentKey || undefined,
  };
});

/** Use at the top of every protected page and server action. */
export async function requireUser(roles?: Role[]): Promise<AppUser> {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (roles && !roles.includes(user.role)) redirect(HOME_BY_ROLE[user.role]);
  return user;
}
