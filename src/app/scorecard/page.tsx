import type { Metadata } from "next";
import { connection } from "next/server";
import { formatDuration, formatRate, getScorecard } from "@/lib/analytics";

export const metadata: Metadata = {
  title: "Public scorecard · CivicPulse",
  description: "How often each department's fixes are confirmed by citizens.",
};

export default async function ScorecardPage() {
  await connection(); // render for every request, never at build time
  const { totals, departments } = await getScorecard();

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

      <section className="card overflow-x-auto">
        <h2 className="section-title mb-2">By department</h2>
        {departments.length === 0 ? (
          <p className="muted">No departments yet.</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Department</th>
                <th scope="col">Confirmed-fix rate</th>
                <th scope="col">Closed, unconfirmed</th>
                <th scope="col">Reopen rate</th>
                <th scope="col">Median time to fix</th>
                <th scope="col">Open</th>
                <th scope="col">Overdue</th>
              </tr>
            </thead>
            <tbody>
              {departments.map((d, index) => (
                <tr key={index}>
                  <th scope="row">{d.name}</th>
                  <td>
                    {formatRate(d.confirmedRate)}
                    {d.confirmedRate !== null && (
                      <span className="muted block">{d.confirmed} of {d.confirmed + d.unconfirmed} closed</span>
                    )}
                  </td>
                  <td>{d.unconfirmed}</td>
                  <td>{formatRate(d.reopenRate)}</td>
                  <td>{formatDuration(d.medianHours)}</td>
                  <td>{d.open}</td>
                  <td>{d.overdue}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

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
