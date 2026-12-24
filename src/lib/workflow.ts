// Pure rules for who may move an issue where. No database code here, so it is easy to test.
import {
  PRIORITY_SLA_FACTOR,
  SUPPORTER_VOTES_NEEDED,
  type Priority,
  type Role,
  type Status,
} from "./constants";

export type Action =
  | "verify"
  | "reject"
  | "assign"
  | "start"
  | "markFixed"
  | "confirm"
  | "reopen"
  | "autoClose"
  | "markDuplicate";

type Rule = { from: Status[]; to: Status; roles: (Role | "system")[] };

// "confirm" and "reopen" are reached through citizen votes (see decideVotes), never chosen directly.
export const RULES: Record<Action, Rule> = {
  verify: { from: ["submitted"], to: "verified", roles: ["officer", "admin"] },
  reject: { from: ["submitted", "verified"], to: "rejected", roles: ["officer", "admin"] },
  assign: { from: ["verified", "assigned", "in_progress", "reopened"], to: "assigned", roles: ["officer", "admin"] },
  start: { from: ["assigned"], to: "in_progress", roles: ["worker"] },
  markFixed: { from: ["in_progress"], to: "fixed", roles: ["worker"] },
  confirm: { from: ["fixed"], to: "confirmed", roles: ["system"] },
  reopen: { from: ["fixed", "closed_unconfirmed"], to: "reopened", roles: ["system"] },
  autoClose: { from: ["fixed"], to: "closed_unconfirmed", roles: ["system"] },
  markDuplicate: { from: ["submitted", "verified"], to: "duplicate", roles: ["officer", "admin"] },
};

export function canTransition(action: Action, status: Status, role: Role | "system"): boolean {
  const rule = RULES[action];
  return rule.from.includes(status) && rule.roles.includes(role);
}

export type Vote = { userId: string; verdict: "fixed" | "not_fixed" };

/**
 * The original reporter decides alone. Supporters are only counted once the
 * reporter's time to answer is over, so nobody can close the issue ahead of them.
 */
export function decideVotes(votes: Vote[], reporterId: string, windowOver = false): "confirm" | "reopen" | null {
  const reporterVote = votes.find((v) => v.userId === reporterId);
  if (reporterVote) return reporterVote.verdict === "fixed" ? "confirm" : "reopen";
  if (!windowOver) return null;
  const no = votes.filter((v) => v.verdict === "not_fixed").length;
  const yes = votes.filter((v) => v.verdict === "fixed").length;
  if (no > yes) return "reopen"; // a doubtful fix should be checked again
  if (yes >= SUPPORTER_VOTES_NEEDED && yes > no) return "confirm";
  return null;
}

export function dueDate(from: Date, slaHours: number, priority: Priority): Date {
  return new Date(from.getTime() + slaHours * PRIORITY_SLA_FACTOR[priority] * 3600_000);
}

const PRIORITY_POINTS: Record<Priority, number> = { low: 10, medium: 25, high: 50, urgent: 80 };

/** Transparent ranking: severity + people affected + age + being overdue. */
export function priorityScore(input: {
  priority: Priority;
  supporterCount: number;
  ageHours: number;
  overdue: boolean;
}): number {
  return (
    PRIORITY_POINTS[input.priority] +
    Math.min(input.supporterCount, 20) * 5 +
    Math.min(Math.floor(input.ageHours / 24), 30) +
    (input.overdue ? 20 : 0)
  );
}
