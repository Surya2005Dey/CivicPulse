"use server";

import mongoose from "mongoose";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionState } from "@/app/actions/issues";
import { CATEGORIES, CATEGORY_LABELS, ROLES } from "@/lib/constants";
import { connectDb } from "@/lib/db";
import { ServiceError } from "@/lib/errors";
import { Department, Issue } from "@/lib/models";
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
  userId: z.string().refine((id) => mongoose.isValidObjectId(id), "User not found."),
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
  const others = ownId ? { _id: { $ne: ownId } } : {};
  if (await Department.exists({ ...others, key: input.key })) {
    throw new ServiceError("Another department already uses this key.");
  }
  const clash = await Department.findOne({ ...others, categories: { $in: input.categories } }).lean();
  if (clash) {
    const taken = input.categories.filter((c) => clash.categories.includes(c)).map((c) => CATEGORY_LABELS[c]);
    throw new ServiceError(`${taken.join(", ")} already belongs to ${clash.name}. Remove it there first.`);
  }
}

export async function createDepartmentAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  await requireUser(["admin"]);
  return run(async () => {
    const input = readDepartment(form);
    await connectDb();
    await assertNoClash(input);
    await Department.create(input);
  });
}

export async function updateDepartmentAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  await requireUser(["admin"]);
  return run(async () => {
    const id = String(form.get("departmentId") ?? "");
    const input = readDepartment(form);
    await connectDb();
    const current = mongoose.isValidObjectId(id) ? await Department.findById(id).lean() : null;
    if (!current) throw new ServiceError("Department not found.");
    await assertNoClash(input, id);
    // Issues and staff point at the key, so renaming a used key would strand them.
    if (input.key !== current.key) {
      const used =
        (await Issue.exists({ departmentKey: current.key })) ||
        (await listUsers({ departmentKey: current.key })).length > 0;
      if (used) throw new ServiceError("The key cannot change because issues or staff already use it.");
    }
    await Department.updateOne({ _id: id }, { $set: input });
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
    if (departmentKey && !(await Department.exists({ key: departmentKey }))) {
      throw new ServiceError("Department not found.");
    }
    if (target.role === "worker" && input.role !== "worker") {
      const tasks = await Issue.countDocuments({ assigneeId: target.id, status: { $in: ["assigned", "in_progress"] } });
      if (tasks) {
        throw new ServiceError(`${target.name} still has ${tasks} unfinished task(s). Reassign or finish them first.`);
      }
    }
    await updateUserRole(target.id, input.role, departmentKey);
  });
}
