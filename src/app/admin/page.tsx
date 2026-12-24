import type { Metadata } from "next";
import Link from "next/link";
import { formatDuration, formatRate, getAnalytics } from "@/lib/analytics";
import { CATEGORIES, CATEGORY_LABELS } from "@/lib/constants";
import { db } from "@/lib/db";
import { departments as departmentTable } from "@/lib/schema";
import { requireUser } from "@/lib/session";
import { listUsers } from "@/lib/users";
import { Stat } from "./analytics/charts";

export const metadata: Metadata = { title: "Overview · CivicPulse" };

export default async function AdminPage() {
  await requireUser(["admin"]);
  const [data, departments, officers, workers] = await Promise.all([
    getAnalytics(),
    db.select().from(departmentTable),
    listUsers({ role: "officer" }),
    listUsers({ role: "worker" }),
  ]);
  const { totals } = data;
  const routed = new Set(departments.flatMap((d) => d.categories));
  const unrouted = CATEGORIES.filter((c) => c !== "other" && !routed.has(c));

  return (
    <>
      <h1 className="page-title">Overview</h1>

      {unrouted.length > 0 && (
        <p role="status" className="card border-amber-300 bg-amber-50 text-sm">
          No department handles: {unrouted.map((c) => CATEGORY_LABELS[c]).join(", ")}.{" "}
          <Link href="/admin/departments" className="font-medium underline">Fix routing</Link>
        </p>
      )}

      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Pending" value={totals.pending} hint={`${totals.awaitingConfirmation} awaiting confirmation`} />
        <Stat label="Overdue" value={totals.overdue} />
        <Stat label="Confirmed fixed" value={totals.confirmed} hint={`${formatRate(totals.confirmedRate)} of closed`} />
        <Stat label="Closed, unconfirmed" value={totals.unconfirmed} />
        <Stat label="Median time to confirmed fix" value={formatDuration(totals.medianHours)} />
        <Stat label="Departments" value={departments.length} />
        <Stat label="Officers" value={officers.length} />
        <Stat label="Field workers" value={workers.length} />
      </dl>

      <div className="flex flex-wrap gap-2">
        <Link href="/admin/analytics" className="btn">View analytics</Link>
        <Link href="/admin/departments" className="btn-secondary">Manage departments</Link>
        <Link href="/admin/areas" className="btn-secondary">Manage areas</Link>
        <Link href="/admin/users" className="btn-secondary">Manage users</Link>
        <Link href="/scorecard" className="btn-secondary">Public scorecard</Link>
      </div>
    </>
  );
}
