import mongoose from "mongoose";
import type { Role } from "./constants";
import { connectDb } from "./db";

export type AppUser = {
  id: string;
  name: string;
  email: string;
  role: Role;
  departmentKey?: string;
  emailVerified?: boolean;
};

// Better Auth owns the "user" collection. We only read it here.
async function userCollection() {
  await connectDb();
  return mongoose.connection.db!.collection("user");
}

function toUser(doc: mongoose.mongo.Document): AppUser {
  return {
    id: String(doc._id),
    // Never trust the stored shape: a non-text name would break any page that prints it.
    name: typeof doc.name === "string" ? doc.name : "Unknown",
    email: doc.email,
    role: doc.role ?? "citizen",
    departmentKey: doc.departmentKey || undefined,
    emailVerified: Boolean(doc.emailVerified),
  };
}

export async function getUserById(id: string): Promise<AppUser | null> {
  if (!mongoose.isValidObjectId(id)) return null;
  const doc = await (await userCollection()).findOne({ _id: new mongoose.Types.ObjectId(id) });
  return doc ? toUser(doc) : null;
}

export async function listUsers(
  filter: { role?: Role; departmentKey?: string } = {},
  options: { search?: string; limit?: number } = {},
): Promise<AppUser[]> {
  const query: Record<string, unknown> = { ...filter };
  if (options.search) {
    const pattern = new RegExp(options.search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    query.$or = [{ name: pattern }, { email: pattern }];
  }
  const docs = await (await userCollection()).find(query).sort({ name: 1 }).limit(options.limit ?? 500).toArray();
  return docs.map(toUser);
}

/** Officers who should hear about an issue: those of its department, and those not tied to one. */
export async function officersFor(departmentKey?: string): Promise<AppUser[]> {
  const officers = await listUsers({ role: "officer" });
  return officers.filter((o) => !o.departmentKey || o.departmentKey === departmentKey);
}

export async function updateUserRole(id: string, role: Role, departmentKey?: string) {
  if (!mongoose.isValidObjectId(id)) return;
  await (await userCollection()).updateOne(
    { _id: new mongoose.Types.ObjectId(id) },
    { $set: { role, departmentKey: departmentKey ?? null } },
  );
}
