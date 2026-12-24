import Link from "next/link";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/AutoRefresh";
import { Comments } from "@/components/Comments";
import { IssueMap } from "@/components/map/IssueMap";
import { CitizenPanel } from "@/components/panels/CitizenPanel";
import { OfficerPanel } from "@/components/panels/OfficerPanel";
import { WorkerPanel } from "@/components/panels/WorkerPanel";
import { PriorityBadge, StatusBadge } from "@/components/StatusBadge";
import { CATEGORY_LABELS } from "@/lib/constants";
import { extraReports, getIssue, videoIds } from "@/lib/queries";
import { requireUser } from "@/lib/session";

const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });

function Proof({ id, label, video }: { id: string; label: string; video: boolean }) {
  return (
    <figure className="space-y-1">
      <figcaption className="label">{label}</figcaption>
      {video ? (
        <video src={`/api/media/${id}`} controls preload="metadata" className="max-h-72 w-full rounded-lg bg-slate-100" />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={`/api/media/${id}`} alt={label} className="max-h-72 w-full rounded-lg bg-slate-100 object-contain" />
      )}
      <a href={`/api/media/${id}`} target="_blank" className="muted underline">Open file</a>
    </figure>
  );
}

export default async function IssuePage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const issue = await getIssue(id);
  if (!issue) notFound();
  const extras = await extraReports(issue);
  const videos = await videoIds([issue.mediaId, issue.fixMediaId, ...extras.map((e) => e.mediaId)]);

  return (
    <article className="space-y-6">
      <AutoRefresh />
      <header className="space-y-2">
        <h1 className="page-title">{issue.title}</h1>
        <div className="flex flex-wrap gap-1">
          <StatusBadge status={issue.status} />
          <PriorityBadge priority={issue.priority} />
          {issue.overdue && <span className="badge bg-rose-600 text-white">Overdue</span>}
          {issue.isRepeat && <span className="badge bg-orange-100 text-orange-800">Repeat problem</span>}
        </div>
        <p className="muted">
          {CATEGORY_LABELS[issue.category]}
          {issue.address ? ` · ${issue.address}` : ""} · {issue.supporterCount} affected · reported {when(issue.createdAt)} · due {when(issue.dueAt)}
          {issue.assigneeName ? ` · assigned to ${issue.assigneeName}` : ""}
        </p>
      </header>

      {issue.duplicateOfId && (
        <p className="card">
          This report was merged. <Link href={`/issues/${issue.duplicateOfId}`} className="underline">Open the main issue</Link>
        </p>
      )}

      <p className="card whitespace-pre-wrap">{issue.description}</p>

      {(issue.mediaId || issue.fixMediaId) && (
        <div className="grid gap-4 sm:grid-cols-2">
          {issue.mediaId && <Proof id={issue.mediaId} label="Before" video={videos.has(issue.mediaId)} />}
          {issue.fixMediaId && <Proof id={issue.fixMediaId} label="After (from the worker)" video={videos.has(issue.fixMediaId)} />}
        </div>
      )}
      {issue.fixMediaId && (
        <p className="muted">
          {issue.fixNote ? `Worker's note: ${issue.fixNote}. ` : ""}
          {issue.fixDistanceMeters === undefined ? "The worker did not share a location." : `Sent from ${issue.fixDistanceMeters} m away.`}
        </p>
      )}

      {extras.length > 0 && (
        <section className="card space-y-3">
          <h2 className="section-title">Added by others affected</h2>
          {extras.map((extra) => (
            <div key={extra.id} className="space-y-1">
              <p className="muted">{when(extra.createdAt)}</p>
              {extra.description && <p className="whitespace-pre-wrap text-sm">{extra.description}</p>}
              {extra.mediaId && <Proof id={extra.mediaId} label="Their photo or video" video={videos.has(extra.mediaId)} />}
            </div>
          ))}
        </section>
      )}

      {user.role === "citizen" && <CitizenPanel issue={issue} user={user} />}
      {(user.role === "officer" || user.role === "admin") && <OfficerPanel issue={issue} user={user} />}
      {user.role === "worker" && <WorkerPanel issue={issue} user={user} />}

      <IssueMap issues={[issue]} height={260} />

      <section className="card">
        <h2 className="section-title">History</h2>
        <ol className="mt-2 space-y-2 border-l-2 border-slate-200 pl-4">
          {issue.history.map((entry, index) => (
            <li key={index} className="text-sm">
              <StatusBadge status={entry.to as typeof issue.status} />{" "}
              <span className="muted">{when(entry.at)} · {entry.actorName ?? "System"}</span>
              {entry.note && <p>{entry.note}</p>}
            </li>
          ))}
        </ol>
      </section>

      <Comments issueId={issue.id} />
    </article>
  );
}
