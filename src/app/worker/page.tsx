import Link from "next/link";
import { PriorityBadge, StatusBadge } from "@/components/StatusBadge";
import { CATEGORY_LABELS, type Status } from "@/lib/constants";
import { listIssues, type IssueSummary } from "@/lib/queries";
import { requireUser } from "@/lib/session";
import { mapsUrl } from "./_components/maps";

const GROUPS: { title: string; statuses: Status[]; empty: string }[] = [
  { title: "To start", statuses: ["assigned"], empty: "No new tasks." },
  { title: "In progress", statuses: ["in_progress"], empty: "Nothing in progress." },
  { title: "Reopened, awaiting reassignment", statuses: ["reopened"], empty: "No reopened tasks." },
  { title: "Done", statuses: ["fixed", "confirmed", "closed_unconfirmed"], empty: "No finished tasks yet." },
];

const day = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" });

function Task({ issue }: { issue: IssueSummary }) {
  const open = issue.status === "assigned" || issue.status === "in_progress" || issue.status === "reopened";
  return (
    <li className="card space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link href={`/issues/${issue.id}`} className="font-medium hover:underline">{issue.title}</Link>
        <span className="flex flex-wrap gap-1">
          <StatusBadge status={issue.status} />
          <PriorityBadge priority={issue.priority} />
          {issue.overdue && <span className="badge bg-rose-600 text-white">Overdue</span>}
          {issue.isRepeat && <span className="badge bg-orange-100 text-orange-800">Repeat problem</span>}
        </span>
      </div>
      <p className="muted">
        {CATEGORY_LABELS[issue.category]}
        {issue.address ? ` · ${issue.address}` : ""} · {issue.supporterCount} affected
        {open ? ` · due ${day(issue.dueAt)}` : ""}
      </p>
      {open && (
        <div className="flex flex-wrap gap-2">
          <Link href={`/issues/${issue.id}`} className="btn">Open task</Link>
          <a href={mapsUrl(issue)} target="_blank" rel="noreferrer" className="btn-secondary">Open in maps</a>
        </div>
      )}
    </li>
  );
}

export default async function WorkerPage() {
  const user = await requireUser(["worker"]);
  // Fetched separately so a long history of finished work never pushes open tasks off the list.
  const [open, done] = await Promise.all([
    listIssues({ assigneeId: user.id, statuses: ["assigned", "in_progress", "reopened"] }),
    listIssues({ assigneeId: user.id, statuses: ["fixed", "confirmed", "closed_unconfirmed"] }, 50),
  ]);
  const tasks = [...open, ...done].sort((a, b) => b.score - a.score);

  return (
    <>
      <h1 className="page-title">My tasks</h1>
      {GROUPS.map((group) => {
        const items = tasks.filter((task) => group.statuses.includes(task.status));
        return (
          <section key={group.title} className="space-y-2">
            <h2 className="section-title">
              {group.title} <span className="muted">({items.length})</span>
            </h2>
            {items.length === 0 ? (
              <p className="card muted">{group.empty}</p>
            ) : (
              <ul className="space-y-2">
                {items.map((issue) => (
                  <Task key={issue.id} issue={issue} />
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </>
  );
}
