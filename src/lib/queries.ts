// Read side. Everything returned here is a plain object that can be passed to client components.
import mongoose from "mongoose";
import { OPEN_STATUSES, type Category, type Priority, type Status } from "./constants";
import { connectDb } from "./db";
import { Area, Issue, Media, Report } from "./models";
import { priorityScore } from "./workflow";

export type IssueSummary = {
  id: string;
  title: string;
  category: Category;
  priority: Priority;
  status: Status;
  lat: number;
  lng: number;
  address?: string;
  departmentKey?: string;
  supporterCount: number;
  assigneeName?: string;
  reopenCount: number;
  escalationLevel: number;
  isRepeat: boolean;
  createdAt: string;
  dueAt: string;
  overdue: boolean;
  score: number;
};

export type IssueDetail = IssueSummary & {
  description: string;
  reporterId: string;
  supporterIds: string[];
  voterIds: string[];
  assigneeId?: string;
  mediaId?: string;
  fixMediaId?: string;
  fixNote?: string;
  fixDistanceMeters?: number;
  fixedAt?: string;
  resolvedAt?: string;
  duplicateOfId?: string;
  repeatOfId?: string;
  votes: { userId: string; verdict: "fixed" | "not_fixed"; note?: string; at: string }[];
  history: { action: string; from?: string; to: string; actorName?: string; actorRole?: string; note?: string; at: string }[];
};

/* eslint-disable @typescript-eslint/no-explicit-any */
export function toSummary(doc: any): IssueSummary {
  const createdAt = new Date(doc.createdAt);
  const dueAt = new Date(doc.dueAt);
  const overdue = OPEN_STATUSES.includes(doc.status) && dueAt.getTime() < Date.now();
  return {
    id: String(doc._id),
    title: doc.title,
    category: doc.category,
    priority: doc.priority,
    status: doc.status,
    lng: doc.location.coordinates[0],
    lat: doc.location.coordinates[1],
    address: doc.address || undefined,
    departmentKey: doc.departmentKey || undefined,
    supporterCount: doc.supporterIds?.length ?? 1,
    assigneeName: doc.assigneeName || undefined,
    reopenCount: doc.reopenCount ?? 0,
    escalationLevel: doc.escalationLevel ?? 0,
    isRepeat: Boolean(doc.repeatOfId),
    createdAt: createdAt.toISOString(),
    dueAt: dueAt.toISOString(),
    overdue,
    score: priorityScore({
      priority: doc.priority,
      supporterCount: doc.supporterIds?.length ?? 1,
      ageHours: (Date.now() - createdAt.getTime()) / 3600_000,
      overdue,
    }),
  };
}

export type IssueFilter = {
  statuses?: Status[];
  category?: Category;
  priority?: Priority;
  departmentKey?: string;
  assigneeId?: string;
  supporterId?: string;
};

export async function listIssues(filter: IssueFilter = {}, limit = 200): Promise<IssueSummary[]> {
  await connectDb();
  const query: Record<string, unknown> = {};
  if (filter.statuses) query.status = { $in: filter.statuses };
  if (filter.category) query.category = filter.category;
  if (filter.priority) query.priority = filter.priority;
  if (filter.departmentKey) query.departmentKey = filter.departmentKey;
  if (filter.assigneeId) query.assigneeId = filter.assigneeId;
  if (filter.supporterId) query.supporterIds = filter.supporterId;
  const docs = await Issue.find(query).sort({ createdAt: -1 }).limit(limit).lean();
  return docs.map(toSummary);
}

export async function getIssue(id: string): Promise<IssueDetail | null> {
  if (!mongoose.isValidObjectId(id)) return null;
  await connectDb();
  const doc: any = await Issue.findById(id).lean();
  if (!doc) return null;
  const iso = (d: unknown) => (d ? new Date(d as Date).toISOString() : undefined);
  return {
    ...toSummary(doc),
    description: doc.description,
    reporterId: doc.reporterId,
    supporterIds: doc.supporterIds ?? [],
    voterIds: doc.voterIds ?? [],
    assigneeId: doc.assigneeId || undefined,
    mediaId: doc.mediaId || undefined,
    fixMediaId: doc.fixMediaId || undefined,
    fixNote: doc.fixNote || undefined,
    fixDistanceMeters: doc.fixDistanceMeters ?? undefined,
    fixedAt: iso(doc.fixedAt),
    resolvedAt: iso(doc.resolvedAt),
    duplicateOfId: doc.duplicateOfId || undefined,
    repeatOfId: doc.repeatOfId || undefined,
    votes: (doc.votes ?? []).map((v: any) => ({ userId: v.userId, verdict: v.verdict, note: v.note || undefined, at: iso(v.at)! })),
    history: (doc.history ?? []).map((h: any) => ({
      action: h.action,
      from: h.from || undefined,
      to: h.to,
      actorName: h.actorName || undefined,
      actorRole: h.actorRole || undefined,
      note: h.note || undefined,
      at: iso(h.at)!,
    })),
  };
}

export type AreaSummary = { id: string; key: string; name: string; lat: number; lng: number; radiusMeters: number };

export async function listAreas(): Promise<AreaSummary[]> {
  await connectDb();
  const docs: any[] = await Area.find().sort({ name: 1 }).lean();
  return docs.map((d) => ({
    id: String(d._id),
    key: d.key,
    name: d.name,
    lat: d.center.coordinates[1],
    lng: d.center.coordinates[0],
    radiusMeters: d.radiusMeters,
  }));
}

export async function videoIds(ids: (string | undefined)[]): Promise<Set<string>> {
  await connectDb();
  const wanted = ids.filter((id): id is string => Boolean(id) && mongoose.isValidObjectId(id));
  const docs: any[] = await Media.find({ _id: { $in: wanted }, contentType: /^video\// }).select("_id").lean();
  return new Set(docs.map((d) => String(d._id)));
}

/** What other affected people added. Deliberately carries no user ids or names. */
export async function extraReports(issue: IssueDetail) {
  await connectDb();
  const docs: any[] = await Report.find({ issueId: issue.id }).sort({ createdAt: 1 }).limit(50).lean();
  return docs
    .filter((r) => !(r.reporterId === issue.reporterId && r.description === issue.description))
    .filter((r) => r.description || r.mediaId)
    .map((r) => ({
      id: String(r._id),
      description: (r.description as string) || undefined,
      mediaId: (r.mediaId as string) || undefined,
      createdAt: new Date(r.createdAt).toISOString(),
    }));
}
