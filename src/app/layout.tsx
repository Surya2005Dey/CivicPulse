import type { Metadata } from "next";
import Link from "next/link";
import { NotificationBell } from "@/components/NotificationBell";
import { SignOutButton } from "@/components/SignOutButton";
import type { Role } from "@/lib/constants";
import { getSessionUser } from "@/lib/session";
import "./globals.css";

export const metadata: Metadata = {
  title: "CivicPulse",
  description: "Report civic problems and verify that they are really fixed.",
};

const NAV: Record<Role, [string, string][]> = {
  citizen: [["/citizen", "My issues"], ["/citizen/report", "Report"], ["/citizen/map", "Map"]],
  officer: [["/officer", "Queue"], ["/officer/map", "Map"], ["/admin/analytics", "Analytics"]],
  worker: [["/worker", "My tasks"]],
  admin: [["/admin", "Overview"], ["/officer", "Queue"], ["/officer/map", "Map"], ["/admin/analytics", "Analytics"], ["/admin/departments", "Departments"], ["/admin/areas", "Areas"], ["/admin/users", "Users"]],
};

const VISITOR_NAV: [string, string][] = [["/citizen/report", "Report a problem"]];

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const user = await getSessionUser();
  return (
    <html lang="en">
      <body>
        <header className="border-b border-slate-200 bg-white">
          <nav className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-sm">
            <Link href="/" className="text-base font-semibold text-indigo-700">CivicPulse</Link>
            {(user ? NAV[user.role] : VISITOR_NAV).map(([href, label]) => (
              <Link key={href} href={href} className="text-slate-600 hover:text-slate-900">{label}</Link>
            ))}
            <Link href="/scorecard" className="text-slate-600 hover:text-slate-900">Scorecard</Link>
            <span className="ml-auto flex items-center gap-3">
              {user ? (
                <>
                  <NotificationBell userId={user.id} />
                  <span className="muted">{user.name} · {user.role}</span>
                  <SignOutButton />
                </>
              ) : (
                <Link href="/login" className="btn">Sign in</Link>
              )}
            </span>
          </nav>
        </header>
        <main className="mx-auto max-w-5xl space-y-6 px-4 py-6">{children}</main>
      </body>
    </html>
  );
}
