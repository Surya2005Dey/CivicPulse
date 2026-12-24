// Scoping and filtering shared by the officer queue and map.
import {
  CATEGORIES,
  OPEN_STATUSES,
  PRIORITIES,
  STATUSES,
  type Category,
  type Priority,
  type Status,
} from "@/lib/constants";
import { listIssues, type IssueSummary } from "@/lib/queries";
import type { AppUser } from "@/lib/users";

/** "active" is everything still waiting on someone: open work plus fixes awaiting proof. */
export type StatusFilter = "active" | "all" | "needs_assignment" | Status;

export type Filters = {
  status: StatusFilter;
  category?: Category;
  priority?: Priority;
  overdue: boolean;
};

export type SearchParams = Promise<{ [key: string]: string | string[] | undefined }>;

const ACTIVE: Status[] = [...OPEN_STATUSES, "fixed"];
const NEEDS_ASSIGNMENT: Status[] = ["verified", "reopened"];
const LIMIT = 1000;

const oneOf = <T extends string>(list: readonly T[], value: unknown) => list.find((item) => item === value);

export function parseFilters(params: Awaited<SearchParams>): Filters {
  return {
    status: oneOf<StatusFilter>(["all", "needs_assignment", ...STATUSES], params.status) ?? "active",
    category: oneOf(CATEGORIES, params.category),
    priority: oneOf(PRIORITIES, params.priority),
    overdue: params.overdue === "1",
  };
}

/** An officer with a department sees only that one. Admins see everything. */
export function departmentScope(user: AppUser) {
  return user.role === "officer" ? user.departmentKey : undefined;
}

function statusesFor({ status, overdue }: Filters): Status[] | undefined {
  const chosen =
    status === "active" ? ACTIVE
    : status === "all" ? undefined
    : status === "needs_assignment" ? NEEDS_ASSIGNMENT
    : [status];
  // Only open issues can be overdue.
  return overdue ? (chosen ?? [...STATUSES]).filter((s) => OPEN_STATUSES.includes(s)) : chosen;
}

/** Issues in the user's scope that match the filters, most pressing first. */
export async function filteredIssues(user: AppUser, filters: Filters): Promise<IssueSummary[]> {
  const issues = await listIssues(
    {
      departmentKey: departmentScope(user),
      statuses: statusesFor(filters),
      category: filters.category,
      priority: filters.priority,
    },
    LIMIT,
  );
  return issues.filter((issue) => !filters.overdue || issue.overdue).sort((a, b) => b.score - a.score);
}

/** Headline numbers for the whole scope, whatever filters are chosen. */
export async function queueCounts(user: AppUser) {
  const issues = await listIssues({ departmentKey: departmentScope(user), statuses: ACTIVE }, LIMIT);
  const count = (test: (issue: IssueSummary) => boolean) => issues.filter(test).length;
  return {
    verification: count((i) => i.status === "submitted"),
    assignment: count((i) => NEEDS_ASSIGNMENT.includes(i.status)),
    proof: count((i) => i.status === "fixed"),
    overdue: count((i) => i.overdue),
  };
}
