// Read side for notifications. Only call with the id of the signed-in user.
import { and, desc, eq, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { notifications } from "@/lib/schema";

export type NotificationItem = {
  id: string;
  message: string;
  issueId?: string;
  read: boolean;
  createdAt: string;
};

export async function unreadCount(userId: string): Promise<number> {
  return db.$count(notifications, and(eq(notifications.userId, userId), isNull(notifications.readAt)));
}

export async function listNotifications(userId: string, limit = 100): Promise<NotificationItem[]> {
  const rows = await db
    .select()
    .from(notifications)
    .where(eq(notifications.userId, userId))
    .orderBy(desc(notifications.createdAt))
    .limit(limit);
  return rows.map((row) => ({
    id: row.id,
    message: row.message,
    issueId: row.issueId ?? undefined,
    read: Boolean(row.readAt),
    createdAt: row.createdAt.toISOString(),
  }));
}
