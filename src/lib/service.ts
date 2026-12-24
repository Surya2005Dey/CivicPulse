// The only place that changes issues. Every change checks who is asking and writes history.
import mongoose from "mongoose";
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
import { connectDb } from "./db";
import { ServiceError } from "./errors";
import { distanceMeters } from "./geo";
import { withinLimit } from "./limits";
import { Comment, Department, Issue, Media, Report } from "./models";
import { notify } from "./notify";
import { listAreas, toSummary, type AreaSummary, type IssueSummary } from "./queries";
import { getUserById, listUsers, officersFor, type AppUser } from "./users";
import { RULES, canTransition, decideVotes, dueDate, type Action } from "./workflow";

/* eslint-disable @typescript-eslint/no-explicit-any */

export const coordinate = (min: number, max: number) =>
  z.string().trim().min(1, "Set the location first.").pipe(z.coerce.number<string>().min(min).max(max));

export const reportSchema = z.object({
  title: z.string().trim().min(5, "Title needs at least 5 characters.").max(120),
  description: z.string().trim().min(10, "Description needs at least 10 characters.").max(2000),
  category: z.enum(CATEGORIES),
  priority: z.enum(PRIORITIES),
  lat: coordinate(-90, 90),
  lng: coordinate(-180, 180),
  address: z.string().trim().max(200).optional(),
});
export type ReportInput = z.infer<typeof reportSchema>;

const point = (lat: number, lng: number) => ({ type: "Point" as const, coordinates: [lng, lat] });

function oid(id: string) {
  if (!mongoose.isValidObjectId(id)) throw new ServiceError("Issue not found.");
  return id;
}

async function loadIssue(id: string) {
  await connectDb();
  const issue: any = await Issue.findById(oid(id)).lean();
  if (!issue) throw new ServiceError("Issue not found.");
  return issue;
}

async function departmentFor(category: Category) {
  const department: any = await Department.findOne({ categories: category }).lean();
  return { key: department?.key as string | undefined, slaHours: (department?.slaHours as number) ?? DEFAULT_SLA_HOURS };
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
  const issues: any[] = await Issue.find(filter).select("location areaKey").lean();
  const changes = issues.flatMap((issue) => {
    const [lng, lat] = issue.location.coordinates;
    const areaKey = pickArea(areas, { lat, lng });
    if ((issue.areaKey ?? undefined) === areaKey) return [];
    const update = areaKey ? { $set: { areaKey } } : { $unset: { areaKey: 1 as const } };
    // timestamps off: moving a boundary is not activity on the issue.
    return [{ updateOne: { filter: { _id: issue._id }, update, timestamps: false } }];
  });
  if (changes.length) await Issue.bulkWrite(changes);
  return changes.length;
}

async function requireOwnMedia(mediaId: string, ownerId: string) {
  const ok = mongoose.isValidObjectId(mediaId) && (await Media.exists({ _id: mediaId, ownerId }));
  if (!ok) throw new ServiceError("Upload the photo again.");
}

/** Open issues of the same category close to this point. */
export async function findSimilar(lat: number, lng: number, category: Category): Promise<IssueSummary[]> {
  await connectDb();
  const docs = await Issue.find({
    category,
    status: { $in: OPEN_STATUSES },
    location: { $near: { $geometry: point(lat, lng), $maxDistance: DUPLICATE_RADIUS_METERS } },
  })
    .limit(5)
    .lean();
  return docs.map(toSummary);
}

const TOO_MANY_REPORTS = "You have filed many reports in the last hour. Please try again later.";
const anHourAgo = () => new Date(Date.now() - 3600_000);
const reportsThisHour = (userId: string) => Issue.countDocuments({ reporterId: userId, createdAt: { $gte: anHourAgo() } });

// The assert* checks also run before a file is stored, so refused requests leave nothing behind.
export async function assertCanReport(user: AppUser) {
  await connectDb();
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
  await connectDb();
  await Media.deleteOne({ _id: mediaId, ownerId });
}

export function createIssue(user: AppUser, input: ReportInput, mediaId?: string): Promise<string> {
  return withinLimit(`report:${user.id}`, MAX_REPORTS_PER_HOUR, () => reportsThisHour(user.id), TOO_MANY_REPORTS, () =>
    saveIssue(user, input, mediaId),
  );
}

