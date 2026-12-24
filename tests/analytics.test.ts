// Runs against a real Postgres database that is emptied first.
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Category, Status } from "@/lib/constants";
import type { AppUser } from "@/lib/users";

const session = vi.hoisted(() => ({ user: null as unknown }));

// The admin actions need a signed-in admin and Next's cache, which do not exist outside a request.
vi.mock("@/lib/session", () => ({ requireUser: async () => session.user }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const { db } = await import("@/lib/db");
const { departments, issues, user: userTable } = await import("@/lib/schema");
const { closeDatabase, resetDatabase } = await import("./database");
const { getAnalytics, getScorecard, formatDuration, formatRate } = await import("@/lib/analytics");
const actions = await import("@/app/actions/admin");
const { getUserById } = await import("@/lib/users");

const now = new Date("2026-06-30T00:00:00Z");
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3600_000);

type Seed = {
  id?: string;
  status: Status;
  departmentKey?: string;
  category?: Category;
  ageHours?: number;
  takenHours?: number; // report to resolvedAt
  dueInHours?: number;
  claimed?: boolean;
  reopenCount?: number;
  lat?: number;
  repeatOfId?: string;
  title?: string;
  assigneeId?: string;
};

async function addIssues(...seeds: Seed[]) {
  await db.insert(issues).values(
    seeds.map((s) => {
      const createdAt = hoursAgo(s.ageHours ?? 100);
      return {
        id: s.id,
        title: s.title ?? "Secret title",
        description: "Secret description",
        category: s.category ?? "pothole",
        status: s.status,
        departmentKey: s.departmentKey,
        lat: s.lat ?? 22.57,
        lng: 88.36,
        address: "Secret lane",
        reporterId: "secret-reporter",
        assigneeId: s.assigneeId,
        assigneeName: "Secret Worker",
        dueAt: new Date(now.getTime() + (s.dueInHours ?? 10) * 3600_000),
        resolvedAt: s.takenHours === undefined ? undefined : new Date(createdAt.getTime() + s.takenHours * 3600_000),
        fixedAt: s.claimed || s.takenHours !== undefined ? createdAt : undefined,
        reopenCount: s.reopenCount ?? 0,
        repeatOfId: s.repeatOfId,
        createdAt,
      };
    }),
  );
}

async function addUser(role: AppUser["role"], departmentKey?: string) {
  const id = crypto.randomUUID();
  const user = { id, name: `${role}-${id}`, email: `${id}@x.test`, role, departmentKey };
  await db.insert(userTable).values(user);
  return user as AppUser;
}

function form(fields: Record<string, string | string[]>) {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) {
    for (const item of [value].flat()) data.append(name, item);
  }
  return data;
}

beforeAll(resetDatabase);

beforeEach(async () => {
  await db.delete(issues);
  await db.delete(departments);
  await db.delete(userTable);
  await db.insert(userTable).values({ id: "secret-reporter", name: "Secret Reporter", email: "secret@x.test" });
  await db.insert(departments).values([
    { key: "roads", name: "Roads", categories: ["pothole"], slaHours: 96 },
    { key: "water", name: "Water", categories: ["water_leak"], slaHours: 24 },
  ]);
});

afterAll(closeDatabase);

