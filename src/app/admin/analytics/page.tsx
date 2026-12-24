import { asc } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { formatDuration, formatRate, getAnalytics, type Metrics } from "@/lib/analytics";
import { CATEGORY_LABELS, STATUS_LABELS } from "@/lib/constants";
import { db } from "@/lib/db";
import { departments as departmentTable } from "@/lib/schema";
import { requireUser } from "@/lib/session";
import { BarChart, Stat } from "./charts";

export const metadata: Metadata = { title: "Analytics · CivicPulse" };

function PerformanceTable({
  title,
  column,
  rows,
  empty,
}: {
  title: string;
  column: string;
  rows: (Metrics & { name: string; key?: string })[];
  empty: string;
}) {
  return (
    <section className="card overflow-x-auto">
      <h2 className="section-title mb-2">{title}</h2>
      {rows.length === 0 ? (
        <p className="muted">{empty}</p>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th scope="col">{column}</th>
              <th scope="col">Open</th>
              <th scope="col">Overdue</th>
              <th scope="col">Confirmed</th>
              <th scope="col">Unconfirmed</th>
              <th scope="col">Reopen rate</th>
              <th scope="col">Median time</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key ?? ""}>
                <th scope="row">{row.name}</th>
                <td>{row.open}</td>
                <td>{row.overdue}</td>
                <td>{row.confirmed}</td>
                <td>{row.unconfirmed}</td>
                <td>{formatRate(row.reopenRate)}</td>
                <td>{formatDuration(row.medianHours)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

export default async function AnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<{ department?: string | string[] }>;
}) {
  const user = await requireUser(["admin", "officer"]);
  // An officer tied to a department is locked to it, whatever the address bar says.
  const locked = user.role === "officer" ? user.departmentKey : undefined;
  const departments = await db.select().from(departmentTable).orderBy(asc(departmentTable.name));
  const requested = (await searchParams).department;
  const departmentKey = locked ?? departments.find((d) => d.key === requested)?.key;
  const data = await getAnalytics({ departmentKey });
  const { totals } = data;
  const scopeName = departmentKey
    ? (departments.find((d) => d.key === departmentKey)?.name ?? departmentKey)
    : "All departments";

  return (
    <>
      <div>
        <h1 className="page-title">Analytics</h1>
        <p className="muted">{scopeName}. Rejected and merged reports are not counted.</p>
      </div>

      {!locked && departments.length > 0 && (
        <nav aria-label="Filter by department" className="flex flex-wrap gap-2">
          {[{ key: "", name: "All departments" }, ...departments].map((d) => {
            const active = d.key === (departmentKey ?? "");
            return (
              <Link
                key={d.key}
                href={d.key ? `/admin/analytics?department=${d.key}` : "/admin/analytics"}
                aria-current={active ? "page" : undefined}
                className={active ? "btn" : "btn-secondary"}
              >
                {d.name}
              </Link>
            );
          })}
        </nav>
      )}

      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Pending" value={totals.pending} hint={`${totals.overdue} overdue`} />
        <Stat label="Confirmed fixed" value={totals.confirmed} hint={`${formatRate(totals.confirmedRate)} of closed`} />
        <Stat label="Closed, unconfirmed" value={totals.unconfirmed} hint="Not counted as fixed" />
        <Stat label="Reopen rate" value={formatRate(totals.reopenRate)} hint="Of claimed fixes" />
        <Stat label="Median time to confirmed fix" value={formatDuration(totals.medianHours)} />
        <Stat label="Average time to confirmed fix" value={formatDuration(totals.averageHours)} />
        <Stat label="Awaiting confirmation" value={totals.awaitingConfirmation} />
        <Stat label="Repeat problems" value={data.repeatCount} hint="Came back after a fix" />
      </dl>

      <BarChart
        title="Pending vs resolved"
        rows={[
          { label: "Open", value: totals.open },
          { label: "Awaiting confirmation", value: totals.awaitingConfirmation },
          { label: "Confirmed fixed", value: totals.confirmed },
          { label: "Closed, unconfirmed", value: totals.unconfirmed },
        ]}
      />

      <PerformanceTable title="Department performance" column="Department" rows={data.departments} empty="No departments yet." />
      <PerformanceTable title="Area performance" column="Area" rows={data.areas} empty="No areas yet." />

      <BarChart
        title="Issues by category"
        rows={data.categories.map((c) => ({ label: CATEGORY_LABELS[c.category], value: c.total }))}
      />

      <section className="card overflow-x-auto">
        <h2 className="section-title">Most problematic locations</h2>
        <p className="muted mb-2">Places about 100 m across with more than one issue.</p>
        {data.hotspots.length === 0 ? (
          <p className="muted">No place has more than one issue yet.</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Location</th>
                <th scope="col">Problems</th>
                <th scope="col">Issues</th>
                <th scope="col">Still open</th>
              </tr>
            </thead>
            <tbody>
              {data.hotspots.map((spot) => (
                <tr key={`${spot.lat},${spot.lng}`}>
                  <th scope="row">
                    {spot.address ?? "No address"}
                    <span className="muted block">
                      {spot.lat.toFixed(3)}, {spot.lng.toFixed(3)}
                    </span>
                  </th>
                  <td>{spot.categories.map((c) => CATEGORY_LABELS[c]).join(", ")}</td>
                  <td>{spot.total}</td>
                  <td>{spot.open}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="card">
        <h2 className="section-title">Repeat problems</h2>
        <p className="muted mb-2">Reported again at the same spot soon after a fix, which points to a failed repair.</p>
        {data.repeats.length === 0 ? (
          <p className="muted">None found.</p>
        ) : (
          <ul className="divide-y divide-slate-100 text-sm">
            {data.repeats.map((r) => (
              <li key={r.id} className="py-2">
                <Link href={`/issues/${r.id}`} className="font-medium text-indigo-700 hover:underline">
                  {r.title}
                </Link>
                <span className="muted block">
                  {CATEGORY_LABELS[r.category]} · {STATUS_LABELS[r.status]} · {r.address ?? "No address"} ·{" "}
                  {new Date(r.createdAt).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" })} ·{" "}
                  <Link href={`/issues/${r.previousIssueId}`} className="underline">earlier issue</Link>
                </span>
              </li>
            ))}
          </ul>
        )}
        {data.repeatCount > data.repeats.length && (
          <p className="muted mt-2">Showing the newest {data.repeats.length} of {data.repeatCount}.</p>
        )}
      </section>
    </>
  );
}
