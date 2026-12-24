"use server";

import { and, eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionState } from "@/app/actions/issues";
import { db } from "@/lib/db";
import { notifications } from "@/lib/schema";
import { requireUser } from "@/lib/session";

// Not exported: an exported function here would be callable from the browser with any userId.
async function markRead(userId: string, form: FormData): Promise<string | undefined> {
  const id = String(form.get("id") ?? "");
  // Filtering by userId as well as id stops anyone touching another person's notification.
  const mine = and(eq(notifications.id, id), eq(notifications.userId, userId));
  await db.update(notifications).set({ readAt: new Date() }).where(and(mine, isNull(notifications.readAt)));
  const [row] = await db.select({ issueId: notifications.issueId }).from(notifications).where(mine);
  return row?.issueId ?? undefined;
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
  await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(and(eq(notifications.userId, user.id), isNull(notifications.readAt)));
  revalidatePath("/", "layout");
  return { ok: true };
}
