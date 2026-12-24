import { type Page } from "@playwright/test";
import { objectId, testDb } from "./db";
import { ACCOUNTS, expect, spot, test, unique } from "./fixtures";
import {
  alertIn, assignIssue, asset, chooseWorker, expectStatus, fileReport, fillReport, ISSUE_URL, reportButton,
  section, signUp, startWork, verifyIssue, visit,
} from "./helpers";

const row = (page: Page, title: string) => page.getByRole("main").getByRole("link", { name: new RegExp(title) });

async function applyFilters(page: Page, choices: { status?: string; category?: string; priority?: string; overdue?: boolean }) {
  if (choices.status !== undefined) await page.locator("select[name=status]").selectOption(choices.status);
  if (choices.category !== undefined) await page.locator("select[name=category]").selectOption(choices.category);
  if (choices.priority !== undefined) await page.locator("select[name=priority]").selectOption(choices.priority);
  if (choices.overdue !== undefined) await page.locator("input[name=overdue]").setChecked(choices.overdue);
  await page.getByRole("button", { name: "Apply" }).click();
  await page.waitForURL(/status=/);
}

test("an officer verifies an issue", async ({ actor }) => {
  const at = spot();
  const citizen = await actor("citizen", { at });
  const id = await fileReport(citizen, at, { title: unique("To verify") });
  const officer = await actor("officer");
  await verifyIssue(officer, id);
  await expect(officer.getByRole("button", { name: "Verify issue" })).toHaveCount(0);
  await expect(section(officer, "History")).toContainText("Officer Meera");
});

test("rejecting needs a reason, and the reporter sees it", async ({ actor }) => {
  const at = spot();
  const citizen = await actor("citizen", { at });
  const title = unique("To reject");
  const id = await fileReport(citizen, at, { title });
  const officer = await actor("officer");
  await visit(officer, `/issues/${id}`);

  const reason = officer.locator("textarea[name=note]");
  await officer.getByRole("button", { name: "Reject issue" }).click();
  expect(await reason.evaluate((el: HTMLTextAreaElement) => el.validity.valueMissing)).toBe(true);
  await reason.fill("   ");
  await officer.getByRole("button", { name: "Reject issue" }).click();
  await expect(alertIn(officer)).toHaveText("Give a reason for rejecting.");
  await reason.fill("This is private property.");
  await officer.getByRole("button", { name: "Reject issue" }).click();
  await expectStatus(officer, "Rejected");
  await expect(officer.getByRole("heading", { name: "Officer actions" })).toHaveCount(0);

  await citizen.reload();
  await expectStatus(citizen, "Rejected");
  await expect(section(citizen, "History")).toContainText("This is private property.");
  await citizen.goto("/notifications");
  await expect(citizen.getByText(`Rejected: ${title}. Reason: This is private property.`)).toBeVisible();
});

test("assign, then reassign while the work is in progress", async ({ actor }) => {
  const at = spot();
  const citizen = await actor("citizen", { at });
  const title = unique("Reassigned job");
  // "other" has no department, so any field worker can take it.
  const id = await fileReport(citizen, at, { title, category: "other" });
  const officer = await actor("officer");
  await verifyIssue(officer, id);
  await assignIssue(officer, id, "worker");
  await expect(officer.getByText("Assigned.", { exact: true })).toBeVisible();

  const first = await actor("worker", { at });
  await startWork(first, id);

  await assignIssue(officer, id, "worker2");
  await expect(section(officer, "History")).toContainText("Assigned to Worker Sana");

  // The first worker still has the old page open and tries to finish the job.
  await first.locator("input[name=media]").setInputFiles(asset("photo.jpg"));
  await expect(first.getByText(/KB ready to upload/)).toBeVisible();
  const stillThere = await first.getByRole("button", { name: "Mark as fixed" }).isVisible();
  if (stillThere) await first.getByRole("button", { name: "Mark as fixed" }).click();
  await expect(first.getByRole("button", { name: "Mark as fixed" }).or(alertIn(first).getByText("not assigned to you")).first()).toBeVisible();
  await first.reload();
  await expectStatus(first, "Assigned");
  await expect(first.getByRole("heading", { name: "Your task" })).toHaveCount(0);
  await first.goto("/worker");
  await expect(row(first, title)).toHaveCount(0);
  await first.goto("/notifications");
  await expect(first.getByText(`No longer your task: ${title}`)).toBeVisible();

  const second = await actor("worker2", { at });
  await second.goto("/worker");
  await expect(section(second, "To start")).toContainText(title);
});

