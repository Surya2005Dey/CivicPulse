// Attacks on who may do what. Runs against a real Postgres database that is emptied
// afterwards. Sessions are real: people sign up through Better Auth and the actions read their cookie.
import { readdirSync } from "node:fs";
import path from "node:path";
import { and, desc, eq, isNull } from "drizzle-orm";
import { renderToString } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_STORED_MEDIA_BYTES, type Role } from "@/lib/constants";
import type { AppUser } from "@/lib/users";

const request = vi.hoisted(() => {
  process.env.BETTER_AUTH_URL = "http://localhost:3100";
  process.env.BETTER_AUTH_SECRET = "security-test-only-secret-0123456789abcdef";
  process.env.CRON_SECRET = "security-test-only-cron-secret";
  // Nothing here may reach an outside service.
  for (const name of ["RESEND_API_KEY", "EMAIL_FROM", "CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"]) {
    delete process.env[name];
  }
  return { cookie: "" }; // the cookie of whoever is making the current request
});

vi.mock("next/headers", () => ({
  headers: async () => new Headers(request.cookie ? { cookie: request.cookie } : {}),
  cookies: async () => ({ set: () => {} }),
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT ${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const { db, pool } = await import("@/lib/db");
const { auth } = await import("@/lib/auth");
const { areas, comments, departments, issueHistory, issues, issueSupporters, media, notifications, reports, user } = await import("@/lib/schema");
const { closeDatabase, resetDatabase } = await import("./database");
const { getUserById, updateUserRole } = await import("@/lib/users");
const service = await import("@/lib/service");
const adminActions = await import("@/app/actions/admin");
const issueActions = await import("@/app/actions/issues");
const notificationActions = await import("@/app/actions/notifications");


const ORIGIN = "http://localhost:3100";
const PASSWORD = "Security-test-1";

// ---------------------------------------------------------------------------------------------
// People

const CAST = {
  citizen: { role: "citizen" },
  neighbour: { role: "citizen" },
  roadsOfficer: { role: "officer", departmentKey: "roads" },
  wasteOfficer: { role: "officer", departmentKey: "waste" },
  roadsWorker: { role: "worker", departmentKey: "roads" },
  roadsWorker2: { role: "worker", departmentKey: "roads" },
  wasteWorker: { role: "worker", departmentKey: "waste" },
  admin: { role: "admin" },
} satisfies Record<string, { role: Role; departmentKey?: string }>;
type Persona = keyof typeof CAST;

const people = {} as Record<Persona, AppUser & { cookie: string }>;

function authRequest(route: string, body: unknown, options: { cookie?: string; origin?: string } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json", origin: options.origin ?? ORIGIN };
  if (options.cookie) headers.cookie = options.cookie;
  return auth.handler(new Request(`${ORIGIN}/api/auth${route}`, { method: "POST", headers, body: JSON.stringify(body) }));
}

const cookieOf = (response: Response) => response.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");

const userByEmail = async (email: string) => (await db.select().from(user).where(eq(user.email, email)))[0] ?? null;

async function signUp(email: string, extra: Record<string, unknown> = {}) {
  const response = await authRequest("/sign-up/email", { email, password: PASSWORD, name: email.split("@")[0], ...extra });
  return { response, cookie: cookieOf(response) };
}

/** Runs `work` as if this person's browser sent the request. null means signed out. */
async function as<T>(who: Persona | { cookie: string } | null, work: () => Promise<T>): Promise<T> {
  request.cookie = who === null ? "" : typeof who === "string" ? people[who].cookie : who.cookie;
  try {
    return await work();
  } finally {
    request.cookie = "";
  }
}

// ---------------------------------------------------------------------------------------------
// Data

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2, 0, 0, 0, 0, 0xff, 0xd9]);
const photo = () => new File([JPEG], "photo.jpg", { type: "image/jpeg" });

function form(fields: Record<string, string | Blob | string[]>) {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) {
    for (const item of Array.isArray(value) ? value : [value]) data.append(name, item);
  }
  return data;
}

const REPORT = {
  title: "Deep pothole here",
  description: "A deep pothole on the road.",
  category: "pothole",
  priority: "medium",
  lat: "22.5700",
  lng: "88.3600",
};

type Ids = Record<"submitted" | "twin" | "garbage" | "verified" | "assigned" | "inProgress" | "fixed", string> & {
  roads: string;
  area: string;
  notification: string;
};
let ids: Ids;

async function newIssue(lat: number, category: "pothole" | "garbage" = "pothole", reporter: Persona = "citizen") {
  return service.createIssue(people[reporter], {
    title: `${category} at ${lat}`,
    description: "Something is wrong here.",
    category,
    priority: "medium",
    lat,
    lng: 88.36,
  });
}

/** A fresh set of issues in every state the actions can act on. */
async function seed() {
  // Deleting issues also removes their supporters, votes, history, reports, comments and notifications.
  for (const table of [issues, media, notifications, areas, departments]) await db.delete(table);
  for (const [name, cast] of Object.entries(CAST)) {
    const departmentKey = "departmentKey" in cast ? cast.departmentKey : undefined;
    await updateUserRole(people[name as Persona].id, cast.role, departmentKey);
  }
  const [roads] = await db.insert(departments).values({ key: "roads", name: "Roads", categories: ["pothole"], slaHours: 72 }).returning();
  await db.insert(departments).values({ key: "waste", name: "Waste", categories: ["garbage"], slaHours: 48 });

  const submitted = await newIssue(22.57);
  const twin = await newIssue(22.57, "pothole", "neighbour");
  const garbage = await newIssue(22.57, "garbage");
  const verified = await newIssue(22.58);
  const assigned = await newIssue(22.59);
  const inProgress = await newIssue(22.6);
  const fixed = await newIssue(22.61);

  const officer = people.roadsOfficer;
  const worker = people.roadsWorker;
  for (const id of [verified, assigned, inProgress, fixed]) await service.verifyIssue(officer, id);
  for (const id of [assigned, inProgress, fixed]) await service.assignIssue(officer, id, worker.id);
  for (const id of [inProgress, fixed]) await service.startWork(worker, id);
  const [after] = await db
    .insert(media)
    .values({ ownerId: worker.id, contentType: "image/jpeg", size: JPEG.length, data: Buffer.from(JPEG) })
    .returning();
  await service.markFixed(worker, fixed, { mediaId: after.id });

  // Created after the issues, so "reassign existing issues" has something to do.
  const [area] = await db.insert(areas).values({ key: "north", name: "North", lat: 22.57, lng: 88.36, radiusMeters: 200 }).returning();
  const [notification] = await db
    .insert(notifications)
    .values({ userId: people.citizen.id, issueId: submitted, message: "For the citizen only" })
    .returning();

  ids = {
    submitted,
    twin,
    garbage,
    verified,
    assigned,
    inProgress,
    fixed,
    roads: roads.id,
    area: area.id,
    notification: notification.id,
  };
}

/** Everything an action could change, so "refused" can mean "nothing happened". */
async function snapshot() {
  const tables = ["issues", "issue_supporters", "issue_votes", "issue_history", "reports", "media", "comments", "notifications", "departments", "areas", '"user"'];
  const all = await Promise.all(tables.map(async (table) => (await pool.query(`select * from ${table} as t order by t::text`)).rows));
  return JSON.stringify(all);
}

beforeAll(async () => {
  await resetDatabase();
  // Better Auth switches its origin check off under a test runner. Put it back, as on a real server.
  (await auth.$context).skipOriginCheck = false;
  for (const [name, cast] of Object.entries(CAST)) {
    const email = `${name.toLowerCase()}@x.test`;
    const { cookie } = await signUp(email);
    const signedUp = (await getUserById((await userByEmail(email))!.id))!;
    const departmentKey = "departmentKey" in cast ? cast.departmentKey : undefined;
    people[name as Persona] = { ...signedUp, role: cast.role, departmentKey, cookie };
  }
});

afterAll(closeDatabase);

// ---------------------------------------------------------------------------------------------
// Every server action, signed out and in every wrong role

type ActionCase = {
  roles: Role[];
  /** Who the control run uses, to show that the very same request works for the right person. */
  by: Persona;
  call: () => Promise<unknown>;
  succeeded?: (outcome: unknown, changed: boolean) => void;
};

const ANY_ROLE: Role[] = ["citizen", "officer", "worker", "admin"];
const STAFF: Role[] = ["officer", "admin"];
const redirectedTo = (outcome: unknown) => (outcome as Error).message;

const ACTIONS: Record<string, ActionCase> = {
  createDepartmentAction: {
    roles: ["admin"],
    by: "admin",
    call: () => adminActions.createDepartmentAction({}, form({ name: "Water", key: "water", categories: ["water_leak"], slaHours: "24" })),
  },
  updateDepartmentAction: {
    roles: ["admin"],
    by: "admin",
    call: () =>
      adminActions.updateDepartmentAction(
        {},
        form({ departmentId: ids.roads, name: "Hijacked", key: "roads", categories: ["pothole"], slaHours: "8760" }),
      ),
  },
  updateUserRoleAction: {
    roles: ["admin"],
    by: "admin",
    call: () => adminActions.updateUserRoleAction({}, form({ userId: people.neighbour.id, role: "admin", departmentKey: "" })),
  },
  createAreaAction: {
    roles: ["admin"],
    by: "admin",
    call: () => adminActions.createAreaAction({}, form({ name: "South", key: "south", radiusMeters: "300", lat: "22.56", lng: "88.36" })),
  },
  updateAreaAction: {
    roles: ["admin"],
    by: "admin",
    call: () => adminActions.updateAreaAction({}, form({ areaId: ids.area, name: "Renamed", radiusMeters: "300", lat: "", lng: "" })),
  },
  deleteAreaAction: { roles: ["admin"], by: "admin", call: () => adminActions.deleteAreaAction({}, form({ areaId: ids.area })) },
  reassignAreasAction: { roles: ["admin"], by: "admin", call: () => adminActions.reassignAreasAction() },

  reportIssueAction: {
    roles: ["citizen"],
    by: "citizen",
    call: () => issueActions.reportIssueAction({}, form({ ...REPORT, media: photo() })),
    succeeded: (outcome, changed) => {
      expect(redirectedTo(outcome)).toMatch(/^REDIRECT \/issues\/[a-f0-9-]{36}$/);
      expect(changed).toBe(true);
    },
  },
  findSimilarAction: {
    roles: ["citizen"],
    by: "citizen",
    call: () => issueActions.findSimilarAction(22.57, 88.36, "pothole"),
    succeeded: (outcome) => expect((outcome as unknown[]).length).toBe(2),
  },
  supportIssueAction: {
    roles: ["citizen"],
    by: "neighbour",
    call: () => issueActions.supportIssueAction({}, form({ issueId: ids.submitted, description: "Me too", media: photo() })),
  },
  verifyIssueAction: { roles: STAFF, by: "roadsOfficer", call: () => issueActions.verifyIssueAction({}, form({ issueId: ids.submitted })) },
  rejectIssueAction: {
    roles: STAFF,
    by: "roadsOfficer",
    call: () => issueActions.rejectIssueAction({}, form({ issueId: ids.submitted, note: "Not a real problem" })),
  },
  assignIssueAction: {
    roles: STAFF,
    by: "roadsOfficer",
    call: () => issueActions.assignIssueAction({}, form({ issueId: ids.verified, workerId: people.roadsWorker2.id })),
  },
  markDuplicateAction: {
    roles: STAFF,
    by: "roadsOfficer",
    call: () => issueActions.markDuplicateAction({}, form({ issueId: ids.twin, targetIssueId: ids.submitted })),
  },
  startWorkAction: { roles: ["worker"], by: "roadsWorker", call: () => issueActions.startWorkAction({}, form({ issueId: ids.assigned })) },
  markFixedAction: {
    roles: ["worker"],
    by: "roadsWorker",
    call: () => issueActions.markFixedAction({}, form({ issueId: ids.inProgress, media: photo() })),
  },
  voteOnFixAction: {
    roles: ["citizen"],
    by: "citizen",
    call: () => issueActions.voteOnFixAction({}, form({ issueId: ids.fixed, verdict: "fixed" })),
  },
  addCommentAction: {
    roles: ANY_ROLE,
    by: "neighbour",
    call: () => issueActions.addCommentAction({}, form({ issueId: ids.submitted, body: "Hello" })),
  },

  markReadAction: {
    roles: ANY_ROLE,
    by: "citizen",
    call: () => notificationActions.markReadAction({}, form({ id: ids.notification })),
  },
  openNotificationAction: {
    roles: ANY_ROLE,
    by: "citizen",
    call: () => notificationActions.openNotificationAction({}, form({ id: ids.notification })),
    succeeded: (outcome, changed) => {
      expect(redirectedTo(outcome)).toBe(`REDIRECT /issues/${ids.submitted}`);
      expect(changed).toBe(true);
    },
  },
  markAllReadAction: { roles: ANY_ROLE, by: "citizen", call: () => notificationActions.markAllReadAction() },
};

const ONE_OF_EACH_ROLE: Persona[] = ["citizen", "roadsOfficer", "roadsWorker", "admin"];

describe("server actions", () => {
  it("are all covered here: a new action needs an entry in ACTIONS", () => {
    const files = readdirSync(path.resolve(import.meta.dirname, "../src/app/actions")).sort();
    expect(files).toEqual(["admin.ts", "issues.ts", "notifications.ts"]);
    const exported = [adminActions, issueActions, notificationActions].flatMap((module) =>
      Object.entries(module)
        .filter(([, value]) => typeof value === "function")
        .map(([name]) => name),
    );
    expect(exported.sort()).toEqual(Object.keys(ACTIONS).sort());
  });

  describe("refuse the signed out and the wrong role, changing nothing", () => {
    beforeAll(seed);

    it.each(Object.keys(ACTIONS))("%s", async (name) => {
      const { roles, call } = ACTIONS[name];
      const before = await snapshot();
      await expect(as(null, call)).rejects.toThrow("REDIRECT /login");
      // A made-up session cookie is the same as none.
      await expect(as({ cookie: "better-auth.session_token=forged.signature" }, call)).rejects.toThrow("REDIRECT /login");
      for (const persona of ONE_OF_EACH_ROLE) {
        const { role } = people[persona];
        if (roles.includes(role)) continue;
        await expect(as(persona, call), `${name} as ${role}`).rejects.toThrow(`REDIRECT /${role}`);
      }
      expect(await snapshot()).toBe(before);
    });
  });

  describe("do the same request for the right person (control)", () => {
    beforeEach(seed);

    it.each(Object.keys(ACTIONS))("%s", async (name) => {
      const { by, call, succeeded } = ACTIONS[name];
      const before = await snapshot();
      const outcome = await as(by, () => call().catch((error: unknown) => error));
      const changed = (await snapshot()) !== before;
      if (succeeded) return succeeded(outcome, changed);
      expect(outcome).toEqual({ ok: true });
      expect(changed).toBe(true);
    });
  });
});

// ---------------------------------------------------------------------------------------------
// The right role, but not the right person

describe("departments, assignments and ownership", () => {
  beforeEach(seed);

  async function refused(who: Persona, call: () => Promise<{ error?: string }>, message: string) {
    const before = await snapshot();
    expect((await as(who, call)).error).toContain(message);
    expect(await snapshot()).toBe(before);
  }

  it("stops an officer of another department from every officer action", async () => {
    const other = "another department";
    await refused("wasteOfficer", () => issueActions.verifyIssueAction({}, form({ issueId: ids.submitted })), other);
    await refused("wasteOfficer", () => issueActions.rejectIssueAction({}, form({ issueId: ids.submitted, note: "no" })), other);
    for (const worker of [people.wasteWorker, people.roadsWorker]) {
      await refused("wasteOfficer", () => issueActions.assignIssueAction({}, form({ issueId: ids.verified, workerId: worker.id })), other);
    }
    // Merging their issue, or merging one of your own into theirs.
    await refused("wasteOfficer", () => issueActions.markDuplicateAction({}, form({ issueId: ids.twin, targetIssueId: ids.submitted })), other);
    await refused("wasteOfficer", () => issueActions.markDuplicateAction({}, form({ issueId: ids.garbage, targetIssueId: ids.submitted })), other);
    await refused("roadsOfficer", () => issueActions.markDuplicateAction({}, form({ issueId: ids.submitted, targetIssueId: ids.garbage })), other);
  });

  it("stops an officer handing work to another department's worker or to a non-worker", async () => {
    const assign = (workerId: string) => () => issueActions.assignIssueAction({}, form({ issueId: ids.verified, workerId }));
    await refused("roadsOfficer", assign(people.wasteWorker.id), "another department");
    for (const who of ["citizen", "admin", "roadsOfficer"] as const) {
      await refused("roadsOfficer", assign(people[who].id), "Choose a field worker");
    }
  });

  it("stops a worker acting on a colleague's task, leaving no file behind", async () => {
    const mine = "not assigned to you";
    await refused("roadsWorker2", () => issueActions.startWorkAction({}, form({ issueId: ids.assigned })), mine);
    await refused("roadsWorker2", () => issueActions.markFixedAction({}, form({ issueId: ids.inProgress, media: photo() })), mine);
  });

  it("stops someone who was not affected from voting on a fix", async () => {
    await refused("neighbour", () => issueActions.voteOnFixAction({}, form({ issueId: ids.fixed, verdict: "fixed" })), "before the fix");
  });

  it("shows a scoped officer's queue only their department", async () => {
    const { filteredIssues, parseFilters } = await import("@/app/officer/_components/queue");
    const queue = await filteredIssues(people.wasteOfficer, parseFilters({ status: "all", department: "roads" }));
    expect(queue.map((issue) => issue.id)).toEqual([ids.garbage]);
  });

  it("applies a role change to sessions that are already open", async () => {
    await updateUserRole(people.roadsOfficer.id, "citizen");
    await expect(as("roadsOfficer", ACTIONS.verifyIssueAction.call)).rejects.toThrow("REDIRECT /citizen");
  });

  it("does not let an admin change their own role", async () => {
    await refused("admin", () => adminActions.updateUserRoleAction({}, form({ userId: people.admin.id, role: "citizen" })), "your own role");
  });

  it("ends a session on sign-out", async () => {
    const { cookie } = await signUp("leaver@x.test");
    const open = () => as({ cookie }, () => notificationActions.markAllReadAction());
    expect(await open()).toEqual({ ok: true });
    expect((await authRequest("/sign-out", {}, { cookie })).status).toBe(200);
    await expect(open()).rejects.toThrow("REDIRECT /login");
  });
});

describe("notifications belong to one person", () => {
  beforeEach(seed);

  const unread = async () => (await db.select().from(notifications).where(eq(notifications.id, ids.notification)))[0].readAt;

  it.each(["neighbour", "admin"] as const)("cannot be read, opened or marked by another %s", async (who) => {
    await as(who, () => notificationActions.markReadAction({}, form({ id: ids.notification })));
    // Opening it does not even reveal which issue it was about.
    await expect(as(who, () => notificationActions.openNotificationAction({}, form({ id: ids.notification })))).rejects.toThrow(
      /^REDIRECT \/notifications$/,
    );
    await as(who, () => notificationActions.markAllReadAction());
    expect(await unread()).toBeNull();

    const { listNotifications } = await import("@/app/notifications/data");
    expect((await listNotifications(people[who].id)).map((n) => n.message)).not.toContain("For the citizen only");
  });
});

// ---------------------------------------------------------------------------------------------
// Pages

describe("pages", () => {
  beforeAll(seed);

  const searchParams = Promise.resolve({});
  const PAGES: [string, Role[], () => Promise<{ default: (props: never) => unknown }>][] = [
    ["/admin", ["admin"], () => import("@/app/admin/page")],
    ["/admin/areas", ["admin"], () => import("@/app/admin/areas/page")],
    ["/admin/departments", ["admin"], () => import("@/app/admin/departments/page")],
    ["/admin/users", ["admin"], () => import("@/app/admin/users/page")],
    ["/admin/analytics", STAFF, () => import("@/app/admin/analytics/page")],
    ["/officer", STAFF, () => import("@/app/officer/page")],
    ["/officer/map", STAFF, () => import("@/app/officer/map/page")],
    ["/worker", ["worker"], () => import("@/app/worker/page")],
    ["/citizen", ["citizen"], () => import("@/app/citizen/page")],
    ["/citizen/map", ["citizen"], () => import("@/app/citizen/map/page")],
    ["/notifications", ANY_ROLE, () => import("@/app/notifications/page")],
  ];

  it.each(PAGES)("%s turns away the signed out and the wrong role", async (_route, roles, load) => {
    const page = (await load()).default as (props: unknown) => Promise<unknown>;
    await expect(as(null, async () => page({ searchParams }))).rejects.toThrow("REDIRECT /login");
    for (const persona of ONE_OF_EACH_ROLE) {
      const { role } = people[persona];
      if (!roles.includes(role)) await expect(as(persona, async () => page({ searchParams }))).rejects.toThrow(`REDIRECT /${role}`);
    }
  });

  it("opens the report form to visitors with nobody's data, and sends staff home", async () => {
    const { default: ReportPage } = await import("@/app/citizen/report/page");
    const formProps = async (who: Persona | null) => {
      const element = (await as(who, () => ReportPage())) as { props: { children: { props: object }[] } };
      return element.props.children[1].props;
    };
    expect(await formProps(null)).toEqual({ signedIn: false, supportedIds: [] });
    const neighbours = await formProps("neighbour");
    expect(neighbours).toEqual({ signedIn: true, supportedIds: [ids.twin] });
    for (const persona of ["roadsOfficer", "roadsWorker", "admin"] as const) {
      await expect(as(persona, () => ReportPage())).rejects.toThrow(`REDIRECT /${people[persona].role}`);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Route handlers

describe("route handlers", () => {
  beforeAll(seed);

  const forged = { cookie: "better-auth.session_token=forged.signature" };

  it("serves media to signed-in people only", async () => {
    const { GET } = await import("@/app/api/media/[id]/route");
    const id = (await db.select({ id: media.id }).from(media).limit(1))[0].id;
    const get = (who: Persona | { cookie: string } | null, mediaId: string) =>
      as(who, () => GET(new Request(`${ORIGIN}/api/media/x`), { params: Promise.resolve({ id: mediaId }) }));

    for (const mediaId of [id, "nope", "0".repeat(24)]) {
      expect((await get(null, mediaId)).status).toBe(401);
      expect((await get(forged, mediaId)).status).toBe(401);
    }
    for (const mediaId of ["nope", "../../etc/passwd", '{"$ne":null}', "a".repeat(10_000), "0".repeat(24)]) {
      expect((await get("citizen", mediaId)).status).toBe(404);
    }
    const found = await get("neighbour", id);
    expect(found.status).toBe(200);
    expect(found.headers.get("x-content-type-options")).toBe("nosniff");
    expect(found.headers.get("cache-control")).toContain("private");
  });

  it("counts only the caller's own unread notifications", async () => {
    const { GET } = await import("@/app/api/notifications/unread/route");
    for (const who of [null, forged]) expect((await as(who, () => GET())).status).toBe(401);
    for (const who of ["citizen", "neighbour"] as const) {
      const response = await as(who, () => GET());
      expect(await response.json()).toEqual({ count: await db.$count(notifications, and(eq(notifications.userId, people[who].id), isNull(notifications.readAt))) });
      expect(response.headers.get("cache-control")).toContain("no-store");
    }
  });

  it("runs the sweep only with the cron secret", async () => {
    const { GET } = await import("@/app/api/cron/sweep/route");
    const run = (authorization?: string) =>
      GET(new Request(`${ORIGIN}/api/cron/sweep`, { headers: authorization === undefined ? {} : { authorization } }));
    const secret = process.env.CRON_SECRET!;
    const before = await snapshot();

    for (const header of [undefined, "", "Bearer", "Bearer wrong", secret, `bearer ${secret}`, `Bearer ${secret}x`, `Basic ${secret}`]) {
      expect((await run(header)).status, String(header)).toBe(401);
    }
    // An admin's session is not a substitute.
    expect((await as("admin", () => run())).status).toBe(401);
    try {
      delete process.env.CRON_SECRET;
      for (const header of [undefined, "", "Bearer ", "Bearer undefined"]) expect((await run(header)).status).toBe(401);
    } finally {
      process.env.CRON_SECRET = secret;
    }
    expect(await snapshot()).toBe(before);
    expect((await run(`Bearer ${secret}`)).status).toBe(200);
  });

  it("serves the auth route through the same handler", async () => {
    const route = await import("@/app/api/auth/[...all]/route");
    const response = await route.GET(new Request(`${ORIGIN}/api/auth/get-session`));
    expect(await response.json()).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------
// Giving yourself rights through Better Auth

describe("the auth API", () => {
  const stored = async (email: string) => {
    const doc = (await userByEmail(email))!;
    return { role: doc.role, departmentKey: doc.departmentKey ?? null, emailVerified: doc.emailVerified, email: doc.email };
  };
  const plain = (email: string) => ({ role: "citizen", departmentKey: null, emailVerified: false, email });

  it("ignores or refuses a chosen role, department or verified flag at sign-up", async () => {
    await signUp("climber@x.test", { role: "admin", emailVerified: true });
    expect(await stored("climber@x.test")).toEqual(plain("climber@x.test"));

    const { response } = await signUp("climber2@x.test", { departmentKey: "roads" });
    expect(response.status).toBe(400);
    expect(await userByEmail("climber2@x.test")).toBeNull();
  });

  it("does not let anyone change those fields, or their email, afterwards", async () => {
    const { cookie } = await signUp("sneaky@x.test");
    const update = (body: unknown, route = "/update-user") => authRequest(route, body, { cookie });

    for (const body of [
      { role: "admin" },
      { role: ["admin"] },
      { departmentKey: "roads" },
      { name: "Sneaky", role: "admin" },
      { emailVerified: true },
      { email: "admin@x.test" },
    ]) {
      expect((await update(body)).status, JSON.stringify(body)).toBe(400);
    }
    // Accepted, but the extra fields must have no effect.
    await update({ name: "Sneaky", emailVerified: true, _id: people.admin.id, id: people.admin.id, $set: { role: "admin" } });
    await update({ userId: people.admin.id, role: "admin" }, "/update-session");
    await update({ newEmail: "new@x.test" }, "/change-email");
    expect(await stored("sneaky@x.test")).toEqual(plain("sneaky@x.test"));

    const session = await auth.api.getSession({ headers: new Headers({ cookie }) });
    expect(session!.user.email).toBe("sneaky@x.test");
  });

  it("needs a session to update a user and refuses other websites", async () => {
    expect((await authRequest("/update-user", { name: "x" })).status).toBe(401);
    const cross = await authRequest("/update-user", { name: "x" }, { cookie: people.admin.cookie, origin: "https://evil.example" });
    expect(cross.status).toBe(403);
    expect((await userByEmail("admin@x.test"))!.name).toBe("admin");
  });

  it("refuses operators and objects where an email or password is expected", async () => {
    for (const body of [
      { email: { $ne: null }, password: PASSWORD },
      { email: "admin@x.test", password: { $ne: null } },
      { email: ["admin@x.test"], password: PASSWORD },
      { email: "admin@x.test", password: "x".repeat(100_000) },
      { email: "admin@x.test", password: "wrong-password" },
    ]) {
      const response = await authRequest("/sign-in/email", body);
      expect(response.status, JSON.stringify(body).slice(0, 80)).toBeGreaterThanOrEqual(400);
      expect(response.status).toBeLessThan(500);
      expect(cookieOf(response)).not.toContain("session_token");
    }
    const bad = await authRequest("/sign-up/email", { email: "obj@x.test", password: PASSWORD, name: { $gt: "" } });
    expect(bad.status).toBe(400);
  });
});

// ---------------------------------------------------------------------------------------------
// Hostile input

const HOSTILE = ["", "nope", '{"$ne":null}', "$where", "0".repeat(24), "a".repeat(100_000), "[object Object]"];

describe("hostile input", () => {
  beforeAll(seed);

  async function rejected(who: Persona, call: () => Promise<{ error?: string; ok?: boolean }>) {
    const before = await snapshot();
    const logged = vi.spyOn(console, "error");
    const state = await as(who, call);
    expect(state.error, "has a message").toBeTruthy();
    expect(state.error, "is a deliberate refusal, not a crash").not.toContain("Something went wrong");
    expect(logged).not.toHaveBeenCalled();
    logged.mockRestore();
    expect(await snapshot()).toBe(before);
  }

  it("rejects bad issue and worker ids", async () => {
    for (const bad of HOSTILE) {
      const file = new File([bad], "id.txt");
      for (const issueId of [bad, file]) {
        await rejected("roadsOfficer", () => issueActions.verifyIssueAction({}, form({ issueId })));
        await rejected("roadsOfficer", () => issueActions.rejectIssueAction({}, form({ issueId, note: "x" })));
        await rejected("roadsWorker", () => issueActions.startWorkAction({}, form({ issueId })));
        await rejected("roadsWorker", () => issueActions.markFixedAction({}, form({ issueId, media: photo() })));
        await rejected("citizen", () => issueActions.voteOnFixAction({}, form({ issueId, verdict: "fixed" })));
        await rejected("citizen", () => issueActions.supportIssueAction({}, form({ issueId, media: photo() })));
        await rejected("citizen", () => issueActions.addCommentAction({}, form({ issueId, body: "hi" })));
      }
      await rejected("roadsOfficer", () => issueActions.assignIssueAction({}, form({ issueId: ids.verified, workerId: bad })));
      await rejected("roadsOfficer", () => issueActions.markDuplicateAction({}, form({ issueId: ids.twin, targetIssueId: bad })));
    }
  });

  it("rejects a bad report", async () => {
    const report = (change: Record<string, string | Blob>) => () => issueActions.reportIssueAction({}, form({ ...REPORT, ...change }));
    const changes: Record<string, string | Blob>[] = [
      { title: "x".repeat(121) },
      { title: new File(["a title"], "t.txt") },
      { description: "x".repeat(2001) },
      { address: "x".repeat(201) },
      { category: '{"$ne":null}' },
      { priority: "critical" },
      { lat: "" },
      { lat: "91" },
      { lat: "NaN" },
      { lat: "Infinity" },
      { lng: "181" },
      { lng: '{"$gt":0}' },
      { media: new File(["<script>alert(1)</script>"], "x.jpg", { type: "image/jpeg" }) },
      { media: new File([new Uint8Array(5 * 1024 * 1024)], "big.jpg", { type: "image/jpeg" }) },
    ];
    for (const change of changes) await rejected("citizen", report(change));
  });

  it("ignores fields a report may not set", async () => {
    const extra = { status: "confirmed", reporterId: people.neighbour.id, departmentKey: "waste", areaKey: "north", escalationLevel: "2" };
    const before = await db.$count(issues);
    await expect(as("citizen", () => issueActions.reportIssueAction({}, form({ ...REPORT, lat: "22.7", ...extra })))).rejects.toThrow(
      "REDIRECT /issues/",
    );
    expect(await db.$count(issues)).toBe(before + 1);
    const [issue] = await db.select().from(issues).orderBy(desc(issues.createdAt)).limit(1);
    expect([issue.status, issue.reporterId, issue.departmentKey, issue.areaKey ?? null, issue.escalationLevel]).toEqual([
      "submitted",
      people.citizen.id,
      "roads",
      null,
      0,
    ]);
  });

  it("answers junk from the similar-issue search with nothing", async () => {
    const junk: [unknown, unknown, unknown][] = [
      ["22.57", "88.36", "pothole"],
      [{ $gt: 0 }, 88.36, "pothole"],
      [NaN, 88.36, "pothole"],
      [22.57, Infinity, "pothole"],
      [22.57, 88.36, { $ne: null }],
      [22.57, 88.36, ["pothole"]],
    ];
    for (const [lat, lng, category] of junk) {
      expect(await as("citizen", () => issueActions.findSimilarAction(lat as number, lng as number, category as string))).toEqual([]);
    }
  });

  it("cuts very long free text to its limit", async () => {
    const long = "x".repeat(100_000);
    await as("citizen", () => issueActions.addCommentAction({}, form({ issueId: ids.submitted, body: long })));
    expect((await db.select().from(comments).orderBy(desc(comments.createdAt)).limit(1))[0].body).toHaveLength(1000);
    await as("neighbour", () => issueActions.supportIssueAction({}, form({ issueId: ids.submitted, description: long })));
    const [added] = await db.select().from(reports).where(and(eq(reports.reporterId, people.neighbour.id), eq(reports.issueId, ids.submitted)));
    expect(added.description).toHaveLength(2000);
    await as("roadsOfficer", () => issueActions.rejectIssueAction({}, form({ issueId: ids.submitted, note: long })));
    const [last] = await db.select().from(issueHistory).where(eq(issueHistory.issueId, ids.submitted)).orderBy(desc(issueHistory.id)).limit(1);
    expect(last.note).toHaveLength(500);
  });

  it("ignores bad notification ids", async () => {
    const before = await snapshot();
    for (const bad of HOSTILE) {
      expect(await as("citizen", () => notificationActions.markReadAction({}, form({ id: bad })))).toEqual({ ok: true });
      await expect(as("citizen", () => notificationActions.openNotificationAction({}, form({ id: bad })))).rejects.toThrow(
        /^REDIRECT \/notifications$/,
      );
    }
    expect(await snapshot()).toBe(before);
  });

  it("rejects bad admin input", async () => {
    const role = (change: Record<string, string>) => () =>
      adminActions.updateUserRoleAction({}, form({ userId: people.neighbour.id, role: "officer", departmentKey: "", ...change }));
    const department = { name: "Water", key: "water", categories: ["water_leak"], slaHours: "24" };
    const area = { name: "South", key: "south", radiusMeters: "300", lat: "22.56", lng: "88.36" };

    for (const bad of HOSTILE) {
      await rejected("admin", role({ userId: bad }));
      await rejected("admin", () => adminActions.updateDepartmentAction({}, form({ ...department, departmentId: bad })));
      await rejected("admin", () => adminActions.updateAreaAction({}, form({ ...area, areaId: bad })));
      await rejected("admin", () => adminActions.deleteAreaAction({}, form({ areaId: bad })));
      if (bad) await rejected("admin", role({ departmentKey: bad }));
    }
    await rejected("admin", role({ role: "superadmin" }));
    for (const change of [{ key: "$where" }, { name: "x".repeat(61) }, { slaHours: "1e99" }, { categories: ["$ne"] }]) {
      await rejected("admin", () => adminActions.createDepartmentAction({}, form({ ...department, ...change })));
    }
    for (const change of [{ key: '{"$ne":1}' }, { name: "x".repeat(61) }, { radiusMeters: "1e99" }, { lat: "1e99" }]) {
      await rejected("admin", () => adminActions.createAreaAction({}, form({ ...area, ...change })));
    }
  });

  it("searches users literally, not as a pattern", async () => {
    const { listUsers } = await import("@/lib/users");
    for (const search of [".*", "(a+)+$", "[", "\\", "%", "_"]) expect(await listUsers({}, { search })).toEqual([]);
  });

  // Postgres refuses this character outright, so it must be dropped before it reaches the database.
  it("copes with the NUL character in text, ids and searches", async () => {
    await service.addComment(people.neighbour, ids.submitted, "before\0after");
    expect((await db.select().from(comments).orderBy(desc(comments.createdAt)).limit(1))[0].body).toBe("beforeafter");
    expect(await as("citizen", () => notificationActions.markReadAction({}, form({ id: "x\0y" })))).toEqual({ ok: true });
    await rejected("admin", () => adminActions.deleteAreaAction({}, form({ areaId: "x\0y" })));
    const { listUsers } = await import("@/lib/users");
    expect(await listUsers({}, { search: "\0nobody" })).toEqual([]);
  });

  it("enforces the hourly limits for requests sent one at a time", async () => {
    await db.delete(comments);
    for (let i = 0; i < 20; i++) await service.addComment(people.neighbour, ids.submitted, "again");
    await expect(service.addComment(people.neighbour, ids.submitted, "again")).rejects.toThrow("Too many comments");
  });
});

// ---------------------------------------------------------------------------------------------
// Real defects found. Each states the behaviour the app should have.

describe("known defects", () => {
  beforeEach(seed);

  const usersPage = async () => {
    const { default: UsersPage } = await import("@/app/admin/users/page");
    return as("admin", async () => renderToString(await UsersPage({ searchParams: Promise.resolve({}) })));
  };

  /** A new citizen who sets their own name through update-user, then is removed again. */
  async function withName(name: unknown, check: (status: number) => Promise<void>) {
    const email = "mallory@x.test";
    const { cookie } = await signUp(email);
    try {
      await check((await authRequest("/update-user", { name }, { cookie })).status);
    } finally {
      await db.delete(user).where(eq(user.email, email));
    }
  }

  it("renders the admin Users page for ordinary names (control for the two below)", async () => {
    expect(await usersPage()).toContain("neighbour@x.test");
  });

  // update-user takes any JSON value as the name.
  it("keeps the admin Users page working whatever a citizen calls themselves", async () => {
    await withName([null, { crash: true }], async () => {
      expect(await usersPage()).toContain("admin@x.test");
    });
  });

  it("refuses a name that is not a short string", async () => {
    await withName("x".repeat(100_000), async (status) => expect(status).toBe(400));
  });

  // The limits count first and write afterwards, so requests sent together all pass the count.
  it("holds the hourly comment limit against requests sent together", async () => {
    await Promise.allSettled(Array.from({ length: 60 }, () => service.addComment(people.neighbour, ids.submitted, "flood")));
    expect(await db.$count(comments, eq(comments.authorId, people.neighbour.id))).toBeLessThanOrEqual(20);
  });

  it("holds the hourly report limit against requests sent together", async () => {
    await db.delete(issues);
    await Promise.allSettled(Array.from({ length: 30 }, () => newIssue(22.57, "pothole", "neighbour")));
    expect(await db.$count(issues, eq(issues.reporterId, people.neighbour.id))).toBeLessThanOrEqual(10);
  });

  // Finite but impossible coordinates must not reach the database search.
  it("answers out-of-range coordinates from the similar-issue search with nothing", async () => {
    await expect(as("citizen", () => issueActions.findSimilarAction(1000, 1000, "pothole"))).resolves.toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
// Found in the review before going public

describe("before going public", () => {
  beforeEach(seed);

  const issueRow = async (id: string) => (await db.select().from(issues).where(eq(issues.id, id)))[0];
  const supporterIds = async (id: string) =>
    (await db.select().from(issueSupporters).where(eq(issueSupporters.issueId, id))).map((row) => row.userId).sort();
  const succeeded = (results: PromiseSettledResult<unknown>[]) => results.filter((r) => r.status === "fulfilled").length;

  it("stops uploads before the database is full, and still takes reports without a photo", async () => {
    const { saveMedia } = await import("@/lib/media");
    await db.insert(media).values({ ownerId: people.roadsWorker.id, contentType: "video/mp4", size: MAX_STORED_MEDIA_BYTES });
    await expect(saveMedia(photo(), people.citizen.id)).rejects.toThrow("Photo storage is full");
    await expect(newIssue(22.7)).resolves.toBeTruthy();
  });

  it("never stores the profile picture text, at sign-up or later", async () => {
    const { response, cookie } = await signUp("picture@x.test", { image: "x".repeat(10_000) });
    expect(response.status).toBe(200);
    expect((await userByEmail("picture@x.test"))!.image).toBeNull();
    await authRequest("/update-user", { image: "y".repeat(10_000) }, { cookie });
    expect((await userByEmail("picture@x.test"))!.image).toBeNull();
    await db.delete(user).where(eq(user.email, "picture@x.test"));
  });

  it("refuses an endless email address", async () => {
    const email = `${"a".repeat(60)}@${"b".repeat(60)}.${"c".repeat(60)}.${"d".repeat(60)}.${"e".repeat(60)}.test`;
    const { response } = await signUp(email);
    expect(response.status).toBe(400);
    expect(await userByEmail(email)).toBeNull();
  });

  it("does not count invisible characters towards a minimum length", async () => {
    expect(service.reportSchema.safeParse({ ...REPORT, title: "\0\0\0\0\0" }).success).toBe(false);
    await expect(service.rejectIssue(people.roadsOfficer, ids.submitted, "\0\0")).rejects.toThrow("Give a reason");
    await expect(service.addComment(people.citizen, ids.submitted, "\0")).rejects.toThrow("Write a comment");
  });

  it("lets only one of two reassignments made together go through", async () => {
    await updateUserRole(people.neighbour.id, "worker", "roads");
    const results = await Promise.allSettled([
      service.assignIssue(people.roadsOfficer, ids.assigned, people.roadsWorker2.id),
      service.assignIssue(people.admin, ids.assigned, people.neighbour.id),
    ]);
    expect(succeeded(results)).toBe(1);
  });

  it("cannot close both issues by merging them into each other at once", async () => {
    const results = await Promise.allSettled([
      service.markDuplicate(people.roadsOfficer, ids.submitted, ids.twin),
      service.markDuplicate(people.admin, ids.twin, ids.submitted),
    ]);
    expect(succeeded(results)).toBe(1);
    const states = [(await issueRow(ids.submitted)).status, (await issueRow(ids.twin)).status].sort();
    expect(states).toEqual(["duplicate", "submitted"]);
  });

  it("gives a vote to everyone who joined while the fix was being sent", async () => {
    const [after] = await db
      .insert(media)
      .values({ ownerId: people.roadsWorker.id, contentType: "image/jpeg", size: JPEG.length, data: Buffer.from(JPEG) })
      .returning();
    await Promise.allSettled([
      service.markFixed(people.roadsWorker, ids.inProgress, { mediaId: after.id }),
      service.supportIssue(people.neighbour, ids.inProgress),
    ]);
    expect([...(await issueRow(ids.inProgress)).voterIds].sort()).toEqual(await supporterIds(ids.inProgress));
  });

  it("never lets the scheduled close override an answer that was accepted", async () => {
    const [answer] = await Promise.allSettled([
      service.voteOnFix(people.citizen, ids.fixed, "not_fixed"),
      service.settleExpiredFix(ids.fixed),
    ]);
    const { status } = await issueRow(ids.fixed);
    expect(status).toBe(answer.status === "fulfilled" ? "reopened" : "closed_unconfirmed");
  });
});
