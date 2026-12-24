import { and, count, inArray } from "drizzle-orm";
import Link from "next/link";
import { assignIssueAction, markDuplicateAction, rejectIssueAction, verifyIssueAction } from "@/app/actions/issues";
import { ActionForm, SubmitButton } from "@/components/ActionForm";
import { DUPLICATE_RADIUS_METERS, STATUS_LABELS, type Status } from "@/lib/constants";
import { db } from "@/lib/db";
import { distanceMeters } from "@/lib/geo";
import type { IssueDetail } from "@/lib/queries";
import { issues } from "@/lib/schema";
import { findSimilar } from "@/lib/service";
import { listUsers, type AppUser } from "@/lib/users";
import { canTransition } from "@/lib/workflow";

/** Statuses that keep a task on a worker's list. */
const WORKER_OPEN: Status[] = ["assigned", "in_progress", "reopened"];

/** Field workers who may take this issue, each with their number of open tasks. */
async function assignableWorkers(issue: IssueDetail) {
  const workers = (await listUsers({ role: "worker" })).filter(
    (w) => !w.departmentKey || !issue.departmentKey || w.departmentKey === issue.departmentKey,
  );
  const rows = await db
    .select({ assigneeId: issues.assigneeId, count: count() })
    .from(issues)
    .where(and(inArray(issues.assigneeId, workers.map((w) => w.id)), inArray(issues.status, WORKER_OPEN)))
    .groupBy(issues.assigneeId);
  const open = new Map(rows.map((row) => [row.assigneeId, row.count]));
  return workers.map((w) => ({ id: w.id, name: w.name, openTasks: open.get(w.id) ?? 0 }));
}

export async function OfficerPanel({ issue, user }: { issue: IssueDetail; user: AppUser }) {
  if (user.role !== "officer" && user.role !== "admin") return null;
  if (user.role === "officer" && user.departmentKey && issue.departmentKey !== user.departmentKey) {
    return <p className="card muted">This issue belongs to another department, so you can only view it.</p>;
  }

  const canVerify = canTransition("verify", issue.status, user.role);
  const canReject = canTransition("reject", issue.status, user.role);
  const canAssign = canTransition("assign", issue.status, user.role);
  const canMerge = canTransition("markDuplicate", issue.status, user.role);
  if (!canVerify && !canReject && !canAssign && !canMerge) return null;

  const [workers, similar] = await Promise.all([
    canAssign ? assignableWorkers(issue) : [],
    canMerge ? findSimilar(issue.lat, issue.lng, issue.category) : [],
  ]);
  const duplicates = similar.filter((other) => other.id !== issue.id);
  const reassigning = Boolean(issue.assigneeId);

  return (
    <section className="card space-y-5">
      <h2 className="section-title">Officer actions</h2>

      {canVerify && (
        <ActionForm action={verifyIssueAction}>
          <input type="hidden" name="issueId" value={issue.id} />
          <p className="muted mb-2">Check that the problem is real before sending someone out.</p>
          <SubmitButton>Verify issue</SubmitButton>
        </ActionForm>
      )}

      {canAssign && (
        <ActionForm action={assignIssueAction} success="Assigned." className="space-y-2">
          <input type="hidden" name="issueId" value={issue.id} />
          {workers.length === 0 ? (
            <p className="muted">There is no field worker for this department yet. An admin can add one.</p>
          ) : (
            <>
              <label className="block">
                <span className="label">{reassigning ? "Reassign to" : "Assign to"}</span>
                <select
                  key={issue.assigneeId ?? "none"}
                  name="workerId"
                  defaultValue={workers.some((w) => w.id === issue.assigneeId) ? issue.assigneeId : ""}
                  required
                  className="input"
                >
                  <option value="" disabled>Choose a field worker</option>
                  {workers.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} ({w.openTasks === 1 ? "1 open task" : `${w.openTasks} open tasks`})
                    </option>
                  ))}
                </select>
              </label>
              <SubmitButton>{reassigning ? "Reassign" : "Assign"}</SubmitButton>
            </>
          )}
        </ActionForm>
      )}

      {canMerge && duplicates.length > 0 && (
        <ActionForm action={markDuplicateAction} className="space-y-2 border-t border-slate-100 pt-4">
          <input type="hidden" name="issueId" value={issue.id} />
          <fieldset className="space-y-2">
            <legend className="label">
              Same problem as an open issue within {DUPLICATE_RADIUS_METERS} m?
            </legend>
            {duplicates.map((other) => (
              <div key={other.id} className="flex flex-wrap items-baseline gap-x-2 text-sm">
                <label className="flex items-baseline gap-2">
                  <input type="radio" name="targetIssueId" value={other.id} required />
                  <span className="font-medium">{other.title}</span>
                </label>
                <span className="muted">
                  {STATUS_LABELS[other.status]} · {Math.round(distanceMeters(issue, other))} m away · {other.supporterCount} affected
                </span>
                <Link href={`/issues/${other.id}`} className="muted underline">View</Link>
              </div>
            ))}
          </fieldset>
          <SubmitButton className="btn-secondary">Merge as duplicate</SubmitButton>
        </ActionForm>
      )}

      {canReject && (
        <ActionForm action={rejectIssueAction} className="space-y-2 border-t border-slate-100 pt-4">
          <input type="hidden" name="issueId" value={issue.id} />
          <label className="block">
            <span className="label">Reason for rejecting (the people who reported it will see this)</span>
            <textarea name="note" required maxLength={500} rows={2} className="input" />
          </label>
          <SubmitButton className="btn-danger">Reject issue</SubmitButton>
        </ActionForm>
      )}
    </section>
  );
}
