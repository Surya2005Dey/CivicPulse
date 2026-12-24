import { eq } from "drizzle-orm";
import { issues, user } from "../src/lib/schema";
import { areaDoc, testDb } from "./db";
import { expect, spot, test, unique, type Who } from "./fixtures";
import { driveToFixed, fileReport, fillReport, noHorizontalOverflow, PASSWORD, pressAuth, reportButton, visit } from "./helpers";

const phone = { viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true };

let issue: string;

test("set up one busy issue", async ({ actor }) => {
  const at = spot();
  const citizen = await actor("citizen", { at });
  issue = await fileReport(citizen, at, {
    title: unique("A fairly long pothole title that has to wrap on a small phone screen"),
    address: "Near the old library, opposite the main gate",
    file: "photo.jpg",
  });
  const officer = await actor("officer");
  const worker = await actor("worker", { at });
  await driveToFixed(officer, worker, issue);
});

const PAGES: [Who | null, string[]][] = [
  [null, ["/", "/login", "/citizen/report", "/scorecard"]],
  ["citizen", ["/citizen", "/citizen/report", "/citizen/map", "/notifications", "/scorecard", "ISSUE"]],
  ["officer", ["/officer", "/officer/map", "/admin/analytics", "/notifications", "ISSUE"]],
  ["worker", ["/worker", "/notifications", "ISSUE"]],
  ["admin", ["/admin", "/officer", "/officer/map", "/admin/analytics", "/admin/departments", "/admin/areas", "EDIT_AREA", "/admin/users", "ISSUE"]],
];

for (const [who, urls] of PAGES) {
  test(`no sideways scrolling on a phone: ${who ?? "visitor"}`, async ({ actor }) => {
    const page = await actor(who, phone);
    const area = await areaDoc("main-gate");
    for (const name of urls) {
      const url = name === "ISSUE" ? `/issues/${issue}` : name === "EDIT_AREA" ? `/admin/areas?edit=${area.id}` : name;
      await visit(page, url);
      await expect(page.getByRole("heading").first()).toBeVisible();
      await expect(page.getByText("Loading map…")).toHaveCount(0);
      await noHorizontalOverflow(page);
    }
  });
}

test("no sideways scrolling in the sign-in panel and duplicate list on a phone", async ({ actor }) => {
  const at = spot();
  const citizen = await actor("citizen", { at });
  await fileReport(citizen, at, { title: unique("Phone duplicate") });

  const visitor = await actor(null, { ...phone, at });
  await visit(visitor, "/citizen/report");
  await fillReport(visitor, { title: unique("Phone visitor") });
  await reportButton(visitor).click();
  await expect(visitor.getByRole("form", { name: "Sign in to send your report" })).toBeVisible();
  await noHorizontalOverflow(visitor);

  const other = await actor("citizen2", { ...phone, at });
  await visit(other, "/citizen/report");
  await fillReport(other, { title: unique("Phone duplicate check") });
  await expect(other.getByRole("heading", { name: "Is this the same problem?" })).toBeVisible();
  await noHorizontalOverflow(other);
});

// Each of these deletes what it made, so the long text does not reach the other pages' checks.
const hide = (title: string) => testDb().delete(issues).where(eq(issues.title, title));

test("a long link in a description does not widen the page on a phone", async ({ actor }) => {
  const at = spot();
  const page = await actor("citizen", { ...phone, at });
  const title = unique("Link in description");
  await fileReport(page, at, { title, description: `Photos are here: https://maps.example.test/place/${"a".repeat(70)}` });
  try {
    await noHorizontalOverflow(page);
  } finally {
    await hide(title);
  }
});

for (const [place, path] of [["the issue page", null], ["the issue list", "/citizen"]] as const) {
  test(`a long word in a title does not widen ${place} on a phone`, async ({ actor }) => {
    const at = spot();
    const page = await actor("citizen", { ...phone, at });
    const title = `Overflowing${"o".repeat(70)} ${unique("t")}`;
    const id = await fileReport(page, at, { title });
    try {
      await visit(page, path ?? `/issues/${id}`);
      await noHorizontalOverflow(page);
    } finally {
      await hide(title);
    }
  });
}

test("a long email address does not widen the users page on a phone", async ({ actor }) => {
  const visitor = await actor(null);
  const email = `firstname.middlename.lastname.rollnumber20231234567.${Date.now()}@students.university.test`;
  await visit(visitor, "/login");
  await visitor.getByRole("button", { name: "New here? Create an account" }).click();
  await visitor.locator("input[name=name]").fill("Long Email");
  await visitor.locator("input[name=email]").fill(email);
  await visitor.locator("input[name=password]").fill(PASSWORD);
  await pressAuth(visitor, () => visitor.getByRole("button", { name: "Create account", exact: true }).click());
  await visitor.waitForURL("**/citizen");

  const admin = await actor("admin", phone);
  await visit(admin, `/admin/users?q=${encodeURIComponent(email)}`);
  try {
    await noHorizontalOverflow(admin);
  } finally {
    await testDb().delete(user).where(eq(user.email, email));
  }
});
