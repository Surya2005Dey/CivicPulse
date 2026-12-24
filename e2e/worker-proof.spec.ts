import { type Page } from "@playwright/test";
import { objectId, testDb } from "./db";
import { expect, north, spot, test, unique, type ActorOptions, type LatLng, type Who } from "./fixtures";
import {
  assignIssue, driveToFixed, expectStatus, fileReport, hydrated, markFixed, section, signUp, startWork,
  verifyIssue, visit,
} from "./helpers";
import { CRON_SECRET } from "./env";

type Actor = (who: Who | null, options?: ActorOptions) => Promise<Page>;

async function reported(actor: Actor, at: LatLng, title = unique("Proof pothole")) {
  const citizen = await actor("citizen", { at });
  const officer = await actor("officer");
  const worker = await actor("worker", { at });
  const id = await fileReport(citizen, at, { title });
  return { citizen, officer, worker, id, title };
}

async function sweep(page: Page) {
  const response = await page.request.get("/api/cron/sweep", { headers: { authorization: `Bearer ${CRON_SECRET}` } });
  expect(response.status()).toBe(200);
}

const answerTimeIsOver = (id: string) =>
  testDb().collection("issues").updateOne({ _id: objectId(id) }, { $set: { fixedAt: new Date(Date.now() - 73 * 3600_000) } });

