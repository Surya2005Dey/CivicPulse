import { addCommentAction } from "@/app/actions/issues";
import { ActionForm, SubmitButton } from "@/components/ActionForm";
import { desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { comments as commentTable } from "@/lib/schema";

const when = (date: Date) => new Date(date).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });

export async function Comments({ issueId }: { issueId: string }) {
  // The newest 200, shown oldest first. authorId is never read, so it cannot leak into the page.
  const newest = await db
    .select({
      id: commentTable.id,
      authorName: commentTable.authorName,
      authorRole: commentTable.authorRole,
      body: commentTable.body,
      createdAt: commentTable.createdAt,
    })
    .from(commentTable)
    .where(eq(commentTable.issueId, issueId))
    .orderBy(desc(commentTable.createdAt))
    .limit(200);
  const comments = newest.reverse();

  return (
    <section className="card space-y-3">
      <h2 className="section-title">Comments</h2>
      {comments.length === 0 ? (
        <p className="muted">No comments yet.</p>
      ) : (
        <ul className="space-y-3">
          {comments.map((comment) => (
            <li key={comment.id} className="border-t border-slate-100 pt-2 text-sm">
              <p>
                <span className="font-medium">{comment.authorName}</span>{" "}
                <span className="badge bg-slate-100 text-slate-600 capitalize">{comment.authorRole}</span>{" "}
                <span className="muted">{when(comment.createdAt)}</span>
              </p>
              <p className="whitespace-pre-wrap break-words">{comment.body}</p>
            </li>
          ))}
        </ul>
      )}
      <ActionForm action={addCommentAction} className="space-y-2">
        <input type="hidden" name="issueId" value={issueId} />
        <div>
          <label htmlFor="comment-body" className="label">Add a comment</label>
          <textarea id="comment-body" name="body" className="input" rows={3} maxLength={1000} required />
        </div>
        <SubmitButton>Post comment</SubmitButton>
      </ActionForm>
    </section>
  );
}