async function saveIssue(user: AppUser, input: ReportInput, mediaId?: string): Promise<string> {
  if (mediaId) await requireOwnMedia(mediaId, user.id);
  const location = point(input.lat, input.lng);
  const department = await departmentFor(input.category);
  const since = new Date(Date.now() - REPEAT_WINDOW_DAYS * 86400_000);
  const earlier: any = await Issue.findOne({
    category: input.category,
    status: { $in: ["confirmed", "closed_unconfirmed"] },
    resolvedAt: { $gte: since },
    location: { $near: { $geometry: location, $maxDistance: DUPLICATE_RADIUS_METERS } },
  }).lean();

  const now = new Date();
  const issue = await Issue.create({
    title: input.title,
    description: input.description,
    category: input.category,
    priority: input.priority,
    location,
    address: input.address,
    departmentKey: department.key,
    areaKey: pickArea(await listAreas(), input),
    reporterId: user.id,
    supporterIds: [user.id],
    mediaId,
    dueAt: dueDate(now, department.slaHours, input.priority),
    repeatOfId: earlier ? String(earlier._id) : undefined,
    history: [{ action: "submit", to: "submitted", actorId: user.id, actorName: "Citizen", actorRole: user.role, at: now }],
  });
  const id = String(issue._id);
  await Report.create({ issueId: id, reporterId: user.id, description: input.description, mediaId, location });

  const officers = await officersFor(department.key);
  // Without a department, only city-wide officers would hear of it, so tell the admins too.
  const admins = department.key ? [] : await listUsers({ role: "admin" });
  await notify([...officers, ...admins].map((u) => u.id), id, `New report: ${input.title}`);
  return id;
}

/** "I have this problem too": adds to an existing issue instead of creating a new one. */
export async function supportIssue(user: AppUser, issueId: string, description?: string, mediaId?: string) {
  const issue = await loadIssue(issueId);
  if (mediaId) await requireOwnMedia(mediaId, user.id);
  const updated = await Issue.updateOne(
    { _id: issue._id, status: { $in: OPEN_STATUSES }, supporterIds: { $ne: user.id } },
    { $addToSet: { supporterIds: user.id } },
  );
  if (updated.modifiedCount === 0) throw new ServiceError("You already support this issue, or it is no longer open.");
  await Report.create({
    issueId,
    reporterId: user.id,
    description: description?.trim().slice(0, 2000),
    mediaId,
    location: issue.location,
  });
}

function assertDepartment(user: AppUser, issue: any) {
  if (user.role === "officer" && user.departmentKey && issue.departmentKey !== user.departmentKey) {
    throw new ServiceError("This issue belongs to another department.");
  }
}

/**
 * Applies one transition. The filter includes the old status, so two people
 * acting at the same moment cannot both succeed.
 */
async function move(
  issue: any,
  action: Action,
  actor: AppUser | "system",
  options: { set?: Record<string, unknown>; inc?: Record<string, number>; note?: string; match?: Record<string, unknown> } = {},
) {
  const role = actor === "system" ? "system" : actor.role;
  const from = issue.status as Status;
  if (!canTransition(action, from, role)) {
    throw new ServiceError(`Not allowed while the issue is "${STATUS_LABELS[from]}".`);
  }
  const to = RULES[action].to;
  const actorName = actor === "system" ? "System" : actor.role === "citizen" ? "Citizen" : actor.name;
  const update: Record<string, unknown> = {
    $set: { status: to, ...options.set },
    $push: {
      history: { action, from, to, actorId: actor === "system" ? undefined : actor.id, actorName, actorRole: role, note: options.note, at: new Date() },
    },
  };
  if (options.inc) update.$inc = options.inc;
  const result = await Issue.updateOne({ _id: issue._id, status: from, ...options.match }, update);
  if (result.modifiedCount === 0) throw new ServiceError("The issue changed while you were working. Refresh and try again.");
  return to;
}

export async function verifyIssue(user: AppUser, issueId: string) {
  const issue = await loadIssue(issueId);
  assertDepartment(user, issue);
  await move(issue, "verify", user);
  await notify(issue.supporterIds, issueId, `Verified: ${issue.title}`);
}

export async function rejectIssue(user: AppUser, issueId: string, note: string) {
  if (!note.trim()) throw new ServiceError("Give a reason for rejecting.");
  const issue = await loadIssue(issueId);
  assertDepartment(user, issue);
  await move(issue, "reject", user, { note: note.trim().slice(0, 500) });
  await notify(issue.supporterIds, issueId, `Rejected: ${issue.title}. Reason: ${note.trim().slice(0, 200)}`);
}

export async function assignIssue(user: AppUser, issueId: string, workerId: string) {
  const issue = await loadIssue(issueId);
  assertDepartment(user, issue);
  const worker = await getUserById(workerId);
  if (!worker || worker.role !== "worker") throw new ServiceError("Choose a field worker.");
  if (worker.departmentKey && issue.departmentKey && worker.departmentKey !== issue.departmentKey) {
    throw new ServiceError("That worker is in another department.");
  }
  await move(issue, "assign", user, { set: { assigneeId: worker.id, assigneeName: worker.name }, note: `Assigned to ${worker.name}` });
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
  const [lng, lat] = issue.location.coordinates;
  const [targetLng, targetLat] = target.location.coordinates;
  const apart = distanceMeters({ lat, lng }, { lat: targetLat, lng: targetLng });
  if (target.category !== issue.category || apart > DUPLICATE_RADIUS_METERS) {
    throw new ServiceError("Only a nearby issue of the same category can be a duplicate.");
  }
  await move(issue, "markDuplicate", user, { set: { duplicateOfId: targetIssueId }, note: `Merged into "${target.title}"` });
  await Issue.updateOne({ _id: target._id }, { $addToSet: { supporterIds: { $each: issue.supporterIds } } });
  await Report.updateMany({ issueId }, { $set: { issueId: targetIssueId } });
  await notify(issue.supporterIds, targetIssueId, `Your report was merged with: ${target.title}`);
}

