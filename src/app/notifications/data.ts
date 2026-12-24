// Read side for notifications. Only call with the id of the signed-in user.
import { connectDb } from "@/lib/db";
import { Notification } from "@/lib/models";

export type NotificationItem = {
  id: string;
  message: string;
  issueId?: string;
  read: boolean;
  createdAt: string;
};

export async function unreadCount(userId: string): Promise<number> {
  await connectDb();
  return Notification.countDocuments({ userId, readAt: null });
}

export async function listNotifications(userId: string, limit = 100): Promise<NotificationItem[]> {
  await connectDb();
  const docs = await Notification.find({ userId }).sort({ createdAt: -1 }).limit(limit).lean();
  return docs.map((doc) => ({
    id: String(doc._id),
    message: doc.message,
    issueId: doc.issueId || undefined,
    read: Boolean(doc.readAt),
    createdAt: new Date((doc as unknown as { createdAt: Date }).createdAt).toISOString(),
  }));
}
