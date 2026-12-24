"use server";

import { and, arrayOverlaps, eq, inArray, ne } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionState } from "@/app/actions/issues";
import { CATEGORIES, CATEGORY_LABELS, ROLES } from "@/lib/constants";
import { db } from "@/lib/db";
import { ServiceError } from "@/lib/errors";
import { areas, departments, issues } from "@/lib/schema";
import { coordinate, reassignAreas } from "@/lib/service";
import { requireUser } from "@/lib/session";
import { getUserById, listUsers, updateUserRole } from "@/lib/users";

const departmentSchema = z.object({
  name: z.string().trim().min(2, "Name needs at least 2 characters.").max(60, "Name is too long."),
  key: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z][a-z0-9_-]{1,31}$/, "Key: 2 to 32 characters, starting with a letter. Use letters, numbers, - or _."),
  categories: z.array(z.enum(CATEGORIES, "Unknown category.")),
  slaHours: z.coerce
    .number<string>("Enter the hours allowed.")
    .int("Hours must be a whole number.")
    .min(1, "Allow at least 1 hour.")
    .max(8760, "Allow at most 8760 hours (one year)."),
});

const userSchema = z.object({
  userId: z.string().min(1, "User not found.").max(100, "User not found."),
  role: z.enum(ROLES, "Choose a role."),
  departmentKey: z.string().trim().max(32),
});

async function run(work: () => Promise<void>): Promise<ActionState> {
  try {
    await work();
  } catch (error) {
    if (error instanceof ServiceError) return { error: error.message };
    console.error(error);
    return { error: "Something went wrong. Please try again." };
  }
  revalidatePath("/", "layout");
  return { ok: true };
}

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new ServiceError(parsed.error.issues[0].message);
  return parsed.data;
}

const readDepartment = (form: FormData) =>
  parse(departmentSchema, {
    name: form.get("name") ?? "",
    key: form.get("key") ?? "",
    categories: form.getAll("categories"),
    slaHours: form.get("slaHours") ?? "",
  });

/** A key must be unique, and a category may be routed to one department only. */
async function assertNoClash(input: z.infer<typeof departmentSchema>, ownId?: string) {
  const others = ownId ? ne(departments.id, ownId) : undefined;
  if (await db.$count(departments, and(others, eq(departments.key, input.key)))) {
    throw new ServiceError("Another department already uses this key.");
  }
  if (!input.categories.length) return;
  const [clash] = await db
    .select()
    .from(departments)
    .where(and(others, arrayOverlaps(departments.categories, input.categories)))
    .limit(1);
  if (clash) {
    const taken = input.categories.filter((c) => clash.categories.includes(c)).map((c) => CATEGORY_LABELS[c]);
    throw new ServiceError(`${taken.join(", ")} already belongs to ${clash.name}. Remove it there first.`);
  }
}

export async function createDepartmentAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  await requireUser(["admin"]);
  return run(async () => {
    const input = readDepartment(form);
    await assertNoClash(input);
    await db.insert(departments).values(input);
  });
}

export async function updateDepartmentAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  await requireUser(["admin"]);
  return run(async () => {
    const id = String(form.get("departmentId") ?? "");
    const input = readDepartment(form);
    const [current] = await db.select().from(departments).where(eq(departments.id, id));
    if (!current) throw new ServiceError("Department not found.");
    await assertNoClash(input, id);
    // Issues and staff point at the key, so renaming a used key would strand them.
    if (input.key !== current.key) {
      const used =
        (await db.$count(issues, eq(issues.departmentKey, current.key))) > 0 ||
        (await listUsers({ departmentKey: current.key })).length > 0;
      if (used) throw new ServiceError("The key cannot change because issues or staff already use it.");
    }
    await db.update(departments).set(input).where(eq(departments.id, id));
  });
}

export async function updateUserRoleAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const admin = await requireUser(["admin"]);
  return run(async () => {
    const input = parse(userSchema, {
      userId: form.get("userId") ?? "",
      role: form.get("role") ?? "",
      departmentKey: form.get("departmentKey") ?? "",
    });
    if (input.userId === admin.id) throw new ServiceError("You cannot change your own role.");
    const target = await getUserById(input.userId);
    if (!target) throw new ServiceError("User not found.");

    // Only officers and field workers belong to a department.
    const departmentKey =
      input.role === "officer" || input.role === "worker" ? input.departmentKey || undefined : undefined;
    if (departmentKey && !(await db.$count(departments, eq(departments.key, departmentKey)))) {
      throw new ServiceError("Department not found.");
    }
    if (target.role === "worker" && input.role !== "worker") {
      const tasks = await db.$count(issues, and(eq(issues.assigneeId, target.id), inArray(issues.status, ["assigned", "in_progress"])));
      if (tasks) {
        throw new ServiceError(`${target.name} still has ${tasks} unfinished task(s). Reassign or finish them first.`);
      }
    }
    await updateUserRole(target.id, input.role, departmentKey);
  });
}

const areaSchema = z.object({
  name: z.string().trim().min(2, "Name needs at least 2 characters.").max(60, "Name is too long."),
  radiusMeters: z.coerce
    .number<string>("Enter the radius.")
    .int("Radius must be a whole number of metres.")
    .min(20, "Radius must be at least 20 m.")
    .max(50000, "Radius must be at most 50000 m."),
});

const areaKeySchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z][a-z0-9_-]{1,31}$/, "Key: 2 to 32 characters, starting with a letter. Use letters, numbers, - or _.");

const centerSchema = z.object({ lat: coordinate(-90, 90), lng: coordinate(-180, 180) });

const readArea = (form: FormData) =>
  parse(areaSchema, { name: form.get("name") ?? "", radiusMeters: form.get("radiusMeters") ?? "" });

function readCenter(form: FormData) {
  return parse(centerSchema, { lat: form.get("lat") ?? "", lng: form.get("lng") ?? "" });
}

async function findArea(form: FormData) {
  const id = String(form.get("areaId") ?? "");
  const [area] = await db.select().from(areas).where(eq(areas.id, id));
  if (!area) throw new ServiceError("Area not found.");
  return area;
}

export async function createAreaAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  await requireUser(["admin"]);
  return run(async () => {
    const key = parse(areaKeySchema, form.get("key") ?? "");
    const input = { ...readArea(form), key, ...readCenter(form) };
    if (await db.$count(areas, eq(areas.key, key))) throw new ServiceError("Another area already uses this key.");
    await db.insert(areas).values(input);
  });
}

/** The key never changes, because issues point at it. */
export async function updateAreaAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  await requireUser(["admin"]);
  return run(async () => {
    const input = readArea(form);
    // An untouched map sends neither value, which keeps the current centre.
    const center = form.get("lat") || form.get("lng") ? readCenter(form) : undefined;
    const area = await findArea(form);
    await db.update(areas).set({ ...input, ...center }).where(eq(areas.id, area.id));
  });
}

export async function deleteAreaAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  await requireUser(["admin"]);
  return run(async () => {
    const area = await findArea(form);
    await db.delete(areas).where(eq(areas.id, area.id));
    // Only this area's issues: they move to an overlapping area, or to none.
    await reassignAreas({ areaKey: area.key });
  });
}

export async function reassignAreasAction(): Promise<ActionState> {
  await requireUser(["admin"]);
  return run(async () => {
    await reassignAreas();
  });
}
