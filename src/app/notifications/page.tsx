import type { Metadata } from "next";
import { markAllReadAction, markReadAction, openNotificationAction } from "@/app/actions/notifications";
import { ActionForm, SubmitButton } from "@/components/ActionForm";
import { AutoRefresh } from "@/components/AutoRefresh";
import { requireUser } from "@/lib/session";
import { listNotifications, unreadCount } from "./data";

export const metadata: Metadata = { title: "Notifications · CivicPulse" };

const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });

export default async function NotificationsPage() {
  const user = await requireUser();
  const [items, unread] = await Promise.all([listNotifications(user.id), unreadCount(user.id)]);

  return (
    <section className="space-y-4">
      <AutoRefresh />
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="page-title">Notifications</h1>
          <p className="muted">{unread === 0 ? "You are up to date." : `${unread} unread`}</p>
        </div>
        {unread > 0 && (
          <ActionForm action={markAllReadAction}>
            <SubmitButton className="btn-secondary">Mark all as read</SubmitButton>
          </ActionForm>
        )}
      </header>

      {items.length === 0 ? (
        <p className="card muted">Nothing yet. You will be told here when an issue you follow changes.</p>
      ) : (
        <ul className="space-y-2">
          {items.map((item) => (
            <li key={item.id} className={`card flex flex-wrap items-center gap-3 ${item.read ? "" : "border-indigo-300 bg-indigo-50"}`}>
              <div className="min-w-0 flex-1">
                <p className={`text-sm break-words ${item.read ? "" : "font-medium"}`}>{item.message}</p>
                <p className="muted">
                  {!item.read && <span className="badge mr-2 bg-indigo-600 text-white">New</span>}
                  {when(item.createdAt)}
                </p>
              </div>
              {item.issueId && (
                <ActionForm action={openNotificationAction}>
                  <input type="hidden" name="id" value={item.id} />
                  <SubmitButton className="btn-secondary">View issue</SubmitButton>
                </ActionForm>
              )}
              {!item.read && (
                <ActionForm action={markReadAction}>
                  <input type="hidden" name="id" value={item.id} />
                  <SubmitButton className="btn-secondary">Mark read</SubmitButton>
                </ActionForm>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
