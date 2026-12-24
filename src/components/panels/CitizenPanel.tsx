import { voteOnFixAction, supportIssueAction } from "@/app/actions/issues";
import { ActionForm, SubmitButton } from "@/components/ActionForm";
import { ImageInput } from "@/components/ImageInput";
import { CONFIRM_WINDOW_HOURS, LATE_REOPEN_DAYS, OPEN_STATUSES, SUPPORTER_VOTES_NEEDED } from "@/lib/constants";
import type { IssueDetail } from "@/lib/queries";
import type { AppUser } from "@/lib/users";

const DAY = 86400_000;
const when = (ms: number) =>
  new Date(ms).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });

/** The last moment the reporter may reopen an unanswered issue, or null if that time has passed. */
function reopenDeadline(resolvedAt: string | undefined): number | null {
  if (!resolvedAt) return null;
  const deadline = new Date(resolvedAt).getTime() + LATE_REOPEN_DAYS * DAY;
  return deadline > Date.now() ? deadline : null;
}

function NoteField({ label }: { label: string }) {
  return (
    <label className="mt-3 block">
      <span className="label">{label}</span>
      <textarea name="note" rows={2} maxLength={500} className="input" />
    </label>
  );
}

// Everything here is about the signed-in user only. Other people's ids and votes are never shown.
export function CitizenPanel({ issue, user }: { issue: IssueDetail; user: AppUser }) {
  const supports = issue.supporterIds.includes(user.id);
  const isReporter = issue.reporterId === user.id;
  const myVote = issue.votes.find((vote) => vote.userId === user.id);
  const canVote = issue.status === "fixed" && issue.voterIds.includes(user.id) && !myVote;
  const deadline = issue.status === "closed_unconfirmed" && isReporter ? reopenDeadline(issue.resolvedAt) : null;
  const open = OPEN_STATUSES.includes(issue.status);

  const answer = myVote && (
    <p>
      You answered <strong>{myVote.verdict === "fixed" ? "Fixed" : "Not fixed"}</strong>
      {myVote.note ? `: "${myVote.note}"` : "."}
    </p>
  );

  if (open && !supports) {
    return (
      <section className="card">
        <h2 className="section-title">Affected by this too?</h2>
        <p className="muted">Add yourself to raise its priority and to have a say on whether the fix worked.</p>
        <ActionForm action={supportIssueAction} className="mt-3 space-y-3">
          <input type="hidden" name="issueId" value={issue.id} />
          <label className="block">
            <span className="label">Anything to add? (optional)</span>
            <textarea name="description" rows={2} maxLength={2000} className="input" />
          </label>
          <ImageInput name="media" label="Your photo (optional)" allowVideo />
          <SubmitButton>I have this problem too</SubmitButton>
        </ActionForm>
      </section>
    );
  }

  if (canVote) {
    return (
      <section className="rounded-xl border-2 border-violet-400 bg-violet-50 p-4">
        <h2 className="section-title">Is it really fixed?</h2>
        <p className="muted">
          {isReporter
            ? "You reported this, so your answer decides."
            : `The reporter's answer decides. If they do not answer in time, supporters' answers are counted (${SUPPORTER_VOTES_NEEDED} are needed to confirm).`}
          {issue.fixedAt
            ? ` Please answer by ${when(new Date(issue.fixedAt).getTime() + CONFIRM_WINDOW_HOURS * 3600_000)}.`
            : ""}
        </p>
        <ActionForm action={voteOnFixAction}>
          <input type="hidden" name="issueId" value={issue.id} />
          <NoteField label="Note (optional)" />
          <div className="mt-3 flex flex-wrap gap-2">
            <SubmitButton name="verdict" value="fixed">Fixed</SubmitButton>
            <SubmitButton name="verdict" value="not_fixed" className="btn-danger">Not fixed</SubmitButton>
          </div>
        </ActionForm>
      </section>
    );
  }

  if (deadline) {
    return (
      <section className="card">
        <h2 className="section-title">Still not fixed?</h2>
        <p className="muted">This closed without an answer. You can reopen it until {when(deadline)}.</p>
        <ActionForm action={voteOnFixAction}>
          <input type="hidden" name="issueId" value={issue.id} />
          <input type="hidden" name="verdict" value="not_fixed" />
          <NoteField label="What is still wrong? (optional)" />
          <SubmitButton className="btn-danger mt-3">Not fixed, reopen it</SubmitButton>
        </ActionForm>
      </section>
    );
  }

  if (issue.status === "fixed") {
    return (
      <section className="card space-y-1">
        {answer}
        <p className="muted">
          {myVote ? "Waiting for the decision." : "A fix is waiting to be confirmed by the people who were affected before it."}
        </p>
      </section>
    );
  }

  if (answer) return <section className="card">{answer}</section>;

  if (open) {
    return (
      <p className="card muted">
        {isReporter ? "You reported this problem." : "You are supporting this problem."} You will be asked to confirm the fix.
      </p>
    );
  }

  return null;
}
