import { type Page } from "@playwright/test";
import { issueDoc } from "./db";
import { ACCOUNTS, expect, spot, test, unique } from "./fixtures";
import { alertIn, assignIssue, fileReport, section, signUp, verifyIssue, visit } from "./helpers";

async function comment(page: Page, id: string, text: string) {
  await visit(page, `/issues/${id}`);
  await page.getByLabel("Add a comment").fill(text);
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(section(page, "Comments").getByText(text, { exact: true })).toBeVisible();
  await expect(page.getByLabel("Add a comment")).toHaveValue("");
}

const bell = (page: Page) => page.locator("header nav").getByRole("link", { name: /^Notifications/ });

test("everyone involved can comment, and citizens stay anonymous to each other", async ({ actor }) => {
  const at = spot();
  const reporter = await actor("citizen", { at });
  const title = unique("Commented issue");
  const id = await fileReport(reporter, at, { title });
  const officer = await actor("officer");
  await verifyIssue(officer, id);
  await assignIssue(officer, id);

  await comment(reporter, id, "It gets worse when it rains.");
  await comment(officer, id, "Crew is booked for Friday.");
  const worker = await actor("worker");
  await comment(worker, id, "<img src=x onerror=alert(1)> bringing material");

  const other = await actor("citizen2");
  await comment(other, id, "Saw it too.");
  const list = section(other, "Comments");
  await expect(list.locator("li")).toHaveCount(4);
  await expect(list.locator("li").nth(0)).toContainText("Reporter");
  await expect(list.locator("li").nth(1)).toContainText("Officer Meera");
  await expect(list.locator("li").nth(2)).toContainText("Worker Imran");
  await expect(list.locator("li").nth(3)).toContainText("Citizen");
  await expect(list).not.toContainText(ACCOUNTS.citizen.name);
  await expect(list).not.toContainText(ACCOUNTS.citizen2.name);
  await expect(list.locator("img")).toHaveCount(0);
  const html = await other.content();
  expect(html).not.toContain(ACCOUNTS.citizen.email);
  expect(html).not.toContain((await issueDoc(id)).reporterId);

  await reporter.goto("/notifications");
  await expect(reporter.getByText(`New comment on: ${title}`).first()).toBeVisible();
});

test("an empty comment is refused", async ({ actor }) => {
  const at = spot();
  const page = await actor("citizen", { at });
  await fileReport(page, at, { title: unique("Empty comment") });
  await page.getByLabel("Add a comment").fill("    ");
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(alertIn(page)).toHaveText("Write a comment first.");
  await expect(section(page, "Comments")).toContainText("No comments yet.");
});

test("notifications are counted, opened and marked read", async ({ actor }) => {
  const at = spot();
  const reporter = await actor(null, { at });
  await signUp(reporter, "Notified Citizen");
  await expect(bell(reporter)).toHaveAccessibleName("Notifications");
  const title = unique("Notified issue");
  const id = await fileReport(reporter, at, { title });

  const officer = await actor("officer");
  await officer.goto("/notifications");
  await expect(officer.getByText(`New report: ${title}`)).toBeVisible();
  await verifyIssue(officer, id);
  await assignIssue(officer, id);

  const worker = await actor("worker");
  await worker.goto("/notifications");
  await expect(worker.getByText(`New task: ${title}`)).toBeVisible();

  await visit(reporter, "/notifications");
  await expect(reporter.getByText("2 unread")).toBeVisible();
  await expect(bell(reporter)).toHaveAccessibleName("Notifications, 2 unread");

  const verified = reporter.locator("li").filter({ hasText: `Verified: ${title}` });
  await verified.getByRole("button", { name: "Mark read" }).click();
  await expect(reporter.getByText("1 unread")).toBeVisible();
  await expect(bell(reporter)).toHaveAccessibleName("Notifications, 1 unread");
  await expect(verified.getByRole("button", { name: "Mark read" })).toHaveCount(0);

  await reporter.locator("li").filter({ hasText: `Assigned to a field worker: ${title}` }).getByRole("button", { name: "View issue" }).click();
  await reporter.waitForURL(`**/issues/${id}`);
  await expect(bell(reporter)).toHaveAccessibleName("Notifications");

  await worker.goto("/issues/" + id);
  await visit(worker, `/issues/${id}`);
  await worker.getByRole("button", { name: "Start work" }).click();
  // The open page's badge catches up by itself.
  await expect(bell(reporter)).toHaveAccessibleName("Notifications, 1 unread", { timeout: 30_000 });

  await visit(reporter, "/notifications");
  await reporter.getByRole("button", { name: "Mark all as read" }).click();
  await expect(reporter.getByText("You are up to date.")).toBeVisible();
  await expect(bell(reporter)).toHaveAccessibleName("Notifications");
});

test("unread counts need a signed-in user", async ({ page }) => {
  expect((await page.request.get("/api/notifications/unread")).status()).toBe(401);
});
