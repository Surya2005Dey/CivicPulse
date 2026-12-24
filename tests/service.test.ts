// Runs against a real local MongoDB, in its own database that is dropped afterwards.
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppUser } from "@/lib/users";

vi.hoisted(() => {
  process.env.MONGODB_URI = "mongodb://127.0.0.1:27017/civicpulse_test";
});

const { connectDb } = await import("@/lib/db");
const { Issue, Media, Notification } = await import("@/lib/models");
const service = await import("@/lib/service");
const { runSweep } = await import("@/lib/jobs");

const users: Record<string, AppUser> = {};

async function addUser(key: string, role: AppUser["role"], departmentKey?: string) {
  const _id = new mongoose.Types.ObjectId();
  await mongoose.connection.db!.collection("user").insertOne({ _id, name: key, email: `${key}@x.test`, role, departmentKey });
  users[key] = { id: String(_id), name: key, email: `${key}@x.test`, role, departmentKey };
}

const input = { title: "Deep pothole here", description: "A deep pothole on the road.", category: "pothole" as const, priority: "medium" as const, lat: 22.57, lng: 88.36 };

async function photoFor(user: AppUser) {
  const media = await Media.create({ ownerId: user.id, contentType: "image/jpeg", size: 1, data: Buffer.from([1]) });
  return String(media._id);
}

async function reachFixed() {
  const id = await service.createIssue(users.asha, input);
  await service.verifyIssue(users.officer, id);
  await service.assignIssue(users.officer, id, users.worker.id);
  await service.startWork(users.worker, id);
  await service.markFixed(users.worker, id, { mediaId: await photoFor(users.worker), lat: 22.57, lng: 88.36 });
  return id;
}

const statusOf = async (id: string) => (await Issue.findById(id))!.status;

beforeAll(async () => {
  await connectDb();
  await mongoose.connection.db!.dropDatabase();
  await Issue.syncIndexes();
  await addUser("asha", "citizen");
  await addUser("ravi", "citizen");
  await addUser("officer", "officer");
  await addUser("worker", "worker");
  await addUser("other", "worker");
  await addUser("admin", "admin");
});

beforeEach(async () => {
  await Issue.deleteMany({});
  await Notification.deleteMany({});
});

afterAll(async () => {
  await mongoose.connection.db!.dropDatabase();
  await mongoose.disconnect();
});

describe("the full path", () => {
  it("goes from report to confirmed", async () => {
    const id = await reachFixed();
    expect(await statusOf(id)).toBe("fixed");
    await service.voteOnFix(users.asha, id, "fixed");
    const issue = (await Issue.findById(id))!;
    expect(issue.status).toBe("confirmed");
    expect(issue.history.map((h) => h.action)).toEqual(["submit", "verify", "assign", "start", "markFixed", "confirm"]);
  });

  it("reopens when the reporter says it is not fixed, then can be assigned again", async () => {
    const id = await reachFixed();
    await service.voteOnFix(users.asha, id, "not_fixed", "Still broken");
    expect(await statusOf(id)).toBe("reopened");
    await service.assignIssue(users.officer, id, users.worker.id);
    expect(await statusOf(id)).toBe("assigned");
  });
});

describe("protection against misuse", () => {
  it("stops a worker who was not assigned", async () => {
    const id = await service.createIssue(users.asha, input);
    await service.verifyIssue(users.officer, id);
    await service.assignIssue(users.officer, id, users.worker.id);
    await expect(service.startWork(users.other, id)).rejects.toThrow("not assigned to you");
  });

  it("ignores votes from people who joined after the fix was claimed", async () => {
    const id = await reachFixed();
    await expect(service.voteOnFix(users.ravi, id, "fixed")).rejects.toThrow("before the fix");
    await expect(service.supportIssue(users.ravi, id)).rejects.toThrow();
  });

  it("refuses a photo uploaded by someone else", async () => {
    const id = await service.createIssue(users.asha, input);
    await service.verifyIssue(users.officer, id);
    await service.assignIssue(users.officer, id, users.worker.id);
    await service.startWork(users.worker, id);
    await expect(service.markFixed(users.worker, id, { mediaId: await photoFor(users.asha) })).rejects.toThrow("Upload the photo");
  });
});

describe("rules found by review", () => {
  it("keeps the reporter's say when supporters vote first", async () => {
    const id = await service.createIssue(users.asha, input);
    await service.supportIssue(users.ravi, id);
    await service.verifyIssue(users.officer, id);
    await service.assignIssue(users.officer, id, users.worker.id);
    await service.startWork(users.worker, id);
    await service.markFixed(users.worker, id, { mediaId: await photoFor(users.worker) });
    await service.voteOnFix(users.ravi, id, "fixed");
    expect(await statusOf(id)).toBe("fixed");
    await service.voteOnFix(users.asha, id, "not_fixed");
    expect(await statusOf(id)).toBe("reopened");
  });

  it("does not give a failed fix a new deadline", async () => {
    const id = await reachFixed();
    const before = (await Issue.findById(id))!.dueAt.getTime();
    await service.voteOnFix(users.asha, id, "not_fixed");
    expect((await Issue.findById(id))!.dueAt.getTime()).toBe(before);
  });

  it("only merges a nearby issue of the same category", async () => {
    const first = await service.createIssue(users.asha, input);
    const far = await service.createIssue(users.ravi, { ...input, lat: 23 });
    await expect(service.markDuplicate(users.officer, far, first)).rejects.toThrow("nearby");
  });

  it("lets an officer reassign work already in progress", async () => {
    const id = await service.createIssue(users.asha, input);
    await service.verifyIssue(users.officer, id);
    await service.assignIssue(users.officer, id, users.worker.id);
    await service.startWork(users.worker, id);
    await service.assignIssue(users.officer, id, users.other.id);
    expect(await statusOf(id)).toBe("assigned");
  });
});

describe("duplicates and repeats", () => {
  it("suggests a nearby open issue and merges it", async () => {
    const first = await service.createIssue(users.asha, input);
    expect((await service.findSimilar(22.5701, 88.36, "pothole")).map((i) => i.id)).toContain(first);
    expect(await service.findSimilar(22.58, 88.36, "pothole")).toHaveLength(0);
    const second = await service.createIssue(users.ravi, input);
    await service.markDuplicate(users.officer, second, first);
    expect(await statusOf(second)).toBe("duplicate");
    expect((await Issue.findById(first))!.supporterIds).toContain(users.ravi.id);
  });

  it("flags a problem that comes back soon after a fix", async () => {
    const id = await reachFixed();
    await service.voteOnFix(users.asha, id, "fixed");
    const again = await service.createIssue(users.ravi, input);
    expect((await Issue.findById(again))!.repeatOfId).toBe(id);
  });
});

describe("scheduled sweep", () => {
  it("closes unanswered fixes as unconfirmed and escalates overdue issues once per level", async () => {
    const fixed = await reachFixed();
    const open = await service.createIssue(users.ravi, { ...input, lat: 23 });
    const later = new Date(Date.now() + 30 * 86400_000);
    const first = await runSweep(later);
    expect(first).toEqual({ closed: 1, escalated: 2 });
    expect(await statusOf(fixed)).toBe("closed_unconfirmed");
    expect((await Issue.findById(open))!.escalationLevel).toBe(2);
    expect(await runSweep(later)).toEqual({ closed: 0, escalated: 0 });
  });
});
