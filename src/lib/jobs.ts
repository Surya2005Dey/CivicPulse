// Work that happens on a schedule rather than because someone clicked.
import { and, eq, inArray, lt, lte } from "drizzle-orm";
import { CONFIRM_WINDOW_HOURS, OPEN_STATUSES } from "./constants";
import { db } from "./db";
import { bestEffort, notify } from "./notify";
import { issueHistory, issues } from "./schema";
import { settleExpiredFix } from "./service";
import { listUsers, officersFor } from "./users";

export async function runSweep(now = new Date()) {
  let closed = 0;
  let escalated = 0;

  const cutoff = new Date(now.getTime() - CONFIRM_WINDOW_HOURS * 3600_000);
  const stale = await db
    .select({ id: issues.id })
    .from(issues)
    .where(and(eq(issues.status, "fixed"), lte(issues.fixedAt, cutoff)))
    .limit(200);
  for (const issue of stale) {
    try {
      await settleExpiredFix(issue.id);
      closed++;
    } catch (error) {
      console.error("auto close failed", error);
    }
  }

  // Level 1 as soon as it is overdue, level 2 after a further 48 hours.
  for (const level of [1, 2]) {
    const lateBy = new Date(now.getTime() - (level - 1) * 48 * 3600_000);
    const overdue = await db
      .select()
      .from(issues)
      .where(and(inArray(issues.status, OPEN_STATUSES), lt(issues.dueAt, lateBy), eq(issues.escalationLevel, level - 1)))
      .limit(200);
    for (const issue of overdue) {
      const done = await db.transaction(async (tx) => {
        const changed = await tx
          .update(issues)
          .set({ escalationLevel: level })
          .where(and(eq(issues.id, issue.id), eq(issues.escalationLevel, level - 1), eq(issues.status, issue.status)))
          .returning({ id: issues.id });
        if (!changed.length) return false;
        await tx.insert(issueHistory).values({
          issueId: issue.id,
          action: "escalate",
          from: issue.status,
          to: issue.status,
          actorName: "System",
          actorRole: "system",
          note: `Overdue: escalated to level ${level}`,
          at: now,
        });
        return true;
      });
      if (!done) continue;
      escalated++;
      await bestEffort(async () => {
        const seniors = await listUsers({ role: "admin" });
        const officers = level === 1 ? await officersFor(issue.departmentKey ?? undefined) : [];
        await notify([...officers, ...seniors].map((u) => u.id), issue.id, `Overdue (level ${level}): ${issue.title}`);
      });
    }
  }

  return { closed, escalated };
}