function assertAssignee(user: AppUser, issue: any) {
  if (user.role !== "worker" || issue.assigneeId !== user.id) throw new ServiceError("This task is not assigned to you.");
}

export async function startWork(user: AppUser, issueId: string) {
  const issue = await loadIssue(issueId);
  assertAssignee(user, issue);
  await move(issue, "start", user, { match: { assigneeId: user.id } });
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
    const [lng, lat] = issue.location.coordinates;
    distance = Math.round(distanceMeters({ lat, lng }, { lat: input.lat!, lng: input.lng! }));
  }
  const where = distance === undefined ? "Location not shared" : `Photo sent from ${distance} m away`;
  await move(issue, "markFixed", user, {
    match: { assigneeId: user.id },
    set: {
      fixMediaId: input.mediaId,
      fixNote: input.note?.trim().slice(0, 500),
      fixDistanceMeters: distance ?? null,
      fixedAt: new Date(),
      votes: [],
      voterIds: issue.supporterIds,
    },
    note: where,
  });
  await notify(issue.supporterIds, issueId, `Marked fixed: ${issue.title}. Please confirm within ${CONFIRM_WINDOW_HOURS} hours.`);
}

export async function voteOnFix(user: AppUser, issueId: string, verdict: "fixed" | "not_fixed", note?: string) {
  const issue = await loadIssue(issueId);
  const isReporter = issue.reporterId === user.id;

  // The reporter may still reopen for a few days after the issue closed without an answer.
  if (issue.status === "closed_unconfirmed") {
    const age = Date.now() - new Date(issue.resolvedAt).getTime();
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
  const updated: any = await Issue.findOneAndUpdate(
    { _id: issue._id, status: "fixed", "votes.userId": { $ne: user.id } },
    { $push: { votes: { userId: user.id, verdict, note: note?.trim().slice(0, 500), at: new Date() } } },
    { returnDocument: "after" },
  ).lean();
  if (!updated) throw new ServiceError("You have already voted.");

  const decision = decideVotes(updated.votes, updated.reporterId);
  if (decision === "confirm") {
    await move(updated, "confirm", "system", { set: { resolvedAt: new Date() } });
    await notify([...updated.supporterIds, updated.assigneeId], issueId, `Confirmed fixed: ${updated.title}`);
  } else if (decision === "reopen") {
    await reopen(updated, note);
  }
}

async function reopen(issue: any, note?: string) {
  // The deadline and escalation stay as they were: a failed fix earns no extra time.
  await move(issue, "reopen", "system", {
    set: { resolvedAt: null },
    inc: { reopenCount: 1 },
    note: note?.trim().slice(0, 500) || "Citizens say it is not fixed",
  });
  const officers = await officersFor(issue.departmentKey);
  await notify([...officers.map((o) => o.id), issue.assigneeId, ...issue.supporterIds], String(issue._id), `Reopened: ${issue.title}`);
}

/** Called by the scheduled sweep once the reporter's time to answer is over. */
export async function settleExpiredFix(issueId: string) {
  const issue = await loadIssue(issueId);
  const decision = decideVotes(issue.votes, issue.reporterId, true);
  if (decision === "reopen") return reopen(issue);
  const action = decision === "confirm" ? "confirm" : "autoClose";
  await move(issue, action, "system", {
    set: { resolvedAt: new Date() },
    note: decision === "confirm" ? "Confirmed by supporters" : "No answer within the time limit",
  });
  const message = decision === "confirm" ? "Confirmed fixed" : "Closed without confirmation";
  await notify(issue.supporterIds, issueId, `${message}: ${issue.title}`);
}

export async function addComment(user: AppUser, issueId: string, body: string) {
  const text = body.trim();
  if (!text) throw new ServiceError("Write a comment first.");
  const issue = await loadIssue(issueId);
  assertDepartment(user, issue);
  // Citizens stay anonymous to each other.
  const authorName = user.role !== "citizen" ? user.name : issue.reporterId === user.id ? "Reporter" : "Citizen";
  await withinLimit(
    `comment:${user.id}`,
    MAX_COMMENTS_PER_HOUR,
    () => Comment.countDocuments({ authorId: user.id, createdAt: { $gte: anHourAgo() } }),
    "Too many comments in the last hour. Please try again later.",
    () => Comment.create({ issueId, authorId: user.id, authorName, authorRole: user.role, body: text.slice(0, 1000) }),
  );
  const interested = [issue.reporterId, issue.assigneeId].filter((id) => id !== user.id);
  await notify(interested, issueId, `New comment on: ${issue.title}`);
}
