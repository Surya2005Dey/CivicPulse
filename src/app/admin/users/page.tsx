import { asc } from "drizzle-orm";
import type { Metadata } from "next";
import { updateUserRoleAction } from "@/app/actions/admin";
import { ActionForm, SubmitButton } from "@/components/ActionForm";
import { ROLES, type Role } from "@/lib/constants";
import { db } from "@/lib/db";
import { departments as departmentTable } from "@/lib/schema";
import { requireUser } from "@/lib/session";
import { listUsers } from "@/lib/users";

export const metadata: Metadata = { title: "Users · CivicPulse" };

const ROLE_LABELS: Record<Role, string> = {
  citizen: "Citizen",
  officer: "Department officer",
  worker: "Field worker",
  admin: "Super admin",
};

export default async function UsersPage({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  const raw = (await searchParams).q;
  const search = typeof raw === "string" ? raw.trim().slice(0, 100) : "";
  const admin = await requireUser(["admin"]);
  // Staff are always listed. Citizens can be many, so they are searched for.
  const [officers, workers, admins, citizens, departments] = await Promise.all([
    listUsers({ role: "officer" }, { search }),
    listUsers({ role: "worker" }, { search }),
    listUsers({ role: "admin" }, { search }),
    listUsers({ role: "citizen" }, { search, limit: 50 }),
    db.select().from(departmentTable).orderBy(asc(departmentTable.name)),
  ]);
  const users = [...admins, ...officers, ...workers, ...citizens];
  const departmentName = new Map(departments.map((d) => [d.key, d.name]));

  return (
    <>
      <div>
        <h1 className="page-title">Users</h1>
        <p className="muted">
          People sign up as citizens. Change their role here. Departments apply to officers and field workers only.
        </p>
      </div>

      <form className="flex gap-2">
        <input name="q" defaultValue={search} placeholder="Search name or email" aria-label="Search users" className="input max-w-sm" />
        <button className="btn-secondary">Search</button>
      </form>

      <ul className="space-y-3">
        {users.map((u) => (
          <li key={u.id} className="card">
            <p className="font-medium">{u.name}</p>
            <p className="muted mb-2">{u.email}</p>
            {u.id === admin.id ? (
              <p className="text-sm">
                {ROLE_LABELS[u.role]}
                {u.departmentKey && ` · ${departmentName.get(u.departmentKey) ?? u.departmentKey}`}
                <span className="muted"> (you cannot change your own role)</span>
              </p>
            ) : (
              <ActionForm action={updateUserRoleAction} success="Saved.">
                <input type="hidden" name="userId" value={u.id} />
                <div className="flex flex-wrap items-end gap-3">
                  <label>
                    <span className="label">Role</span>
                    {/* key: remount after a save, so the form reset does not show the old value */}
                    <select key={u.role} className="input" name="role" defaultValue={u.role}>
                      {ROLES.map((r) => (
                        <option key={r} value={r}>{ROLE_LABELS[r]}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span className="label">Department</span>
                    <select
                      key={u.departmentKey ?? ""}
                      className="input"
                      name="departmentKey"
                      defaultValue={u.departmentKey ?? ""}
                    >
                      <option value="">No department (an officer then sees all)</option>
                      {departments.map((d) => (
                        <option key={d.key} value={d.key}>{d.name}</option>
                      ))}
                    </select>
                  </label>
                  <SubmitButton>Save</SubmitButton>
                </div>
              </ActionForm>
            )}
          </li>
        ))}
      </ul>
      {citizens.length >= 50 && <p className="muted">Showing the first 50 citizens. Search to find others.</p>}
    </>
  );
}
