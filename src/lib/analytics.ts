// Read side for dashboards and the public scorecard. Rejected and merged issues are left out everywhere.
// Only "confirmed" counts as a fix. "closed_unconfirmed" is always reported separately.
import { and, asc, desc, eq, notInArray } from "drizzle-orm";
import { CATEGORIES, OPEN_STATUSES, type Category, type Status } from "./constants";
import { db } from "./db";
import { areas as areaTable, departments as departmentTable, issues } from "./schema";

export type Metrics = {
  total: number;
  /** Still needs work. */
  open: number;
  /** Open and past the due date. */
  overdue: number;
  /** Claimed fixed, citizens have not answered yet. */
  awaitingConfirmation: number;
  /** open + awaitingConfirmation */
  pending: number;
  confirmed: number;
  unconfirmed: number;
  /** confirmed / (confirmed + unconfirmed). Null when nothing has closed. */
  confirmedRate: number | null;
  /** Issues reopened at least once / issues where a fix was ever claimed. */
  reopenRate: number | null;
  /** Report to confirmed fix, in hours. Confirmed issues only. */
  averageHours: number | null;
  medianHours: number | null;
};

export type DepartmentMetrics = Metrics & { name: string };
export type AreaMetrics = Metrics & { name: string };

export type Hotspot = {
  lat: number;
  lng: number;
  address?: string;
  total: number;
  open: number;
  categories: Category[];
};

export type RepeatProblem = {
  id: string;
  previousIssueId: string;
  title: string;
  category: Category;
  status: Status;
  address?: string;
  createdAt: string;
};

export type Analytics = {
  totals: Metrics;
  departments: (DepartmentMetrics & { key?: string })[];
  areas: (AreaMetrics & { key?: string })[];
  categories: (Metrics & { category: Category })[];
  hotspots: Hotspot[];
  repeatCount: number;
  repeats: RepeatProblem[];
};

export type Scorecard = { totals: Metrics; departments: DepartmentMetrics[]; areas: AreaMetrics[] };

type Row = {
  id: string;
  status: Status;
  category: Category;
  departmentKey: string | null;
  areaKey: string | null;
  createdAt: Date;
  dueAt: Date;
  fixedAt: Date | null;
  resolvedAt: Date | null;
  reopenCount: number;
  // Only loaded for signed-in staff. The public scorecard never reads them.
  lat?: number;
  lng?: number;
  address?: string | null;
  title?: string;
  repeatOfId?: string | null;
};

type Group = { key: string; name: string };

const METRIC_COLUMNS = {
  id: issues.id,
  status: issues.status,
  category: issues.category,
  departmentKey: issues.departmentKey,
  areaKey: issues.areaKey,
  createdAt: issues.createdAt,
  dueAt: issues.dueAt,
  fixedAt: issues.fixedAt,
  resolvedAt: issues.resolvedAt,
  reopenCount: issues.reopenCount,
};
const PLACE_COLUMNS = {
  lat: issues.lat,
  lng: issues.lng,
  address: issues.address,
  title: issues.title,
  repeatOfId: issues.repeatOfId,
};
const MAX_HOTSPOTS = 10;
const MAX_REPEATS = 20;

const ratio = (part: number, whole: number) => (whole === 0 ? null : part / whole);

