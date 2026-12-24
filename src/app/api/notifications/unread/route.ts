import { unreadCount } from "@/app/notifications/data";
import { getSessionUser } from "@/lib/session";

export async function GET() {
  const user = await getSessionUser();
  if (!user) return new Response("Sign in first", { status: 401 });
  return Response.json({ count: await unreadCount(user.id) }, { headers: { "Cache-Control": "private, no-store" } });
}