test("a worker starts the task and marks it fixed with a photo and location", async ({ actor }) => {
  const at = spot();
  const { officer, id, title } = await reported(actor, at);
  await verifyIssue(officer, id);
  await assignIssue(officer, id);

  const worker = await actor("worker", { at: north(at, 20) });
  await visit(worker, "/worker");
  await expect(section(worker, "To start")).toContainText(title);
  const task = worker.locator("li").filter({ hasText: title });
  await expect(task.getByRole("link", { name: "Open in maps" })).toHaveAttribute("href", `https://www.openstreetmap.org/?mlat=${at.lat}&mlon=${at.lng}#map=18/${at.lat}/${at.lng}`);
  await task.getByRole("link", { name: "Open task" }).click();
  await worker.waitForURL(`**/issues/${id}`);
  await hydrated(worker);
  await worker.getByRole("button", { name: "Start work" }).click();
  await expectStatus(worker, "In progress");
  await worker.goto("/worker");
  await expect(section(worker, "In progress")).toContainText(title);

  await visit(worker, `/issues/${id}`);
  await expect(worker.getByText("Your location will be attached (accurate to about 8 m).")).toBeVisible();
  // Without a photo the form does not send.
  await worker.getByRole("button", { name: "Mark as fixed" }).click();
  expect(await worker.locator("input[name=media]").evaluate((el: HTMLInputElement) => el.validity.valueMissing)).toBe(true);
  await expectStatus(worker, "In progress");

  await markFixed(worker, "Filled with hot mix");
  await expect(worker.getByText("Worker's note: Filled with hot mix.")).toBeVisible();
  await expect(worker.getByText("Sent from 20 m away.")).toBeVisible();
  await expect.poll(() => worker.getByRole("img", { name: "After (from the worker)" }).evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
  await worker.goto("/worker");
  await expect(section(worker, "Done")).toContainText(title);
});

test("a fix can be sent without sharing a location", async ({ actor }) => {
  const at = spot();
  const { officer, id } = await reported(actor, at);
  await verifyIssue(officer, id);
  await assignIssue(officer, id);
  const worker = await actor("worker");
  await startWork(worker, id);
  await expect(worker.getByText("Location not available. You can still submit")).toBeVisible();
  await markFixed(worker);
  await expect(worker.getByText("The worker did not share a location.")).toBeVisible();
});

test("the reporter confirms the fix from My issues", async ({ actor }) => {
  const at = spot();
  const { citizen, officer, worker, id, title } = await reported(actor, at);
  await driveToFixed(officer, worker, id);

  await visit(citizen, "/citizen");
  const waiting = section(citizen, "Did the fix work?");
  await expect(waiting).toContainText(title);
  await waiting.locator("li").filter({ hasText: title }).getByRole("link", { name: "Check and answer" }).click();
  await citizen.waitForURL(`**/issues/${id}`);
  await expect(citizen.getByText("You reported this, so your answer decides.")).toBeVisible();
  await hydrated(citizen);
  await citizen.getByRole("button", { name: "Fixed", exact: true }).click();
  await expectStatus(citizen, "Confirmed fixed");
  await expect(citizen.getByRole("heading", { name: "Is it really fixed?" })).toHaveCount(0);

  await citizen.goto("/citizen");
  await expect(citizen.getByRole("link", { name: new RegExp(title) })).toContainText("Confirmed fixed");
  await worker.goto("/notifications");
  await expect(worker.getByText(`Confirmed fixed: ${title}`)).toBeVisible();
});

test("the reporter rejects the fix, it reopens, and the second fix is confirmed", async ({ actor }) => {
  const at = spot();
  const { citizen, officer, worker, id, title } = await reported(actor, at);
  await driveToFixed(officer, worker, id);

  await visit(citizen, `/issues/${id}`);
  await citizen.locator("textarea[name=note]").first().fill("The hole is still there.");
  await citizen.getByRole("button", { name: "Not fixed" }).click();
  await expectStatus(citizen, "Reopened");
  await expect(section(citizen, "History")).toContainText("The hole is still there.");

  await officer.goto("/notifications");
  await expect(officer.getByText(`Reopened: ${title}`)).toBeVisible();
  await worker.goto("/worker");
  await expect(section(worker, "Reopened, awaiting reassignment")).toContainText(title);
  await visit(worker, `/issues/${id}`);
  await expect(worker.getByText("An officer needs to assign it again before you can start work.")).toBeVisible();
  await expect(worker.getByRole("button", { name: "Start work" })).toHaveCount(0);

  await visit(officer, `/issues/${id}`);
  await officer.getByRole("button", { name: "Reassign" }).click();
  await expectStatus(officer, "Assigned");
  await startWork(worker, id);
  await markFixed(worker);

  await visit(citizen, `/issues/${id}`);
  await citizen.getByRole("button", { name: "Fixed", exact: true }).click();
  await expectStatus(citizen, "Confirmed fixed");
});

test("two supporters decide when the reporter does not answer", async ({ actor }) => {
  const at = spot();
  const { officer, worker, id } = await reported(actor, at);
  const one = await actor("citizen2");
  await visit(one, `/issues/${id}`);
  await one.getByRole("button", { name: "I have this problem too" }).click();
  await expect(one.getByText("You are supporting this problem.")).toBeVisible();
  const two = await actor(null);
  await signUp(two, "Second Supporter");
  await visit(two, `/issues/${id}`);
  await two.getByRole("button", { name: "I have this problem too" }).click();
  await expect(two.getByText("You are supporting this problem.")).toBeVisible();

  await driveToFixed(officer, worker, id);

  // Someone who was not affected before the fix cannot join to sway it.
  const latecomer = await actor(null);
  await signUp(latecomer, "Latecomer");
  await visit(latecomer, `/issues/${id}`);
  await expect(latecomer.getByRole("button", { name: "I have this problem too" })).toHaveCount(0);
  await expect(latecomer.getByRole("button", { name: "Fixed", exact: true })).toHaveCount(0);
  await expect(latecomer.getByText("A fix is waiting to be confirmed")).toBeVisible();

  for (const supporter of [one, two]) {
    await visit(supporter, `/issues/${id}`);
    await expect(supporter.getByText("supporters' answers are counted (2 are needed to confirm)")).toBeVisible();
    await supporter.getByRole("button", { name: "Fixed", exact: true }).click();
    await expect(supporter.getByText("Waiting for the decision.")).toBeVisible();
    await expect(supporter.getByText("You answered Fixed.")).toBeVisible();
    await expectStatus(supporter, "Fixed, awaiting proof");
  }

  await answerTimeIsOver(id);
  await sweep(one);
  await one.reload();
  await expectStatus(one, "Confirmed fixed");
  await expect(section(one, "History")).toContainText("Confirmed by supporters");
});

test("an unanswered fix closes unconfirmed, and the reporter can still reopen it", async ({ actor }) => {
  const at = spot();
  const { citizen, officer, worker, id } = await reported(actor, at);
  await driveToFixed(officer, worker, id);
  await answerTimeIsOver(id);
  await sweep(citizen);

  await visit(citizen, `/issues/${id}`);
  await expectStatus(citizen, "Closed, unconfirmed");
  await expect(citizen.getByText("This closed without an answer. You can reopen it until")).toBeVisible();
  await citizen.locator("textarea[name=note]").first().fill("Still broken a week later.");
  await citizen.getByRole("button", { name: "Not fixed, reopen it" }).click();
  await expectStatus(citizen, "Reopened");
});

test("the scheduled job refuses callers without the secret", async ({ page }) => {
  expect((await page.request.get("/api/cron/sweep")).status()).toBe(401);
  expect((await page.request.get("/api/cron/sweep", { headers: { authorization: "Bearer wrong" } })).status()).toBe(401);
});

async function confirmedFix(actor: Actor) {
  const at = spot();
  const { citizen, officer, worker, id } = await reported(actor, at);
  await driveToFixed(officer, worker, id);
  await visit(citizen, `/issues/${id}`);
  await citizen.getByRole("button", { name: "Fixed", exact: true }).click();
  await expectStatus(citizen, "Confirmed fixed");
  return { at, citizen, id };
}

test("an overdue issue is flagged and escalated once by the scheduled job", async ({ actor }) => {
  const at = spot();
  const { citizen, officer, id, title } = await reported(actor, at);
  await testDb().collection("issues").updateOne({ _id: objectId(id) }, { $set: { dueAt: new Date(Date.now() - 3600_000) } });
  await sweep(citizen);
  await sweep(citizen);
  await visit(citizen, `/issues/${id}`);
  await expect(citizen.locator("article > header").getByText("Overdue", { exact: true })).toBeVisible();
  await expect(section(citizen, "History").getByText("Overdue: escalated to level 1")).toHaveCount(1);
  await officer.goto("/notifications");
  await expect(officer.getByText(`Overdue (level 1): ${title}`)).toHaveCount(1);
});

test("a problem that returns after a confirmed fix is marked as a repeat", async ({ actor }) => {
  const { at, citizen, id } = await confirmedFix(actor);
  const again = unique("It came back");
  const newId = await fileReport(citizen, at, { title: again });
  await expect(citizen.locator("article > header").getByText("Repeat problem")).toBeVisible();
  const admin = await actor("admin");
  await visit(admin, "/admin/analytics");
  const row = section(admin, "Repeat problems").locator("li").filter({ hasText: again });
  await expect(row.getByRole("link", { name: "earlier issue" })).toHaveAttribute("href", `/issues/${id}`);
  await expect(row.getByRole("link", { name: again })).toHaveAttribute("href", `/issues/${newId}`);
});

test("the repeat list shows the same calendar day as the rest of the app", async ({ actor }) => {
  const { at, citizen } = await confirmedFix(actor);
  const again = unique("Filed after midnight");
  const newId = await fileReport(citizen, at, { title: again });
  // 20:00 UTC is 01:30 the next day in India.
  const evening = new Date();
  evening.setUTCDate(evening.getUTCDate() - 1);
  evening.setUTCHours(20, 0, 0, 0);
  await testDb().collection("issues").updateOne({ _id: objectId(newId) }, { $set: { createdAt: evening } });
  const indiaDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(evening);
  const admin = await actor("admin");
  await visit(admin, "/admin/analytics");
  await expect(section(admin, "Repeat problems").locator("li").filter({ hasText: again })).toContainText(indiaDay, { timeout: 3000 });
});
