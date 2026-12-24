import { issues } from "../src/lib/schema";
import { testDb } from "./db";
import { ACCOUNTS, expect, test, type Who } from "./fixtures";
import { visit } from "./helpers";

const CITIZEN = ["/citizen", "/citizen/map"];
const REPORT = ["/citizen/report"];
const STAFF = ["/officer", "/officer/map", "/admin/analytics"];
const WORKER = ["/worker"];
const ADMIN = ["/admin", "/admin/departments", "/admin/areas", "/admin/users"];

const FORBIDDEN: Record<"citizen" | "officer" | "worker" | "admin", string[]> = {
  citizen: [...STAFF, ...WORKER, ...ADMIN],
  officer: [...CITIZEN, ...REPORT, ...WORKER, ...ADMIN],
  worker: [...CITIZEN, ...REPORT, ...STAFF, ...ADMIN],
  admin: [...CITIZEN, ...REPORT, ...WORKER],
};

for (const [who, urls] of Object.entries(FORBIDDEN) as [Who, string[]][]) {
  test(`a ${who} is sent home from other roles' pages`, async ({ actor }) => {
    const page = await actor(who);
    for (const url of urls) {
      await page.goto(url);
      await expect(page, url).toHaveURL(new RegExp(`${ACCOUNTS[who].home}$`));
    }
    // The header only offers pages this role may open.
    const links = await page.locator("header nav a").evaluateAll((all) => all.map((a) => a.getAttribute("href")!));
    for (const href of links) {
      await page.goto(href);
      if (href !== "/") await expect(page, href).toHaveURL(new RegExp(`${href}$`));
    }
  });
}

test("signed-out visitors are sent to sign in", async ({ page }) => {
  const [issue] = await testDb().select().from(issues).limit(1);
  for (const url of [...CITIZEN, ...STAFF, ...WORKER, ...ADMIN, "/notifications", `/issues/${issue.id}`]) {
    await page.goto(url);
    await expect(page, url).toHaveURL(/\/login$/);
  }
});

test("an unknown issue shows a not-found page", async ({ actor, allowProblem }) => {
  allowProblem(/status of 404/);
  const page = await actor("citizen");
  for (const id of ["000000000000000000000000", "not-an-id"]) {
    const response = await visit(page, `/issues/${id}`);
    expect(response!.status()).toBe(404);
    await expect(page.getByText("This page could not be found.")).toBeVisible();
  }
  expect((await page.request.get("/api/media/000000000000000000000000")).status()).toBe(404);
});
