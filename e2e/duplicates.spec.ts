import { eq } from "drizzle-orm";
import { issues } from "../src/lib/schema";
import { testDb } from "./db";
import { expect, north, spot, test, unique } from "./fixtures";
import { asset, expectStatus, fileReport, fillReport, ISSUE_URL, section, visit } from "./helpers";

const question = "Is this the same problem?";

test("a nearby report of the same kind is offered, and supporting it adds to it", async ({ actor }) => {
  const at = spot();
  const reporter = await actor("citizen", { at });
  const title = unique("Original pothole");
  const id = await fileReport(reporter, at, { title, address: "By the bus stop" });

  const page = await actor("citizen2", { at: north(at, 20) });
  await visit(page, "/citizen/report");
  await expect(page.getByText(/Accurate to about/)).toBeVisible();
  await page.locator("select[name=category]").selectOption("pothole");
  await expect(page.getByRole("heading", { name: question })).toBeVisible();
  const match = page.locator("li").filter({ has: page.getByRole("link", { name: title }) });
  await expect(match).toContainText("20 m from your pin · 1 affected · By the bus stop");
  await expect(page.getByRole("button", { name: "No, report a new problem" })).toBeVisible();

  // Another kind of problem at the same spot is not a duplicate.
  await page.locator("select[name=category]").selectOption("garbage");
  await expect(page.getByText("Checking for the same problem nearby")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: question })).toHaveCount(0);
  await page.locator("select[name=category]").selectOption("pothole");

  await page.locator("textarea[name=description]").fill("I drive past this every day.");
  await page.locator("input[name=media]").setInputFiles(asset("photo.jpg"));
  await expect(page.getByText(/KB ready to upload/)).toBeVisible();
  await match.getByRole("button", { name: "Yes, support this one" }).click();
  await page.waitForURL(`**/issues/${id}`);
  await expect(page.locator("article > header")).toContainText("2 affected");
  const extras = section(page, "Added by others affected");
  await expect(extras).toContainText("I drive past this every day.");
  await expect.poll(() => extras.getByRole("img").evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  expect(await testDb().$count(issues, eq(issues.title, title))).toBe(1);

  await page.goto("/citizen");
  await expect(page.getByRole("link", { name: new RegExp(title) })).toBeVisible();

  await visit(page, "/citizen/report");
  await expect(page.getByText(/Accurate to about/)).toBeVisible();
  await page.locator("select[name=category]").selectOption("pothole");
  await expect(page.locator("li").filter({ hasText: title })).toContainText("You already support this");
});

test("a report more than 50 m away is not offered as a duplicate", async ({ actor }) => {
  const at = spot();
  const reporter = await actor("citizen", { at });
  await fileReport(reporter, at, { title: unique("Far pothole") });
  const page = await actor("citizen2", { at: north(at, 80) });
  await visit(page, "/citizen/report");
  await fillReport(page, { title: unique("Pothole down the road") });
  await expect(page.getByText(/Accurate to about/)).toBeVisible();
  await expect(page.getByText("Checking for the same problem nearby")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: question })).toHaveCount(0);
  await page.getByRole("button", { name: "Submit report" }).click();
  await page.waitForURL(ISSUE_URL);
});

test("another citizen can support from the issue page", async ({ actor }) => {
  const at = spot();
  const reporter = await actor("citizen", { at });
  const id = await fileReport(reporter, at, { title: unique("Support from page") });
  await expect(reporter.getByText("You reported this problem.")).toBeVisible();

  const page = await actor("citizen2");
  await visit(page, `/issues/${id}`);
  await page.getByRole("button", { name: "I have this problem too" }).click();
  await expect(page.getByText("You are supporting this problem.")).toBeVisible();
  await expect(page.locator("article > header")).toContainText("2 affected");
  await expectStatus(page, "Submitted");
});
