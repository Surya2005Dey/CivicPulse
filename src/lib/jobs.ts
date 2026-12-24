// Work that happens on a schedule rather than because someone clicked.
import { CONFIRM_WINDOW_HOURS, OPEN_STATUSES } from "./constants";
import { connectDb } from "./db";
import { Issue } from "./models";
import { notify } from "./notify";
import { settleExpiredFix } from "./service";
import { listUsers, officersFor } from "./users";

/* eslint-disable @typescript-eslint/no-explicit-any */

export async function runSweep(now = new Date()) {
  await connectDb();
  let closed = 0;
  let escalated = 0;

  const cutoff = new Date(now.getTime() - CONFIRM_WINDOW_HOURS * 3600_000);
  const stale = await Issue.find({ status: "fixed", fixedAt: { $lte: cutoff } }).select("_id").limit(200).lean();
  for (const issue of stale) {
    try {
      await settleExpiredFix(String(issue._id));
      closed++;
    } catch (error) {
      console.error("auto close failed", error);
    }
  }

  // Level 1 as soon as it is overdue, level 2 after a further 48 hours.
  for (const level of [1, 2]) {
    const lateBy = new Date(now.getTime() - (level - 1) * 48 * 3600_000);
    const overdue: any[] = await Issue.find({ status: { $in: OPEN_STATUSES }, dueAt: { $lt: lateBy }, escalationLevel: level - 1 })
      .limit(200)
      .lean();
    for (const issue of overdue) {
      const result = await Issue.updateOne(
        { _id: issue._id, escalationLevel: level - 1, status: issue.status },
        {
          $set: { escalationLevel: level },
          $push: { history: { action: "escalate", from: issue.status, to: issue.status, actorName: "System", actorRole: "system", note: `Overdue: escalated to level ${level}`, at: now } },
        },
      );
      if (result.modifiedCount === 0) continue;
      escalated++;
      const seniors = await listUsers({ role: "admin" });
      const officers = level === 1 ? await officersFor(issue.departmentKey) : [];
      await notify([...officers, ...seniors].map((u) => u.id), String(issue._id), `Overdue (level ${level}): ${issue.title}`);
    }
  }

  return { closed, escalated };
}
