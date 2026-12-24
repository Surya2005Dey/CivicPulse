import { describe, expect, it } from "vitest";
import { canTransition, decideVotes, dueDate, priorityScore } from "@/lib/workflow";

describe("who may move an issue", () => {
  it("lets officers verify a submitted issue, but not citizens or workers", () => {
    expect(canTransition("verify", "submitted", "officer")).toBe(true);
    expect(canTransition("verify", "submitted", "citizen")).toBe(false);
    expect(canTransition("verify", "submitted", "worker")).toBe(false);
  });

  it("never lets a person confirm their own fix directly", () => {
    for (const role of ["citizen", "officer", "worker", "admin"] as const) {
      expect(canTransition("confirm", "fixed", role)).toBe(false);
    }
  });

  it("does not allow skipping steps", () => {
    expect(canTransition("markFixed", "assigned", "worker")).toBe(false);
    expect(canTransition("assign", "submitted", "officer")).toBe(false);
  });
});

describe("votes", () => {
  it("lets the reporter decide alone", () => {
    expect(decideVotes([{ userId: "r", verdict: "fixed" }], "r")).toBe("confirm");
    expect(decideVotes([{ userId: "r", verdict: "not_fixed" }], "r")).toBe("reopen");
  });

  it("ignores supporters while the reporter still has time to answer", () => {
    const votes = [{ userId: "a", verdict: "fixed" as const }, { userId: "b", verdict: "fixed" as const }];
    expect(decideVotes(votes, "r")).toBeNull();
  });

  it("needs two supporters to confirm once the reporter's time is over", () => {
    expect(decideVotes([{ userId: "a", verdict: "fixed" }], "r", true)).toBeNull();
    expect(decideVotes([{ userId: "a", verdict: "fixed" }, { userId: "b", verdict: "fixed" }], "r", true)).toBe("confirm");
    expect(decideVotes([{ userId: "a", verdict: "not_fixed" }], "r", true)).toBe("reopen");
  });
});

describe("deadlines and ranking", () => {
  it("gives urgent issues a quarter of the time", () => {
    const start = new Date("2026-01-01T00:00:00Z");
    expect(dueDate(start, 72, "urgent").toISOString()).toBe("2026-01-01T18:00:00.000Z");
  });

  it("ranks more affected people and overdue issues higher", () => {
    const base = { priority: "medium" as const, supporterCount: 1, ageHours: 0, overdue: false };
    expect(priorityScore({ ...base, supporterCount: 5 })).toBeGreaterThan(priorityScore(base));
    expect(priorityScore({ ...base, overdue: true })).toBeGreaterThan(priorityScore(base));
  });
});
