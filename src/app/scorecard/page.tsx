import type { Metadata } from "next";
import { connection } from "next/server";
import { formatDuration, formatRate, getScorecard, type Metrics } from "@/lib/analytics";

export const metadata: Metadata = {
  title: "Public scorecard · CivicPulse",
  description: "How often fixes are confirmed by citizens, by department and by area.",
};

function FiguresTable({
  title,
  column,
  rows,
  empty,
}: {
  title: string;
  column: string;
  rows: (Metrics & { name: string })[];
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
              <th scope="col">Confirmed-fix rate</th>
              <th scope="col">Closed, unconfirmed</th>
              <th scope="col">Reopen rate</th>
              <th scope="col">Median time to fix</th>
              <th scope="col">Open</th>
              <th scope="col">Overdue</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={index}>
                <th scope="row">{row.name}</th>
                <td>
                  {formatRate(row.confirmedRate)}
                  {row.confirmedRate !== null && (
                    <span className="muted block">{row.confirmed} of {row.confirmed + row.unconfirmed} closed</span>
                  )}
                </td>
                <td>{row.unconfirmed}</td>
                <td>{formatRate(row.reopenRate)}</td>
                <td>{formatDuration(row.medianHours)}</td>
                <td>{row.open}</td>
                <td>{row.overdue}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

export default async function ScorecardPage() {
  await connection(); // render for every request, never at build time
  const { totals, departments, areas } = await getScorecard();

  return (
    <>
      <div>
        <h1 className="page-title">Public scorecard</h1>
        <p className="muted">A fix only counts once citizens confirm it.</p>
      </div>

      <p className="card text-sm">
        Across all departments, citizens have confirmed <strong>{totals.confirmed}</strong> fixes.{" "}
        <strong>{totals.unconfirmed}</strong> issues were closed without confirmation,{" "}
        <strong>{totals.open}</strong> are still open and <strong>{totals.overdue}</strong> of those are overdue.
      </p>

      <FiguresTable title="By department" column="Department" rows={departments} empty="No departments yet." />
      <FiguresTable title="By area" column="Area" rows={areas} empty="No areas yet." />

      <section className="card text-sm">
        <h2 className="section-title mb-2">What the numbers mean</h2>
        <dl className="space-y-2">
          <div>
            <dt className="font-medium">Confirmed-fix rate</dt>
            <dd className="muted">Of closed issues, the share that citizens confirmed as really fixed.</dd>
          </div>
          <div>
            <dt className="font-medium">Closed, unconfirmed</dt>
            <dd className="muted">Marked fixed, but nobody answered in time. These are not counted as fixes.</dd>
          </div>
          <div>
            <dt className="font-medium">Reopen rate</dt>
            <dd className="muted">Of issues marked fixed, the share that citizens sent back at least once.</dd>
          </div>
          <div>
            <dt className="font-medium">Median time to fix</dt>
            <dd className="muted">Middle time from report to confirmed fix.</dd>
          </div>
        </dl>
        <p className="muted mt-3">Rejected reports and merged duplicates are not counted.</p>
      </section>
    </>
  );
}
