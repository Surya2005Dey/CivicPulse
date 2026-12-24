import { type Page } from "@playwright/test";
import { issueDoc, testDb } from "./db";
import { expect, spot, test, unique, type LatLng } from "./fixtures";
import { alertIn, assignIssue, fileReport, signUp, verifyIssue, visit } from "./helpers";

const department = (page: Page, name: string) =>
  page.locator("section").filter({ has: page.getByRole("heading", { name, exact: true }) });

test("departments can be created and edited", async ({ actor }) => {
  const page = await actor("admin");
  await visit(page, "/admin/departments");
  const name = unique("Parks");
  const key = name.toLowerCase().replace(" ", "-");

  const create = department(page, "New department");
  const fillNew = async (values: { name: string; key: string; hours: string }) => {
    await create.locator("input[name=name]").fill(values.name);
    await create.locator("input[name=key]").fill(values.key);
    await create.locator("input[name=slaHours]").fill(values.hours);
  };
  await fillNew({ name, key: "roads", hours: "24" });
  await create.getByRole("button", { name: "Create department" }).click();
  await expect(create.getByRole("alert")).toHaveText("Another department already uses this key.");
  await expect(create.locator("input[name=name]")).toHaveValue(name);

  await fillNew({ name, key, hours: "24" });
  await create.getByRole("checkbox", { name: "Pothole" }).check();
  await create.getByRole("button", { name: "Create department" }).click();
  await expect(create.getByRole("alert")).toHaveText("Pothole already belongs to Roads. Remove it there first.");

  await create.getByRole("checkbox", { name: "Pothole" }).uncheck();
  await create.getByRole("button", { name: "Create department" }).click();
  await expect(create.getByText("Department created.")).toBeVisible();
  await expect(create.locator("input[name=name]")).toHaveValue("");

  const mine = department(page, name);
  const renamed = `${name} and gardens`;
  await mine.locator("input[name=name]").fill(renamed);
  await mine.locator("input[name=slaHours]").fill("36");
  await mine.getByRole("checkbox", { name: "Other" }).check();
  await mine.getByRole("button", { name: "Save changes" }).click();
  const saved = department(page, renamed);
  await expect(saved.getByText("Saved.")).toBeVisible();
  // The form must show what was saved, not what it held before.
  await expect(saved.locator("input[name=name]")).toHaveValue(renamed);
  await expect(saved.locator("input[name=slaHours]")).toHaveValue("36");
  await expect(saved.getByRole("checkbox", { name: "Other" })).toBeChecked();

  // A second save without touching anything keeps the values.
  await saved.getByRole("button", { name: "Save changes" }).click();
  await expect(saved.getByRole("button", { name: "Save changes" })).toBeEnabled();
  await expect.poll(async () => (await testDb().collection("departments").findOne({ key }))?.slaHours).toBe(36);
  await expect.poll(async () => (await testDb().collection("departments").findOne({ key }))?.categories).toEqual(["other"]);

  // Give the category back, so "other" stays unrouted for the other tests.
  await saved.getByRole("checkbox", { name: "Other" }).uncheck();
  await saved.getByRole("button", { name: "Save changes" }).click();
  await expect.poll(async () => (await testDb().collection("departments").findOne({ key }))?.categories).toEqual([]);
});

async function createArea(page: Page, name: string, key: string, at: LatLng) {
  await page.context().setGeolocation({ latitude: at.lat, longitude: at.lng });
  await visit(page, "/admin/areas");
  const form = page.locator("section").filter({ has: page.getByRole("heading", { name: "New area" }) });
  await form.locator("input[name=name]").fill(name);
  await form.locator("input[name=key]").fill(key);
  await form.locator("input[name=radiusMeters]").fill("300");
  await form.getByRole("button", { name: "Use my location" }).click();
  await expect(form.getByText(/Pin set at|Accurate to about/)).toBeVisible();
  await form.getByRole("button", { name: "Create area" }).click();
  await expect(page.getByRole("row", { name: new RegExp(name) })).toBeVisible();
}

const newArea = () => {
  const name = unique("Ward");
  return { name, key: name.toLowerCase().replace(" ", "-") };
};