function median(sorted: number[]) {
  if (sorted.length === 0) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function measure(rows: Row[], now: Date): Metrics {
  const open = rows.filter((r) => OPEN_STATUSES.includes(r.status));
  const awaitingConfirmation = rows.filter((r) => r.status === "fixed").length;
  const confirmed = rows.filter((r) => r.status === "confirmed");
  const unconfirmed = rows.filter((r) => r.status === "closed_unconfirmed").length;
  const claimed = rows.filter((r) => r.fixedAt);
  const hours = confirmed
    .filter((r) => r.resolvedAt)
    .map((r) => (r.resolvedAt!.getTime() - r.createdAt.getTime()) / 3600_000)
    .sort((a, b) => a - b);

  return {
    total: rows.length,
    open: open.length,
    overdue: open.filter((r) => r.dueAt.getTime() < now.getTime()).length,
    awaitingConfirmation,
    pending: open.length + awaitingConfirmation,
    confirmed: confirmed.length,
    unconfirmed,
    confirmedRate: ratio(confirmed.length, confirmed.length + unconfirmed),
    reopenRate: ratio(claimed.filter((r) => (r.reopenCount ?? 0) > 0).length, claimed.length),
    averageHours: ratio(hours.reduce((sum, h) => sum + h, 0), hours.length),
    medianHours: median(hours),
  };
}

async function load(columns: typeof METRIC_COLUMNS & Partial<typeof PLACE_COLUMNS>, departmentKey?: string) {
  const [rows, departments, areas] = await Promise.all([
    db
      .select(columns as typeof METRIC_COLUMNS)
      .from(issues)
      .where(
        and(
          notInArray(issues.status, ["rejected", "duplicate"]),
          departmentKey ? eq(issues.departmentKey, departmentKey) : undefined,
        ),
      )
      .orderBy(desc(issues.createdAt)),
    db
      .select({ key: departmentTable.key, name: departmentTable.name })
      .from(departmentTable)
      .where(departmentKey ? eq(departmentTable.key, departmentKey) : undefined)
      .orderBy(asc(departmentTable.name)),
    db.select({ key: areaTable.key, name: areaTable.name }).from(areaTable).orderBy(asc(areaTable.name)),
  ]);
  return { rows: rows as Row[], departments: departments as Group[], areas: areas as Group[] };
}

function breakdown(rows: Row[], groups: Group[], keyOf: (row: Row) => string | null | undefined, rest: string, now: Date) {
  const known = new Set(groups.map((g) => g.key));
  const result: (Metrics & { name: string; key?: string })[] = groups.map((g) => ({
    key: g.key,
    name: g.name,
    ...measure(rows.filter((r) => keyOf(r) === g.key), now),
  }));
  // Shown too, so that unrouted problems do not silently disappear from the figures.
  const others = rows.filter((r) => !known.has(keyOf(r) ?? ""));
  if (others.length) result.push({ name: rest, ...measure(others, now) });
  return result;
}

const byDepartment = (rows: Row[], departments: Group[], now: Date) =>
  breakdown(rows, departments, (r) => r.departmentKey, "No department", now);

/** Empty until areas are defined, so a table of nothing but "No area" is never shown. */
const byArea = (rows: Row[], areas: Group[], now: Date) =>
  areas.length ? breakdown(rows, areas, (r) => r.areaKey, "No area", now) : [];

/** Groups issues on a grid of 0.001 degrees, which is roughly 100 m. Only places with 2 or more. */
function findHotspots(rows: Row[]): Hotspot[] {
  const cells = new Map<string, Hotspot>();
  for (const row of rows) {
    const { lat, lng } = row;
    if (lat === undefined || lng === undefined) continue;
    const key = `${lat.toFixed(3)},${lng.toFixed(3)}`;
    let cell = cells.get(key);
    if (!cell) {
      cell = { lat: Number(lat.toFixed(3)), lng: Number(lng.toFixed(3)), total: 0, open: 0, categories: [] };
      cells.set(key, cell);
    }
    cell.total += 1;
    if (OPEN_STATUSES.includes(row.status)) cell.open += 1;
    cell.address ??= row.address || undefined; // rows are newest first
    if (!cell.categories.includes(row.category)) cell.categories.push(row.category);
  }
  return [...cells.values()]
    .filter((c) => c.total > 1)
    .sort((a, b) => b.total - a.total || b.open - a.open)
    .slice(0, MAX_HOTSPOTS);
}

/** Full figures for signed-in staff. Pass departmentKey to limit everything to one department. */
export async function getAnalytics(options: { departmentKey?: string; now?: Date } = {}): Promise<Analytics> {
  const now = options.now ?? new Date();
  const { rows, departments, areas } = await load({ ...METRIC_COLUMNS, ...PLACE_COLUMNS }, options.departmentKey);
  const repeats = rows.filter((r) => r.repeatOfId);
  return {
    totals: measure(rows, now),
    departments: byDepartment(rows, departments, now),
    areas: byArea(rows, areas, now),
    categories: CATEGORIES.map((category) => ({
      category,
      ...measure(rows.filter((r) => r.category === category), now),
    }))
      .filter((c) => c.total > 0)
      .sort((a, b) => b.total - a.total),
    hotspots: findHotspots(rows),
    repeatCount: repeats.length,
    repeats: repeats.slice(0, MAX_REPEATS).map((r) => ({
      id: r.id,
      previousIssueId: r.repeatOfId!,
      title: r.title ?? "",
      category: r.category,
      status: r.status,
      address: r.address || undefined,
      createdAt: r.createdAt.toISOString(),
    })),
  };
}

/** Public figures: numbers, department names and area names only. It never loads titles, places or people. */
export async function getScorecard(now = new Date()): Promise<Scorecard> {
  const data = await load(METRIC_COLUMNS);
  const departments = byDepartment(data.rows, data.departments, now);
  const areas = byArea(data.rows, data.areas, now);
  for (const row of [...departments, ...areas]) delete row.key;
  return { totals: measure(data.rows, now), departments, areas };
}

export const formatRate = (rate: number | null) => (rate === null ? "—" : `${Math.round(rate * 100)}%`);

export function formatDuration(hours: number | null) {
  if (hours === null) return "—";
  if (hours < 1) return "under 1 h";
  if (hours < 48) return `${Math.round(hours)} h`;
  return `${(hours / 24).toFixed(1)} days`;
}
