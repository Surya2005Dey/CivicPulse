// Runs against a real local MongoDB, in its own database that is dropped afterwards.
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppUser } from "@/lib/users";

const mocks = vi.hoisted(() => {
  process.env.MONGODB_URI = "mongodb://127.0.0.1:27017/civicpulse_test_areas";
  return { requireUser: vi.fn(async () => ({ id: "admin", role: "admin" })) };
});

// The admin actions need a signed-in admin and Next's cache, which do not exist outside a request.
vi.mock("@/lib/session", () => ({ requireUser: mocks.requireUser }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const { connectDb } = await import("@/lib/db");
const { Area, Issue } = await import("@/lib/models");
const { listAreas } = await import("@/lib/queries");
const { createIssue, pickArea } = await import("@/lib/service");
const { getAnalytics, getScorecard } = await import("@/lib/analytics");
const actions = await import("@/app/actions/admin");

const citizen: AppUser = { id: String(new mongoose.Types.ObjectId()), name: "Asha", email: "a@x.test", role: "citizen" };

function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.append(name, value);
  return data;
}

const north = { name: "North ward", key: "north", radiusMeters: "300", lat: "22.5700", lng: "88.3600" };
const south = { name: "South ward", key: "south", radiusMeters: "300", lat: "22.5660", lng: "88.3600" };

const addArea = (fields: Record<string, string>) => actions.createAreaAction({}, form(fields));
const report = (lat: number) =>
  createIssue(citizen, {
    title: "Secret title", description: "Secret description", category: "other",
    priority: "medium", lat, lng: 88.36,
  });
const areaOf = async (id: string) => (await Issue.findById(id))!.areaKey ?? undefined;
const areaId = async (key: string) => String((await Area.findOne({ key }))!._id);

beforeAll(async () => {
  await connectDb();
  await mongoose.connection.db!.dropDatabase();
  await Issue.syncIndexes();
});

beforeEach(async () => {
  await Issue.deleteMany({});
  await Area.deleteMany({});
});

afterAll(async () => {
  await mongoose.connection.db!.dropDatabase();
  await mongoose.disconnect();
});

describe("placing issues", () => {
  it("picks the containing circle, the nearest centre if several, otherwise none", async () => {
    await addArea(north);
    await addArea({ ...south, radiusMeters: "1000" });
    const areas = await listAreas();
    expect(pickArea(areas, { lat: 22.5701, lng: 88.36 })).toBe("north"); // inside both
    expect(pickArea(areas, { lat: 22.5665, lng: 88.36 })).toBe("south");
    expect(pickArea(areas, { lat: 22.6, lng: 88.36 })).toBeUndefined();
    expect(pickArea([], { lat: 22.57, lng: 88.36 })).toBeUndefined();
  });

  it("sets the area of a new issue", async () => {
    await addArea(north);
    expect(await areaOf(await report(22.5701))).toBe("north");
    expect(await areaOf(await report(22.6))).toBeUndefined();
  });

  it("moves existing issues only when asked", async () => {
    const id = await report(22.5701);
    await addArea(north);
    expect(await areaOf(id)).toBeUndefined();
    const before = (await Issue.findById(id))!.updatedAt;
    expect(await actions.reassignAreasAction()).toEqual({ ok: true });
    expect(await areaOf(id)).toBe("north");
    expect((await Issue.findById(id))!.updatedAt).toEqual(before);

    const move = { areaId: await areaId("north"), name: "North ward", radiusMeters: "300", lat: "22.6", lng: "88.36" };
    await actions.updateAreaAction({}, form(move));
    expect(await areaOf(id)).toBe("north");
    await actions.reassignAreasAction();
    expect(await areaOf(id)).toBeUndefined();
  });
});

describe("admin actions", () => {
  it("require an admin", async () => {
    mocks.requireUser.mockClear();
    await addArea(north);
    await actions.updateAreaAction({}, form({}));
    await actions.deleteAreaAction({}, form({}));
    await actions.reassignAreasAction();
    expect(mocks.requireUser.mock.calls).toEqual(Array(4).fill([["admin"]]));
  });

  it("validates what is entered", async () => {
    expect((await addArea({ ...north, lat: "", lng: "" })).error).toContain("Set the location");
    expect((await addArea({ ...north, lat: "91" })).error).toBeTruthy();
    expect((await addArea({ ...north, key: "x y" })).error).toContain("Key");
    expect((await addArea({ ...north, radiusMeters: "5" })).error).toContain("at least 20");
    expect((await addArea({ ...north, name: " " })).error).toContain("Name");
    expect(await addArea(north)).toEqual({ ok: true });
    expect((await addArea(north)).error).toContain("already uses this key");
    expect((await actions.updateAreaAction({}, form({ ...north, areaId: "nope" }))).error).toContain("Area not found");
    expect(await Area.countDocuments()).toBe(1);
  });

  it("edits an area, keeping the centre when the map is untouched", async () => {
    await addArea(north);
    const id = await areaId("north");
    const edit = { areaId: id, name: "Ward 1", radiusMeters: "500", lat: "", lng: "" };
    expect(await actions.updateAreaAction({}, form(edit))).toEqual({ ok: true });
    expect(await listAreas()).toEqual([{ id, key: "north", name: "Ward 1", lat: 22.57, lng: 88.36, radiusMeters: 500 }]);
    await actions.updateAreaAction({}, form({ ...edit, lat: "22.58", lng: "88.37" }));
    expect((await listAreas())[0]).toMatchObject({ lat: 22.58, lng: 88.37 });
    expect((await actions.updateAreaAction({}, form({ ...edit, lat: "22.58" }))).error).toBeTruthy();
  });

  it("deletes an area and moves its issues to an overlapping one or none", async () => {
    await addArea(north);
    await addArea({ ...south, radiusMeters: "1000" });
    const shared = await report(22.5701);
    const alone = await report(22.5601);
    await actions.deleteAreaAction({}, form({ areaId: await areaId("south") }));
    expect(await areaOf(shared)).toBe("north");
    expect(await areaOf(alone)).toBeUndefined();
    await actions.deleteAreaAction({}, form({ areaId: await areaId("north") }));
    expect(await areaOf(shared)).toBeUndefined();
  });
});

describe("figures by area", () => {
  it("has no area table until areas exist", async () => {
    await report(22.5701);
    expect((await getScorecard()).areas).toEqual([]);
    expect((await getAnalytics()).areas).toEqual([]);
  });

  it("measures each area, keeps the rest visible and respects the department filter", async () => {
    await addArea(north);
    await addArea(south);
    await report(22.5701);
    await report(22.5702);
    await report(22.6);
    await Issue.updateOne({ areaKey: "north" }, { $set: { departmentKey: "roads" } });

    const all = await getAnalytics();
    expect(all.areas.map((a) => [a.name, a.open])).toEqual([["North ward", 2], ["South ward", 0], ["No area", 1]]);
    const roads = await getAnalytics({ departmentKey: "roads" });
    expect(roads.areas.map((a) => [a.name, a.open])).toEqual([["North ward", 1], ["South ward", 0]]);

    const card = await getScorecard();
    expect(card.areas.map((a) => [a.name, a.total])).toEqual([["North ward", 2], ["South ward", 0], ["No area", 1]]);
    expect(card.areas.every((a) => !("key" in a))).toBe(true);
    expect(JSON.stringify(card)).not.toMatch(/secret|22\.5|88\.3|[a-f0-9]{24}/i);
  });
});