test("a duplicate is merged into the earlier issue", async ({ actor }) => {
  const at = spot();
  const first = await actor("citizen", { at });
  const main = unique("Main pothole");
  const mainId = await fileReport(first, at, { title: main });

  const second = await actor("citizen2", { at });
  const copy = unique("Copy pothole");
  await visit(second, "/citizen/report");
  await fillReport(second, { title: copy });
  await expect(second.getByRole("heading", { name: "Is this the same problem?" })).toBeVisible();
  await reportButton(second).click();
  await second.waitForURL(ISSUE_URL);
  const copyId = second.url().split("/").pop()!;

  const officer = await actor("officer");
  await visit(officer, `/issues/${copyId}`);
  await officer.getByRole("radio", { name: main }).check();
  await officer.getByRole("button", { name: "Merge as duplicate" }).click();
  await expectStatus(officer, "Merged as duplicate");
  await officer.getByRole("link", { name: "Open the main issue" }).click();
  await officer.waitForURL(`**/issues/${mainId}`);
  await expect(officer.locator("article > header")).toContainText("2 affected");
  await expect(section(officer, "Added by others affected")).toContainText(copy);

  await second.goto("/notifications");
  await expect(second.getByText(`Your report was merged with: ${main}`)).toBeVisible();
  await second.goto("/citizen");
  await expect(row(second, main)).toBeVisible();
});

test("queue filters narrow the list and reset", async ({ actor }) => {
  const at = spot();
  const citizen = await actor("citizen", { at });
  const lamp = unique("Filter lamp");
  const leak = unique("Filter leak");
  const lampId = await fileReport(citizen, at, { title: lamp, category: "streetlight", priority: "low" });
  const leakId = await fileReport(citizen, spot(), { title: leak, category: "water_leak", priority: "urgent" });
  await testDb().collection("issues").updateOne({ _id: objectId(leakId) }, { $set: { dueAt: new Date(Date.now() - 3600_000) } });
  const officer = await actor("officer");
  await verifyIssue(officer, lampId);

  await visit(officer, "/officer");
  await expect(row(officer, lamp)).toBeVisible();
  await expect(row(officer, leak)).toContainText("Overdue");

  await applyFilters(officer, { category: "streetlight" });
  await expect(row(officer, lamp)).toBeVisible();
  await expect(row(officer, leak)).toHaveCount(0);

  await applyFilters(officer, { category: "", priority: "urgent" });
  await expect(row(officer, leak)).toBeVisible();
  await expect(row(officer, lamp)).toHaveCount(0);

  await applyFilters(officer, { priority: "", status: "verified" });
  await expect(row(officer, lamp)).toBeVisible();
  await expect(row(officer, leak)).toHaveCount(0);

  await applyFilters(officer, { status: "active", overdue: true });
  await expect(row(officer, leak)).toBeVisible();
  await expect(row(officer, lamp)).toHaveCount(0);

  await applyFilters(officer, { status: "rejected", overdue: false });
  await expect(row(officer, lamp)).toHaveCount(0);
  await expect(row(officer, leak)).toHaveCount(0);

  await officer.getByRole("link", { name: "Reset" }).click();
  await expect(officer).toHaveURL(/\/officer$/);
  await expect(officer.locator("select[name=status]")).toHaveValue("active");
  await expect(row(officer, lamp)).toBeVisible();

  await officer.getByRole("link", { name: /Needs assignment/ }).click();
  await expect(officer.locator("select[name=status]")).toHaveValue("needs_assignment");
  await expect(row(officer, lamp)).toBeVisible();
  await expect(row(officer, leak)).toHaveCount(0);
  const tile = await officer.getByRole("link", { name: /Needs assignment/ }).locator("span").first().textContent();
  await expect(officer.getByText(new RegExp(`^${tile} issues?$`))).toBeVisible();
});

