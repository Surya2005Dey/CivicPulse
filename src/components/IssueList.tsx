import Link from "next/link";
import { CATEGORY_LABELS } from "@/lib/constants";
import type { IssueSummary } from "@/lib/queries";
import { PriorityBadge, StatusBadge } from "./StatusBadge";

export function IssueList({ issues, empty = "Nothing here yet." }: { issues: IssueSummary[]; empty?: string }) {
  if (issues.length === 0) return <p className="card muted">{empty}</p>;
  return (
    <ul className="space-y-2">
      {issues.map((issue) => (
        <li key={issue.id}>
          <Link href={`/issues/${issue.id}`} className="card block hover:border-indigo-300">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium">{issue.title}</span>
              <span className="flex flex-wrap gap-1">
                <StatusBadge status={issue.status} />
                <PriorityBadge priority={issue.priority} />
                {issue.overdue && <span className="badge bg-rose-600 text-white">Overdue</span>}
                {issue.isRepeat && <span className="badge bg-orange-100 text-orange-800">Repeat problem</span>}
              </span>
            </div>
            <p className="muted mt-1">
              {CATEGORY_LABELS[issue.category]}
              {issue.address ? ` · ${issue.address}` : ""} · {issue.supporterCount} affected · score {issue.score}
              {issue.assigneeName ? ` · ${issue.assigneeName}` : ""}
            </p>
          </Link>
        </li>
      ))}
    </ul>
  );
}
