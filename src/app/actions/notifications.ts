"use server";

import mongoose from "mongoose";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionState } from "@/app/actions/issues";
import { connectDb } from "@/lib/db";
import { Notification } from "@/lib/models";
import { requireUser } from "@/lib/session";

// Not exported: an exported function here would be callable from the browser with any userId.
async function markRead(userId: string, form: FormData): Promise<string | undefined> {
  const id = String(form.get("id") ?? "");
  if (!mongoose.isValidObjectId(id)) return;
  await connectDb();
  // Filtering by userId as well as id stops anyone touching another person's notification.
  await Notification.updateOne({ _id: id, userId, readAt: null }, { $set: { readAt: new Date() } });
  const doc = await Notification.findOne({ _id: id, userId }).select("issueId").lean();
  return doc?.issueId || undefined;
}

export async function markReadAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireUser();
  await markRead(user.id, form);
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Marks the notification read, then goes to its issue. */
export async function openNotificationAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireUser();
  const issueId = await markRead(user.id, form);
  revalidatePath("/", "layout");
  redirect(issueId ? `/issues/${issueId}` : "/notifications");
}

export async function markAllReadAction(): Promise<ActionState> {
  const user = await requireUser();
  await connectDb();
  await Notification.updateMany({ userId: user.id, readAt: null }, { $set: { readAt: new Date() } });
  revalidatePath("/", "layout");
  return { ok: true };
}
