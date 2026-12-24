// Read side. Everything returned here is a plain object that can be passed to client components.
import { and, asc, between, desc, eq, inArray, like, type SQL } from "drizzle-orm";
import { DUPLICATE_RADIUS_METERS, OPEN_STATUSES, type Category, type Priority, type Status } from "./constants";
import { db } from "./db";
import { distanceMeters } from "./geo";
import { areas, issueSupporters, issues, media, reports } from "./schema";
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

/** Load these with every issue that is turned into a summary. */
export const WITH_SUPPORTERS = {
  supporters: { columns: { userId: true as const }, orderBy: [asc(issueSupporters.createdAt)] },
};

type IssueRow = typeof issues.$inferSelect & { supporters: { userId: string }[] };

export function toSummary(row: IssueRow): IssueSummary {
  const overdue = OPEN_STATUSES.includes(row.status) && row.dueAt.getTime() < Date.now();
  return {
    id: row.id,
    title: row.title,
    category: row.category,
    priority: row.priority,
    status: row.status,
    lat: row.lat,
    lng: row.lng,
    address: row.address || undefined,
    departmentKey: row.departmentKey || undefined,
    supporterCount: row.supporters.length,
    assigneeName: row.assigneeName || undefined,
    reopenCount: row.reopenCount,
    escalationLevel: row.escalationLevel,
    isRepeat: Boolean(row.repeatOfId),
    createdAt: row.createdAt.toISOString(),
    dueAt: row.dueAt.toISOString(),
    overdue,
    score: priorityScore({
      priority: row.priority,
      supporterCount: row.supporters.length,
      ageHours: (Date.now() - row.createdAt.getTime()) / 3600_000,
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
  const rows = await db.query.issues.findMany({
    where: (t) =>
      and(
        filter.statuses ? inArray(t.status, filter.statuses) : undefined,
        filter.category ? eq(t.category, filter.category) : undefined,
        filter.priority ? eq(t.priority, filter.priority) : undefined,
        filter.departmentKey ? eq(t.departmentKey, filter.departmentKey) : undefined,
        filter.assigneeId ? eq(t.assigneeId, filter.assigneeId) : undefined,
        filter.supporterId
          ? inArray(
              t.id,
              db.select({ id: issueSupporters.issueId }).from(issueSupporters).where(eq(issueSupporters.userId, filter.supporterId)),
            )
          : undefined,
      ),
    with: WITH_SUPPORTERS,
    orderBy: (t) => desc(t.createdAt),
    limit,
  });
  return rows.map(toSummary);
}

/**
 * Issues within the duplicate radius of a point, nearest first. A square is cut out by
 * the database, then the exact circle is measured here.
 */
export async function issuesNear(at: { lat: number; lng: number }, ...conditions: SQL[]) {
  const latSpan = DUPLICATE_RADIUS_METERS / 111_000;
  const lngSpan = latSpan / Math.max(Math.cos((at.lat * Math.PI) / 180), 0.01);
  const rows = await db.query.issues.findMany({
    where: and(
      between(issues.lat, at.lat - latSpan, at.lat + latSpan),
      between(issues.lng, at.lng - lngSpan, at.lng + lngSpan),
      ...conditions,
    ),
    with: WITH_SUPPORTERS,
    limit: 200,
  });
  return rows
    .map((row) => ({ row, distance: distanceMeters(at, row) }))
    .filter((found) => found.distance <= DUPLICATE_RADIUS_METERS)
    .sort((a, b) => a.distance - b.distance)
    .map((found) => found.row);
}

export async function getIssue(id: string): Promise<IssueDetail | null> {
  const row = await db.query.issues.findFirst({
    where: (t) => eq(t.id, id),
    with: {
      ...WITH_SUPPORTERS,
      votes: { orderBy: (t, { asc }) => asc(t.at) },
      history: { orderBy: (t, { asc }) => asc(t.id) },
    },
  });
  if (!row) return null;
  return {
    ...toSummary(row),
    description: row.description,
    reporterId: row.reporterId,
    supporterIds: row.supporters.map((supporter) => supporter.userId),
    voterIds: row.voterIds,
    assigneeId: row.assigneeId ?? undefined,
    mediaId: row.mediaId ?? undefined,
    fixMediaId: row.fixMediaId ?? undefined,
    fixNote: row.fixNote || undefined,
    fixDistanceMeters: row.fixDistanceMeters ?? undefined,
    fixedAt: row.fixedAt?.toISOString(),
    resolvedAt: row.resolvedAt?.toISOString(),
    duplicateOfId: row.duplicateOfId ?? undefined,
    repeatOfId: row.repeatOfId ?? undefined,
    votes: row.votes.map((v) => ({ userId: v.userId, verdict: v.verdict, note: v.note || undefined, at: v.at.toISOString() })),
    history: row.history.map((h) => ({
      action: h.action,
      from: h.from || undefined,
      to: h.to,
      actorName: h.actorName || undefined,
      actorRole: h.actorRole || undefined,
      note: h.note || undefined,
      at: h.at.toISOString(),
    })),
  };
}

export type AreaSummary = { id: string; key: string; name: string; lat: number; lng: number; radiusMeters: number };

export async function listAreas(): Promise<AreaSummary[]> {
  return db
    .select({ id: areas.id, key: areas.key, name: areas.name, lat: areas.lat, lng: areas.lng, radiusMeters: areas.radiusMeters })
    .from(areas)
    .orderBy(asc(areas.name));
}

export async function videoIds(ids: (string | undefined)[]): Promise<Set<string>> {
  const wanted = ids.filter((id): id is string => Boolean(id));
  if (!wanted.length) return new Set();
  const rows = await db
    .select({ id: media.id })
    .from(media)
    .where(and(inArray(media.id, wanted), like(media.contentType, "video/%")));
  return new Set(rows.map((row) => row.id));
}

/** What other affected people added. Deliberately carries no user ids or names. */
export async function extraReports(issue: IssueDetail) {
  const rows = await db.select().from(reports).where(eq(reports.issueId, issue.id)).orderBy(asc(reports.createdAt)).limit(50);
  return rows
    .filter((r) => !(r.reporterId === issue.reporterId && r.description === issue.description))
    .filter((r) => r.description || r.mediaId)
    .map((r) => ({
      id: r.id,
      description: r.description || undefined,
      mediaId: r.mediaId ?? undefined,
      createdAt: r.createdAt.toISOString(),
    }));
}