test("the officer map filters and links to the issue", async ({ actor }) => {
  const at = spot();
  const citizen = await actor("citizen", { at });
  await fileReport(citizen, at, { title: unique("Map pin"), category: "drainage", priority: "urgent" });
  const officer = await actor("officer");
  await visit(officer, "/officer/map");
  const all = Number((await officer.getByText(/issues? on the map$/).textContent())!.split(" ")[0]);
  await expect(officer.locator(".leaflet-interactive")).toHaveCount(all);

  await applyFilters(officer, { category: "drainage", priority: "urgent" });
  const count = officer.getByText(/issues? on the map$/);
  await expect(officer).toHaveURL(/category=drainage/);
  await expect.poll(async () => Number((await count.textContent())!.split(" ")[0])).toBeLessThan(all);
  const shown = Number((await count.textContent())!.split(" ")[0]);
  await expect(officer.locator(".leaflet-interactive")).toHaveCount(shown);

  await officer.locator(".leaflet-interactive").last().click({ force: true });
  await officer.locator(".leaflet-popup").getByRole("link", { name: "View issue" }).click();
  await officer.waitForURL(ISSUE_URL);
  await expect(officer.getByRole("heading", { level: 1 })).toBeVisible();
});

test("an officer of one department only sees and acts on that department", async ({ actor }) => {
  const at = spot();
  const citizen = await actor("citizen", { at });
  const pothole = unique("Roads only");
  const leak = unique("Water only");
  const potholeId = await fileReport(citizen, at, { title: pothole, category: "pothole" });
  const leakId = await fileReport(citizen, spot(), { title: leak, category: "water_leak" });

  const officer = await actor(null);
  const { email, name } = await signUp(officer, unique("Water Officer"));
  const admin = await actor("admin");
  await visit(admin, `/admin/users?q=${encodeURIComponent(email)}`);
  const card = admin.locator("li").filter({ hasText: email });
  await card.locator("select[name=role]").selectOption("officer");
  await card.locator("select[name=departmentKey]").selectOption("water");
  await card.getByRole("button", { name: "Save" }).click();
  await expect(card.getByText("Saved.")).toBeVisible();

  await visit(officer, "/officer");
  await expect(officer.getByRole("banner")).toContainText(`${name} · officer`);
  await expect(officer.getByText("Issues for the water department")).toBeVisible();
  await expect(row(officer, leak)).toBeVisible();
  await expect(row(officer, pothole)).toHaveCount(0);

  await visit(officer, `/issues/${potholeId}`);
  await expect(officer.getByText("This issue belongs to another department, so you can only view it.")).toBeVisible();
  await expect(officer.getByRole("button", { name: "Verify issue" })).toHaveCount(0);

  await verifyIssue(officer, leakId);
  await expect(officer.locator("select[name=workerId] option")).not.toContainText([ACCOUNTS.worker.name]);
  await expect(officer.locator("select[name=workerId] option", { hasText: ACCOUNTS.worker.name })).toHaveCount(0);
  await chooseWorker(officer, "Worker Dev");

  await officer.goto("/admin/analytics?department=roads");
  await expect(officer.getByText("Water supply. Rejected and merged reports are not counted.")).toBeVisible();
  await expect(officer.getByRole("navigation", { name: "Filter by department" })).toHaveCount(0);
});
