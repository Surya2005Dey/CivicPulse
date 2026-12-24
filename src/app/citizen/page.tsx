import Link from "next/link";
import { IssueList } from "@/components/IssueList";
import { getIssue, listIssues } from "@/lib/queries";
import { requireUser } from "@/lib/session";

export default async function CitizenHome() {
  const user = await requireUser(["citizen"]);
  const issues = await listIssues({ supporterId: user.id });

  // Summaries do not say who has voted, so load the few issues that have a fix waiting.
  const fixed = await Promise.all(issues.filter((issue) => issue.status === "fixed").map((issue) => getIssue(issue.id)));
  const waiting = fixed.filter(
    (issue) => issue !== null && issue.voterIds.includes(user.id) && !issue.votes.some((vote) => vote.userId === user.id),
  );
  const waitingIds = new Set(waiting.map((issue) => issue!.id));

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="page-title">My issues</h1>
        <Link href="/citizen/report" className="btn">Report a problem</Link>
      </header>

      {waiting.length > 0 && (
        <section className="rounded-xl border-2 border-violet-400 bg-violet-50 p-4">
          <h2 className="section-title">Did the fix work?</h2>
          <p className="muted">A worker says these are fixed. They only count once the people affected confirm it.</p>
          <ul className="mt-3 space-y-2">
            {waiting.map((issue) => (
              <li key={issue!.id} className="card flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">{issue!.title}</span>
                <Link href={`/issues/${issue!.id}`} className="btn">Check and answer</Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <IssueList
        issues={issues.filter((issue) => !waitingIds.has(issue.id))}
        empty={waiting.length > 0 ? "No other issues." : "You have not reported or supported any problem yet."}
      />
    </div>
  );
}
