import { markFixedAction, startWorkAction } from "@/app/actions/issues";
import { LocationFields } from "@/app/worker/_components/LocationFields";
import { mapsUrl } from "@/app/worker/_components/maps";
import { ActionForm, SubmitButton } from "@/components/ActionForm";
import { ImageInput } from "@/components/ImageInput";
import type { IssueDetail } from "@/lib/queries";
import type { AppUser } from "@/lib/users";
import { canTransition } from "@/lib/workflow";

export async function WorkerPanel({ issue, user }: { issue: IssueDetail; user: AppUser }) {
  if (user.role !== "worker" || issue.assigneeId !== user.id) return null;
  const canStart = canTransition("start", issue.status, user.role);
  const canMarkFixed = canTransition("markFixed", issue.status, user.role);
  // Reopened tasks cannot be restarted until an officer assigns them again.
  if (!canStart && !canMarkFixed && issue.status !== "reopened") return null;

  return (
    <section className="card space-y-3">
      <h2 className="section-title">Your task</h2>

      {issue.status === "reopened" && (
        <p className="muted">
          Citizens say this is not fixed. An officer needs to assign it again before you can start work.
        </p>
      )}

      {(canStart || canMarkFixed) && (
        <a href={mapsUrl(issue)} target="_blank" rel="noreferrer" className="btn-secondary">Open in maps</a>
      )}

      {canStart && (
        <ActionForm action={startWorkAction}>
          <input type="hidden" name="issueId" value={issue.id} />
          <SubmitButton>Start work</SubmitButton>
        </ActionForm>
      )}

      {canMarkFixed && (
        <ActionForm action={markFixedAction} className="space-y-3">
          <input type="hidden" name="issueId" value={issue.id} />
          <ImageInput label="Photo of the finished work" required />
          <label className="block">
            <span className="label">Note (optional)</span>
            <textarea name="note" maxLength={500} rows={2} className="input" />
          </label>
          <LocationFields />
          <SubmitButton>Mark as fixed</SubmitButton>
        </ActionForm>
      )}
    </section>
  );
}