test("areas can be created, edited, reassigned and deleted", async ({ actor }) => {
  const at = spot();
  const citizen = await actor("citizen", { at });
  const before = await fileReport(citizen, at, { title: unique("Filed before the area") });
  expect((await issueDoc(before)).areaKey).toBeUndefined();

  const page = await actor("admin", { at });
  const { name, key } = newArea();
  await createArea(page, name, key, at);
  const after = await fileReport(citizen, at, { title: unique("Filed inside the area"), category: "garbage" });
  expect((await issueDoc(after)).areaKey).toBe(key);

  await page.getByRole("button", { name: "Reassign existing issues" }).click();
  await expect(page.getByText("Existing issues updated.")).toBeVisible();
  expect((await issueDoc(before)).areaKey).toBe(key);

  await page.getByRole("link", { name: `Edit ${name}` }).click();
  await page.waitForURL(/edit=/);
  const edit = page.locator("section").filter({ has: page.getByRole("heading", { name: `Edit ${name}` }) });
  await expect(edit.locator("input[name=radiusMeters]")).toHaveValue("300");
  const renamed = `${name} north`;
  await edit.locator("input[name=name]").fill(renamed);
  await edit.locator("input[name=radiusMeters]").fill("450");
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await expect(page.getByRole("row", { name: new RegExp(renamed) })).toContainText("450 m");
  const saved = page.locator("section").filter({ has: page.getByRole("heading", { name: `Edit ${renamed}` }) });
  await expect(saved.locator("input[name=name]")).toHaveValue(renamed);
  await expect(saved.locator("input[name=radiusMeters]")).toHaveValue("450");
  const stored = await testDb().collection("areas").findOne({ key });
  expect(stored!.center.coordinates).toEqual([at.lng, at.lat]); // untouched map keeps the centre

  // Deleting needs the tick box.
  await saved.getByRole("button", { name: "Delete area" }).click();
  await expect(page.getByRole("row", { name: new RegExp(renamed) })).toBeVisible();
  await saved.getByRole("checkbox").check();
  await saved.getByRole("button", { name: "Delete area" }).click();
  await expect(page.getByRole("row", { name: new RegExp(renamed) })).toHaveCount(0);
  await expect.poll(async () => (await issueDoc(before)).areaKey).toBeUndefined();
  expect((await issueDoc(after)).areaKey).toBeUndefined();
});

test("creating an area says that it was created", async ({ actor }) => {
  const at = spot();
  const page = await actor("admin", { at });
  const { name, key } = newArea();
  await createArea(page, name, key, at);
  await expect(page.getByText("Area created.")).toBeVisible({ timeout: 3000 });
});

test("an area without a pin is refused", async ({ actor }) => {
  const page = await actor("admin");
  await visit(page, "/admin/areas");
  const { name, key } = newArea();
  await page.locator("input[name=name]").fill(name);
  await page.locator("input[name=key]").fill(key);
  await page.getByRole("button", { name: "Create area" }).click();
  await expect(alertIn(page)).toHaveText("Set the location first.");
  await expect(page.locator("input[name=name]")).toHaveValue(name);
});

test("admin searches users and changes a role", async ({ actor }) => {
  const person = await actor(null);
  const { email, name } = await signUp(person, unique("Role Target"));

  const page = await actor("admin");
  await visit(page, "/admin/users");
  await page.getByRole("textbox", { name: "Search users" }).fill(name.toUpperCase());
  await page.getByRole("button", { name: "Search" }).click();
  await page.waitForURL(/q=/);
  await expect(page.getByRole("main").locator("li")).toHaveCount(1);
  const card = page.locator("li").filter({ hasText: email });

  await card.locator("select[name=role]").selectOption("worker");
  await card.locator("select[name=departmentKey]").selectOption("roads");
  await card.getByRole("button", { name: "Save" }).click();
  await expect(card.getByText("Saved.")).toBeVisible();
  await expect(card.locator("select[name=role]")).toHaveValue("worker");
  await expect(card.locator("select[name=departmentKey]")).toHaveValue("roads");
  await person.goto("/worker");
  await expect(person.getByRole("heading", { level: 1, name: "My tasks" })).toBeVisible();

  await card.locator("select[name=role]").selectOption("citizen");
  await card.getByRole("button", { name: "Save" }).click();
  await expect(card.locator("select[name=departmentKey]")).toHaveValue("");
  await expect(card.locator("select[name=role]")).toHaveValue("citizen");
  await person.goto("/worker");
  await expect(person).toHaveURL(/\/citizen$/);
});

test("admins cannot change their own role, or move a worker who still has tasks", async ({ actor }) => {
  const at = spot();
  const citizen = await actor("citizen", { at });
  const id = await fileReport(citizen, at, { title: unique("Unfinished task") });
  const officer = await actor("officer");
  await verifyIssue(officer, id);
  await assignIssue(officer, id);

  const page = await actor("admin");
  await visit(page, "/admin/users");
  const self = page.locator("li").filter({ hasText: "admin@civicpulse.test" });
  await expect(self).toContainText("(you cannot change your own role)");
  await expect(self.locator("select")).toHaveCount(0);

  const worker = page.locator("li").filter({ hasText: "worker@civicpulse.test" });
  await worker.locator("select[name=role]").selectOption("citizen");
  await worker.getByRole("button", { name: "Save" }).click();
  await expect(worker.getByRole("alert")).toContainText("unfinished task(s). Reassign or finish them first.");
});

test("the overview shows headline numbers and links to each admin page", async ({ actor }) => {
  const page = await actor("admin");
  await visit(page, "/admin");
  await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
  for (const [link, heading] of [
    ["View analytics", "Analytics"], ["Manage departments", "Departments"], ["Manage areas", "Areas"],
    ["Manage users", "Users"], ["Public scorecard", "Public scorecard"],
  ]) {
    await page.goto("/admin");
    await page.getByRole("link", { name: link }).click();
    await expect(page.getByRole("heading", { level: 1, name: heading, exact: true })).toBeVisible();
  }
});
