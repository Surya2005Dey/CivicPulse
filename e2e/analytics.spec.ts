import { type Page } from "@playwright/test";
import { and, eq, inArray } from "drizzle-orm";
import type { Status } from "../src/lib/constants";
import { issues } from "../src/lib/schema";
import { testDb } from "./db";
import { ACCOUNTS, expect, spot, test, unique } from "./fixtures";
import { fileReport, visit } from "./helpers";

const stat = (page: Page, label: string) =>
  page.locator("dl > div").filter({ has: page.locator("dt", { hasText: new RegExp(`^${label}$`) }) }).locator("dd").first();

const countIssues = (statuses: Status[], departmentKey?: string) =>
  testDb().$count(issues, and(inArray(issues.status, statuses), departmentKey ? eq(issues.departmentKey, departmentKey) : undefined));

const PENDING: Status[] = ["submitted", "verified", "assigned", "in_progress", "reopened", "fixed"];

test("analytics figures match the data and filter by department", async ({ actor }) => {
  const at = spot();
  const citizen = await actor("citizen", { at });
  const address = unique("Hotspot lane");
  await fileReport(citizen, at, { title: unique("Hot one"), category: "pothole", address });
  await fileReport(citizen, at, { title: unique("Hot two"), category: "garbage", address });

  const page = await actor("admin");
  await visit(page, "/admin/analytics");
  await expect(stat(page, "Pending")).toHaveText(String(await countIssues(PENDING)));
  await expect(stat(page, "Confirmed fixed")).toHaveText(String(await countIssues(["confirmed"])));
  await expect(stat(page, "Closed, unconfirmed")).toHaveText(String(await countIssues(["closed_unconfirmed"])));
  for (const heading of ["Department performance", "Area performance", "Most problematic locations", "Repeat problems"]) {
    await expect(page.getByRole("heading", { name: heading })).toBeVisible();
  }
  await expect(page.getByRole("row", { name: new RegExp(address) })).toContainText(/Pothole, Garbage|Garbage, Pothole/);

  const nav = page.getByRole("navigation", { name: "Filter by department" });
  await nav.getByRole("link", { name: "Roads" }).click();
  await expect(page.getByText("Roads. Rejected and merged reports are not counted.")).toBeVisible();
  await expect(nav.getByRole("link", { name: "Roads" })).toHaveAttribute("aria-current", "page");
  await expect(stat(page, "Pending")).toHaveText(String(await countIssues(PENDING, "roads")));

  const officer = await actor("officer");
  await visit(officer, "/admin/analytics");
  await expect(officer.getByText("All departments. Rejected")).toBeVisible();
});

test("the public scorecard shows numbers but no titles, places or people", async ({ actor }) => {
  const at = spot();
  const citizen = await actor("citizen", { at });
  const title = unique("Secret title");
  const address = unique("Secret address");
  const id = await fileReport(citizen, at, { title, address, description: "Secret description of the problem" });

  const page = await actor(null);
  const response = await visit(page, "/scorecard");
  await expect(page.getByRole("heading", { level: 1, name: "Public scorecard" })).toBeVisible();
  await expect(page.getByRole("row", { name: /^Roads/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /^Main gate/ })).toBeVisible();
  const open = await countIssues(PENDING.filter((s) => s !== "fixed"));
  await expect(page.getByRole("main").locator("p", { hasText: "Across all departments" })).toContainText(`${open} are still open`);

  const source = `${await response!.text()}\n${await page.content()}`;
  const all = await testDb().select().from(issues);
  const secrets = [
    title, address, "Secret description", id,
    ...all.flatMap((i) => [i.title, i.address, i.assigneeName, i.reporterId]),
    ...Object.values(ACCOUNTS).filter((a) => a.name !== "Admin").flatMap((a) => [a.name, a.email]),
  ].filter((s): s is string => typeof s === "string" && s.length > 3);
  expect(secrets.filter((secret) => source.includes(secret))).toEqual([]);
});
