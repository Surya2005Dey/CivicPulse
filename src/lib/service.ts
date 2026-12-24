// The only place that changes issues. Every change checks who is asking and writes history.
import { and, asc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import {
  CATEGORIES,
  CONFIRM_WINDOW_HOURS,
  DEFAULT_SLA_HOURS,
  DUPLICATE_RADIUS_METERS,
  LATE_REOPEN_DAYS,
  MAX_COMMENTS_PER_HOUR,
  MAX_REPORTS_PER_HOUR,
  OPEN_STATUSES,
  PRIORITIES,
  REPEAT_WINDOW_DAYS,
  STATUS_LABELS,
  type Category,
  type Status,
} from "./constants";
import { db, type Transaction } from "./db";
import { ServiceError } from "./errors";
import { distanceMeters } from "./geo";
import { withinLimit } from "./limits";
import { bestEffort, notify } from "./notify";
import { issuesNear, listAreas, toSummary, type AreaSummary, type IssueSummary } from "./queries";
import { comments, departments, issueHistory, issues, issueSupporters, issueVotes, media, reports } from "./schema";
import { getUserById, listUsers, officersFor, type AppUser } from "./users";
import { RULES, canTransition, decideVotes, dueDate, type Action } from "./workflow";

export const coordinate = (min: number, max: number) =>
  z.string().trim().min(1, "Set the location first.").pipe(z.coerce.number<string>().min(min).max(max));

const withoutNul = (value: string) => value.replaceAll("\0", "");
const typed = () => z.string().overwrite(withoutNul).trim();

export const reportSchema = z.object({
  title: typed().min(5, "Title needs at least 5 characters.").max(120),
  description: typed().min(10, "Description needs at least 10 characters.").max(2000),
  category: z.enum(CATEGORIES),
  priority: z.enum(PRIORITIES),
  lat: coordinate(-90, 90),
  lng: coordinate(-180, 180),
  address: typed().max(200).optional(),
});
export type ReportInput = z.infer<typeof reportSchema>;

async function loadIssue(id: string) {
  const row = await db.query.issues.findFirst({
    where: (t) => eq(t.id, id),
    with: { supporters: { columns: { userId: true }, orderBy: (t, { asc }) => asc(t.createdAt) } },
  });
  if (!row) throw new ServiceError("Issue not found.");
  return { ...row, supporterIds: row.supporters.map((supporter) => supporter.userId) };
}
type LoadedIssue = Awaited<ReturnType<typeof loadIssue>>;

async function departmentFor(category: Category) {
  const [department] = await db
    .select()
    .from(departments)
    .where(sql`${category} = any(${departments.categories})`)
    .limit(1);
  return { key: department?.key, slaHours: department?.slaHours ?? DEFAULT_SLA_HOURS };
}

/** The area whose circle contains the point; the nearest centre if several do. */
export function pickArea(areas: AreaSummary[], at: { lat: number; lng: number }): string | undefined {
  let best: { key: string; distance: number } | undefined;
  for (const area of areas) {
    const distance = distanceMeters(area, at);
    if (distance <= area.radiusMeters && (!best || distance < best.distance)) best = { key: area.key, distance };
  }
  return best?.key;
}

/** Recomputes the area of existing issues from the areas as they are now. Returns how many changed. */
export async function reassignAreas(filter: { areaKey?: string } = {}) {
  const areas = await listAreas();
  const rows = await db
    .select({ id: issues.id, lat: issues.lat, lng: issues.lng, areaKey: issues.areaKey })
    .from(issues)
    .where(filter.areaKey ? eq(issues.areaKey, filter.areaKey) : undefined);
  const moves = new Map<string | null, string[]>();
  for (const row of rows) {
    const areaKey = pickArea(areas, row) ?? null;
    if (row.areaKey === areaKey) continue;
    moves.set(areaKey, [...(moves.get(areaKey) ?? []), row.id]);
  }
  for (const [areaKey, ids] of moves) {
    // updatedAt is kept: moving a boundary is not activity on the issue.
    await db.update(issues).set({ areaKey, updatedAt: sql`${issues.updatedAt}` }).where(inArray(issues.id, ids));
  }
  return [...moves.values()].reduce((total, ids) => total + ids.length, 0);
}

async function requireOwnMedia(mediaId: string, ownerId: string) {
  const [found] = await db
    .select({ id: media.id })
    .from(media)
    .where(and(eq(media.id, mediaId), eq(media.ownerId, ownerId)));
  if (!found) throw new ServiceError("Upload the photo again.");
}

/** Open issues of the same category close to this point. */
export async function findSimilar(lat: number, lng: number, category: Category): Promise<IssueSummary[]> {
  const rows = await issuesNear({ lat, lng }, eq(issues.category, category), inArray(issues.status, OPEN_STATUSES));
  return rows.slice(0, 5).map(toSummary);
}

const TOO_MANY_REPORTS = "You have filed many reports in the last hour. Please try again later.";
const anHourAgo = () => new Date(Date.now() - 3600_000);
const reportsThisHour = (userId: string) =>
  db.$count(issues, and(eq(issues.reporterId, userId), gte(issues.createdAt, anHourAgo())));

// The assert* checks also run before a file is stored, so refused requests leave nothing behind.
export async function assertCanReport(user: AppUser) {
  if ((await reportsThisHour(user.id)) >= MAX_REPORTS_PER_HOUR) throw new ServiceError(TOO_MANY_REPORTS);
}

export async function assertCanSupport(user: AppUser, issueId: string) {
  const issue = await loadIssue(issueId);
  if (!OPEN_STATUSES.includes(issue.status) || issue.supporterIds.includes(user.id)) {
    throw new ServiceError("You already support this issue, or it is no longer open.");
  }
}

export async function assertCanMarkFixed(user: AppUser, issueId: string) {
  const issue = await loadIssue(issueId);
  assertAssignee(user, issue);
  if (!canTransition("markFixed", issue.status, user.role)) {
    throw new ServiceError(`Not allowed while the issue is "${STATUS_LABELS[issue.status as Status]}".`);
  }
}

export async function discardMedia(mediaId: string, ownerId: string) {
  await db.delete(media).where(and(eq(media.id, mediaId), eq(media.ownerId, ownerId)));
}

export function createIssue(user: AppUser, input: ReportInput, mediaId?: string): Promise<string> {
  return withinLimit(`report:${user.id}`, MAX_REPORTS_PER_HOUR, () => reportsThisHour(user.id), TOO_MANY_REPORTS, () =>
    saveIssue(user, input, mediaId),
  );
}

async function saveIssue(user: AppUser, input: ReportInput, mediaId?: string): Promise<string> {
  if (mediaId) await requireOwnMedia(mediaId, user.id);
  const department = await departmentFor(input.category);
  const since = new Date(Date.now() - REPEAT_WINDOW_DAYS * 86400_000);
  const [earlier] = await issuesNear(
    input,
    eq(issues.category, input.category),
    inArray(issues.status, ["confirmed", "closed_unconfirmed"]),
    gte(issues.resolvedAt, since),
  );
  const areaKey = pickArea(await listAreas(), input);

  const now = new Date();
  const id = await db.transaction(async (tx) => {
    const [issue] = await tx
      .insert(issues)
      .values({
        title: input.title,
        description: input.description,
        category: input.category,
        priority: input.priority,
        lat: input.lat,
        lng: input.lng,
        address: input.address,
        departmentKey: department.key,
        areaKey,
        reporterId: user.id,
        mediaId,
        dueAt: dueDate(now, department.slaHours, input.priority),
        repeatOfId: earlier?.id,
        createdAt: now,
      })
      .returning({ id: issues.id });
    await tx.insert(issueSupporters).values({ issueId: issue.id, userId: user.id });
    await tx
      .insert(issueHistory)
      .values({ issueId: issue.id, action: "submit", to: "submitted", actorId: user.id, actorName: "Citizen", actorRole: user.role, at: now });
    await tx
      .insert(reports)
      .values({ issueId: issue.id, reporterId: user.id, description: input.description, mediaId, lat: input.lat, lng: input.lng });
    return issue.id;
  });

  await bestEffort(async () => {
    const officers = await officersFor(department.key);
    // Without a department, only city-wide officers would hear of it, so tell the admins too.
    const admins = department.key ? [] : await listUsers({ role: "admin" });
    await notify([...officers, ...admins].map((u) => u.id), id, `New report: ${input.title}`);
  });
  return id;
}

/** Holds the issue's row until the transaction ends, so its status cannot change meanwhile. */
async function lockStatus(tx: Transaction, issueId: string) {
  const [row] = await tx.select({ status: issues.status }).from(issues).where(eq(issues.id, issueId)).for("update");
  return row?.status;
}

/** Read inside a transaction that holds the issue's row, so nobody can join meanwhile. */
async function supportersOf(tx: Transaction, issueId: string) {
  const rows = await tx
    .select({ userId: issueSupporters.userId })
    .from(issueSupporters)
    .where(eq(issueSupporters.issueId, issueId))
    .orderBy(asc(issueSupporters.createdAt));
  return rows.map((row) => row.userId);
}

/** "I have this problem too": adds to an existing issue instead of creating a new one. */
export async function supportIssue(user: AppUser, issueId: string, description?: string, mediaId?: string) {
  const issue = await loadIssue(issueId);
  if (mediaId) await requireOwnMedia(mediaId, user.id);
  await db.transaction(async (tx) => {
    const status = await lockStatus(tx, issueId);
    const added =
      status && OPEN_STATUSES.includes(status)
        ? await tx.insert(issueSupporters).values({ issueId, userId: user.id }).onConflictDoNothing().returning()
        : [];
    if (!added.length) throw new ServiceError("You already support this issue, or it is no longer open.");
    await tx.update(issues).set({ updatedAt: new Date() }).where(eq(issues.id, issueId));
    await tx.insert(reports).values({
      issueId,
      reporterId: user.id,
      description: description?.trim().slice(0, 2000),
      mediaId,
      lat: issue.lat,
      lng: issue.lng,
    });
  });
}

function assertDepartment(user: AppUser, issue: LoadedIssue) {
  if (user.role === "officer" && user.departmentKey && issue.departmentKey !== user.departmentKey) {
    throw new ServiceError("This issue belongs to another department.");
  }
}

/**
 * Applies one transition and records it. The update also checks the old status, so two
 * people acting at the same moment cannot both succeed.
 */
async function move(
  issue: LoadedIssue,
  action: Action,
  actor: AppUser | "system",
  options: {
    set?: Partial<typeof issues.$inferInsert>;
    countReopen?: boolean;
    note?: string;
    /** Only if this person is still the assignee (null: if there is still none). */
    assigneeId?: string | null;
    /** Locks and checks that must come before the change. */
    first?: (tx: Transaction) => Promise<unknown>;
    /** Further changes that must happen together with the transition. */
    also?: (tx: Transaction) => Promise<unknown>;
  } = {},
) {
  const role = actor === "system" ? "system" : actor.role;
  const from = issue.status;
  if (!canTransition(action, from, role)) {
    throw new ServiceError(`Not allowed while the issue is "${STATUS_LABELS[from]}".`);
  }
  const to = RULES[action].to;
  const actorName = actor === "system" ? "System" : actor.role === "citizen" ? "Citizen" : actor.name;
  await db.transaction(async (tx) => {
    await options.first?.(tx);
    const changed = await tx
      .update(issues)
      .set({ ...options.set, status: to, ...(options.countReopen && { reopenCount: sql`${issues.reopenCount} + 1` }) })
      .where(
        and(
          eq(issues.id, issue.id),
          eq(issues.status, from),
          options.assigneeId === undefined
            ? undefined
            : options.assigneeId === null
              ? isNull(issues.assigneeId)
              : eq(issues.assigneeId, options.assigneeId),
        ),
      )
      .returning({ id: issues.id });
    if (!changed.length) throw new ServiceError("The issue changed while you were working. Refresh and try again.");
    await tx.insert(issueHistory).values({
      issueId: issue.id,
      action,
      from,
      to,
      actorId: actor === "system" ? null : actor.id,
      actorName,
      actorRole: role,
      note: options.note,
    });
    await options.also?.(tx);
  });
  return to;
}

export async function verifyIssue(user: AppUser, issueId: string) {
  const issue = await loadIssue(issueId);
  assertDepartment(user, issue);
  await move(issue, "verify", user);
  await notify(issue.supporterIds, issueId, `Verified: ${issue.title}`);
}

export async function rejectIssue(user: AppUser, issueId: string, note: string) {
  note = withoutNul(note).trim();
  if (!note) throw new ServiceError("Give a reason for rejecting.");
  const issue = await loadIssue(issueId);
  assertDepartment(user, issue);
  await move(issue, "reject", user, { note: note.slice(0, 500) });
  await notify(issue.supporterIds, issueId, `Rejected: ${issue.title}. Reason: ${note.slice(0, 200)}`);
}

export async function assignIssue(user: AppUser, issueId: string, workerId: string) {
  const issue = await loadIssue(issueId);
  assertDepartment(user, issue);
  const worker = await getUserById(workerId);
  if (!worker || worker.role !== "worker") throw new ServiceError("Choose a field worker.");
  if (worker.departmentKey && issue.departmentKey && worker.departmentKey !== issue.departmentKey) {
    throw new ServiceError("That worker is in another department.");
  }
  await move(issue, "assign", user, {
    assigneeId: issue.assigneeId,
    set: { assigneeId: worker.id, assigneeName: worker.name },
    note: `Assigned to ${worker.name}`,
  });
  await notify([worker.id], issueId, `New task: ${issue.title}`);
  if (issue.assigneeId && issue.assigneeId !== worker.id) {
    await notify([issue.assigneeId], issueId, `No longer your task: ${issue.title}`);
  }
  await notify(issue.supporterIds, issueId, `Assigned to a field worker: ${issue.title}`);
}

export async function markDuplicate(user: AppUser, issueId: string, targetIssueId: string) {
  if (issueId === targetIssueId) throw new ServiceError("Choose a different issue.");
  const issue = await loadIssue(issueId);
  const target = await loadIssue(targetIssueId);
  assertDepartment(user, issue);
  assertDepartment(user, target);
  if (!OPEN_STATUSES.includes(target.status)) throw new ServiceError("The target issue is not open.");
  if (target.category !== issue.category || distanceMeters(issue, target) > DUPLICATE_RADIUS_METERS) {
    throw new ServiceError("Only a nearby issue of the same category can be a duplicate.");
  }
  let supporters: string[] = [];
  await move(issue, "markDuplicate", user, {
    set: { duplicateOfId: targetIssueId },
    note: `Merged into "${target.title}"`,
    first: async (tx) => {
      // Both rows, always in the same order, so two opposite merges cannot both go through.
      for (const id of [issueId, targetIssueId].sort()) {
        const status = await lockStatus(tx, id);
        if (id === targetIssueId && !(status && OPEN_STATUSES.includes(status))) {
          throw new ServiceError("The target issue is not open.");
        }
      }
    },
    also: async (tx) => {
      supporters = await supportersOf(tx, issueId);
      await tx
        .insert(issueSupporters)
        .values(supporters.map((userId) => ({ issueId: target.id, userId })))
        .onConflictDoNothing();
      await tx.update(issues).set({ updatedAt: new Date() }).where(eq(issues.id, target.id));
      await tx.update(reports).set({ issueId: targetIssueId }).where(eq(reports.issueId, issueId));
    },
  });
  await notify(supporters, targetIssueId, `Your report was merged with: ${target.title}`);
}

function assertAssignee(user: AppUser, issue: LoadedIssue) {
  if (user.role !== "worker" || issue.assigneeId !== user.id) throw new ServiceError("This task is not assigned to you.");
}

export async function startWork(user: AppUser, issueId: string) {
  const issue = await loadIssue(issueId);
  assertAssignee(user, issue);
  await move(issue, "start", user, { assigneeId: user.id });
  await notify(issue.supporterIds, issueId, `Work started: ${issue.title}`);
}

export async function markFixed(
  user: AppUser,
  issueId: string,
  input: { mediaId: string; note?: string; lat?: number; lng?: number },
) {
  const issue = await loadIssue(issueId);
  assertAssignee(user, issue);
  await requireOwnMedia(input.mediaId, user.id);
  let distance: number | undefined;
  if (Number.isFinite(input.lat) && Number.isFinite(input.lng)) {
    distance = Math.round(distanceMeters(issue, { lat: input.lat!, lng: input.lng! }));
  }
  const where = distance === undefined ? "Location not shared" : `Photo sent from ${distance} m away`;
  let supporters: string[] = [];
  await move(issue, "markFixed", user, {
    assigneeId: user.id,
    also: async (tx) => {
      await tx.delete(issueVotes).where(eq(issueVotes.issueId, issueId));
      // Who may vote is read here, so someone who joined a moment ago is not left out.
      supporters = await supportersOf(tx, issueId);
      await tx.update(issues).set({ voterIds: supporters }).where(eq(issues.id, issueId));
    },
    set: {
      fixMediaId: input.mediaId,
      fixNote: input.note?.trim().slice(0, 500),
      fixDistanceMeters: distance ?? null,
      fixedAt: new Date(),
    },
    note: where,
  });
  await notify(supporters, issueId, `Marked fixed: ${issue.title}. Please confirm within ${CONFIRM_WINDOW_HOURS} hours.`);
}

export async function voteOnFix(user: AppUser, issueId: string, verdict: "fixed" | "not_fixed", note?: string) {
  const issue = await loadIssue(issueId);
  const isReporter = issue.reporterId === user.id;

  // The reporter may still reopen for a few days after the issue closed without an answer.
  if (issue.status === "closed_unconfirmed") {
    const age = Date.now() - issue.resolvedAt!.getTime();
    if (!isReporter || verdict !== "not_fixed" || age > LATE_REOPEN_DAYS * 86400_000) {
      throw new ServiceError("Voting on this issue has closed.");
    }
    await reopen(issue, note);
    return;
  }

  if (issue.status !== "fixed") throw new ServiceError("There is no fix waiting for your answer.");
  if (!issue.voterIds.includes(user.id)) {
    throw new ServiceError("Only people who reported or supported this before the fix can vote.");
  }
  const votes = await db.transaction(async (tx) => {
    if ((await lockStatus(tx, issueId)) !== "fixed") throw new ServiceError("There is no fix waiting for your answer.");
    const added = await tx
      .insert(issueVotes)
      .values({ issueId, userId: user.id, verdict, note: note?.trim().slice(0, 500) })
      .onConflictDoNothing()
      .returning();
    if (!added.length) throw new ServiceError("You have already voted.");
    return tx.select().from(issueVotes).where(eq(issueVotes.issueId, issueId));
  });

  const decision = decideVotes(votes, issue.reporterId);
  if (decision === "confirm") {
    await move(issue, "confirm", "system", { set: { resolvedAt: new Date() } });
    await notify([...issue.supporterIds, issue.assigneeId], issueId, `Confirmed fixed: ${issue.title}`);
  } else if (decision === "reopen") {
    await reopen(issue, note);
  }
}

async function reopen(issue: LoadedIssue, note?: string, first?: (tx: Transaction) => Promise<unknown>) {
  // The deadline and escalation stay as they were: a failed fix earns no extra time.
  await move(issue, "reopen", "system", {
    first,
    set: { resolvedAt: null },
    countReopen: true,
    note: note?.trim().slice(0, 500) || "Citizens say it is not fixed",
  });
  await bestEffort(async () => {
    const officers = await officersFor(issue.departmentKey ?? undefined);
    await notify([...officers.map((o) => o.id), issue.assigneeId, ...issue.supporterIds], issue.id, `Reopened: ${issue.title}`);
  });
}

/** Called by the scheduled sweep once the reporter's time to answer is over. */
export async function settleExpiredFix(issueId: string) {
  const issue = await loadIssue(issueId);
  const votes = await db.select().from(issueVotes).where(eq(issueVotes.issueId, issueId));
  const decision = decideVotes(votes, issue.reporterId, true);
  // The reporter may be answering at this very moment: their vote must not be overridden.
  const unchanged = async (tx: Transaction) => {
    await lockStatus(tx, issueId);
    const latest = await tx.select().from(issueVotes).where(eq(issueVotes.issueId, issueId));
    if (decideVotes(latest, issue.reporterId, true) !== decision) {
      throw new ServiceError("A vote arrived while closing. The next run will settle it.");
    }
  };
  if (decision === "reopen") return reopen(issue, undefined, unchanged);
  const action = decision === "confirm" ? "confirm" : "autoClose";
  await move(issue, action, "system", {
    first: unchanged,
    set: { resolvedAt: new Date() },
    note: decision === "confirm" ? "Confirmed by supporters" : "No answer within the time limit",
  });
  const message = decision === "confirm" ? "Confirmed fixed" : "Closed without confirmation";
  await notify(issue.supporterIds, issueId, `${message}: ${issue.title}`);
}

export async function addComment(user: AppUser, issueId: string, body: string) {
  const text = withoutNul(body).trim();
  if (!text) throw new ServiceError("Write a comment first.");
  const issue = await loadIssue(issueId);
  assertDepartment(user, issue);
  // Citizens stay anonymous to each other.
  const authorName = user.role !== "citizen" ? user.name : issue.reporterId === user.id ? "Reporter" : "Citizen";
  await withinLimit(
    `comment:${user.id}`,
    MAX_COMMENTS_PER_HOUR,
    () => db.$count(comments, and(eq(comments.authorId, user.id), gte(comments.createdAt, anHourAgo()))),
    "Too many comments in the last hour. Please try again later.",
    () => db.insert(comments).values({ issueId, authorId: user.id, authorName, authorRole: user.role, body: text.slice(0, 1000) }),
  );
  const interested = [issue.reporterId, issue.assigneeId].filter((id) => id !== user.id);
  await notify(interested, issueId, `New comment on: ${issue.title}`);
}
