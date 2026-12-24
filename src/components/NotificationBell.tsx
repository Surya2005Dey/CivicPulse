import { BellLink } from "@/app/notifications/BellLink";
import { unreadCount } from "@/app/notifications/data";

export async function NotificationBell({ userId }: { userId: string }) {
  return <BellLink data={{ count: await unreadCount(userId) }} />;
}