describe("figures", () => {
  it("counts only confirmed issues as fixed and leaves out rejected and duplicate", async () => {
    await addIssues(
      { status: "confirmed", departmentKey: "roads", takenHours: 10 },
      { status: "confirmed", departmentKey: "roads", takenHours: 20 },
      { status: "confirmed", departmentKey: "roads", takenHours: 60 },
      { status: "closed_unconfirmed", departmentKey: "roads", takenHours: 500 },
      { status: "fixed", departmentKey: "roads", claimed: true },
      { status: "assigned", departmentKey: "roads", dueInHours: -1 },
      { status: "rejected", departmentKey: "roads" },
      { status: "duplicate", departmentKey: "roads" },
    );
    const { totals } = await getAnalytics({ now });
    expect(totals).toMatchObject({
      total: 6, open: 1, overdue: 1, awaitingConfirmation: 1, pending: 2, confirmed: 3, unconfirmed: 1,
      confirmedRate: 0.75, averageHours: 30, medianHours: 20,
    });
  });

  it("measures each department, keeps unrouted issues visible and can filter", async () => {
    await addIssues(
      { status: "reopened", departmentKey: "roads", claimed: true, reopenCount: 2, dueInHours: -5 },
      { status: "confirmed", departmentKey: "roads", takenHours: 4 },
      { status: "confirmed", departmentKey: "roads", takenHours: 8 },
      { status: "submitted", departmentKey: "water", category: "water_leak" },
      { status: "submitted", category: "other" },
    );
    const all = await getAnalytics({ now });
    expect(all.departments.map((d) => d.name)).toEqual(["Roads", "Water", "No department"]);
    expect(all.departments[0]).toMatchObject({ open: 1, overdue: 1, confirmed: 2, reopenRate: 1 / 3, medianHours: 6 });
    expect(all.departments[1]).toMatchObject({ open: 1, confirmedRate: null, reopenRate: null, medianHours: null });

    const water = await getAnalytics({ departmentKey: "water", now });
    expect(water.departments.map((d) => d.name)).toEqual(["Water"]);
    expect(water.totals.total).toBe(1);
    expect(water.categories.map((c) => c.category)).toEqual(["water_leak"]);
  });

  it("groups nearby points and lists repeat problems", async () => {
    await addIssues(
      { id: "earlier", status: "submitted", departmentKey: "roads", lat: 22.5701 },
      { status: "confirmed", departmentKey: "roads", lat: 22.5702, takenHours: 1, ageHours: 200 },
      { status: "submitted", departmentKey: "roads", lat: 22.5703, repeatOfId: "earlier", title: "Back again" },
      { status: "submitted", departmentKey: "roads", lat: 22.6 },
      { status: "rejected", departmentKey: "roads", lat: 22.6 },
    );
    const { hotspots, repeats, repeatCount } = await getAnalytics({ now });
    expect(hotspots).toHaveLength(1);
    expect(hotspots[0]).toMatchObject({ lat: 22.57, total: 3, open: 2, categories: ["pothole"] });
    expect(repeatCount).toBe(1);
    expect(repeats[0]).toMatchObject({ title: "Back again", previousIssueId: "earlier" });
  });

  it("publishes aggregates only", async () => {
    await addIssues(
      { id: "secret-earlier", status: "rejected", departmentKey: "roads" },
      { status: "confirmed", departmentKey: "roads", takenHours: 4, repeatOfId: "secret-earlier" },
    );
    const card = await getScorecard(now);
    expect(card.departments[0]).toMatchObject({ name: "Roads", confirmedRate: 1 });
    expect(JSON.stringify(card)).not.toMatch(/secret|22\.5|[a-f0-9]{8}-[a-f0-9]{4}/i);
  });

  it("copes with no issues and formats values", async () => {
    const { totals, hotspots } = await getAnalytics({ now });
    expect(totals).toMatchObject({ total: 0, confirmedRate: null, averageHours: null, medianHours: null });
    expect(hotspots).toEqual([]);
    expect([formatRate(null), formatRate(0.5)]).toEqual(["—", "50%"]);
    expect([formatDuration(null), formatDuration(0.2), formatDuration(5), formatDuration(72)])
      .toEqual(["—", "under 1 h", "5 h", "3.0 days"]);
  });
});

describe("admin actions", () => {
  let admin: AppUser;
  beforeEach(async () => {
    admin = await addUser("admin");
    session.user = admin;
  });

  const parks = { name: "Parks", key: "parks", categories: ["garbage"], slaHours: "48" };

  it("creates a department and keeps each category in one department", async () => {
    expect(await actions.createDepartmentAction({}, form(parks))).toEqual({ ok: true });
    const clash = await actions.createDepartmentAction({}, form({ ...parks, key: "lights", categories: ["pothole"] }));
    expect(clash.error).toContain("already belongs to Roads");
    expect((await actions.createDepartmentAction({}, form({ ...parks, categories: [] }))).error).toContain("key");
    expect((await actions.createDepartmentAction({}, form({ ...parks, key: "x y" }))).error).toContain("Key");
    expect((await actions.createDepartmentAction({}, form({ ...parks, slaHours: "" }))).error).toBeTruthy();
    expect(await db.$count(departments)).toBe(3);
  });

  it("edits a department but does not rename a key that is in use", async () => {
    const [roads] = await db.select().from(departments).where(eq(departments.key, "roads"));
    const edit = { departmentId: roads.id, name: "Roads and bridges", key: "roads", categories: ["pothole", "road_damage"], slaHours: "50" };
    expect(await actions.updateDepartmentAction({}, form(edit))).toEqual({ ok: true });
    expect((await db.select().from(departments).where(eq(departments.id, roads.id)))[0].slaHours).toBe(50);

    await addIssues({ status: "submitted", departmentKey: "roads" });
    const renamed = await actions.updateDepartmentAction({}, form({ ...edit, key: "streets" }));
    expect(renamed.error).toContain("cannot change");
  });

  it("promotes a citizen and drops the department for roles without one", async () => {
    const person = await addUser("citizen");
    const change = (role: string, departmentKey: string) =>
      actions.updateUserRoleAction({}, form({ userId: person.id, role, departmentKey }));
    expect(await change("officer", "water")).toEqual({ ok: true });
    expect(await getUserById(person.id)).toMatchObject({ role: "officer", departmentKey: "water" });
    expect(await change("citizen", "water")).toEqual({ ok: true });
    expect((await getUserById(person.id))!.departmentKey).toBeUndefined();
    expect((await change("worker", "nope")).error).toContain("Department not found");
    expect((await change("king", "")).error).toBeTruthy();
  });

  it("stops self changes and stranding a worker's tasks", async () => {
    const own = await actions.updateUserRoleAction({}, form({ userId: admin.id, role: "citizen", departmentKey: "" }));
    expect(own.error).toContain("your own role");

    const worker = await addUser("worker");
    await addIssues({ status: "in_progress", departmentKey: "roads", assigneeId: worker.id });
    const demote = await actions.updateUserRoleAction({}, form({ userId: worker.id, role: "citizen", departmentKey: "" }));
    expect(demote.error).toContain("unfinished");
    expect((await getUserById(worker.id))!.role).toBe("worker");
  });
});
