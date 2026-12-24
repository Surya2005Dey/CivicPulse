import { expect, type Page } from "@playwright/test";
import { ACCOUNTS, unique, type LatLng, type Who } from "./fixtures";

export const PASSWORD = "Demo@12345"; // the published demo password, see src/lib/demo.ts
export const asset = (name: string) => `e2e/assets/${name}`;
export const ISSUE_URL = /\/issues\/[a-f0-9-]{36}$/;

/** Server-rendered controls ignore clicks until React has taken them over. */
export async function hydrated(page: Page) {
  await page.waitForFunction(() => {
    const controls = [...document.querySelectorAll("header button, main button, main input:not([type=hidden]), main select, main textarea")];
    return controls.every((el) => Object.keys(el).some((key) => key.startsWith("__react")));
  }, undefined, { timeout: 15_000 });
}

export async function visit(page: Page, url: string) {
  const response = await page.goto(url);
  await hydrated(page);
  return response;
}

/**
 * Presses a sign-in or sign-up button. Production allows three per ten seconds,
 * so a refused attempt is waited out and pressed again.
 */
export async function pressAuth(page: Page, press: () => Promise<unknown>) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const [response] = await Promise.all([
      page.waitForResponse((r) => /\/api\/auth\/sign-(in|up)\//.test(r.url())),
      press(),
    ]);
    if (response.status() !== 429) return response;
    const seconds = Number(response.headers()["x-retry-after"] ?? 10);
    await page.waitForTimeout((seconds + 1) * 1000);
  }
  throw new Error("Still rate limited after several tries.");
}

/** Creates a brand new citizen account through the login page and leaves the page signed in. */
export async function signUp(page: Page, name = "Test Citizen") {
  const email = `${unique("e2e").replace(" ", "-")}@civicpulse.test`;
  await visit(page, "/login");
  await page.getByRole("button", { name: "New here? Create an account" }).click();
  await page.locator("input[name=name]").fill(name);
  await page.locator("input[name=email]").fill(email);
  await page.locator("input[name=password]").fill(PASSWORD);
  await pressAuth(page, () => page.getByRole("button", { name: "Create account", exact: true }).click());
  await page.waitForURL("**/citizen");
  await hydrated(page);
  return { email, name };
}

export async function signInByForm(page: Page, email: string, password = PASSWORD) {
  await page.locator("input[name=email]").fill(email);
  await page.locator("input[name=password]").fill(password);
  return pressAuth(page, () => page.getByRole("button", { name: "Sign in", exact: true }).click());
}

export type ReportFields = {
  title: string;
  description?: string;
  category?: string;
  priority?: string;
  address?: string;
  file?: string;
};

export const reportButton = (page: Page) => page.getByRole("button", { name: /^(Submit report|No, report a new problem)$/ });

export async function fillReport(page: Page, fields: ReportFields) {
  if (fields.file) {
    await page.locator("input[name=media]").setInputFiles(asset(fields.file));
    await expect(page.getByText(/KB ready to upload/)).toBeVisible();
  }
  await page.locator("input[name=title]").fill(fields.title);
  await page.locator("textarea[name=description]").fill(fields.description ?? `${fields.title}. Filed by the browser tests.`);
  await page.locator("select[name=category]").selectOption(fields.category ?? "pothole");
  if (fields.priority) await page.locator("select[name=priority]").selectOption(fields.priority);
  if (fields.address) await page.locator("input[name=address]").fill(fields.address);
}

/** Files a report as a signed-in citizen standing at `at`. Returns the new issue's id. */
export async function fileReport(page: Page, at: LatLng, fields: ReportFields): Promise<string> {
  await page.context().setGeolocation({ latitude: at.lat, longitude: at.lng, accuracy: 8 });
  await visit(page, "/citizen/report");
  await expect(page.getByText(`Pin set at ${at.lat.toFixed(5)}, ${at.lng.toFixed(5)}`).or(page.getByText(/Accurate to about/))).toBeVisible();
  await fillReport(page, fields);
  await expect(page.getByText("Checking for the same problem nearby")).toHaveCount(0);
  await reportButton(page).click();
  await page.waitForURL(ISSUE_URL);
  await expect(page.getByRole("heading", { level: 1, name: fields.title })).toBeVisible();
  return page.url().split("/").pop()!;
}

/** The status badge at the top of an issue page. */
export const expectStatus = (page: Page, label: string) =>
  expect(page.locator("article > header").getByText(label, { exact: true })).toBeVisible();

export const section = (page: Page, heading: string) =>
  page.locator("section").filter({ has: page.getByRole("heading", { name: heading }) });

export const alertIn = (page: Page) => page.locator("main [role=alert]");

export async function verifyIssue(officer: Page, id: string) {
  await visit(officer, `/issues/${id}`);
  await officer.getByRole("button", { name: "Verify issue" }).click();
  await expectStatus(officer, "Verified");
}

export async function chooseWorker(officer: Page, name: string) {
  const select = officer.locator("select[name=workerId]");
  const value = await select.locator("option", { hasText: name }).getAttribute("value");
  await select.selectOption(value!);
}

export async function assignIssue(officer: Page, id: string, worker: Who = "worker") {
  await visit(officer, `/issues/${id}`);
  await chooseWorker(officer, ACCOUNTS[worker].name);
  await officer.getByRole("button", { name: /^(Assign|Reassign)$/ }).click();
  await expectStatus(officer, "Assigned");
  await expect(officer.locator("article > header")).toContainText(`assigned to ${ACCOUNTS[worker].name}`);
}

export async function startWork(worker: Page, id: string) {
  await visit(worker, `/issues/${id}`);
  await worker.getByRole("button", { name: "Start work" }).click();
  await expectStatus(worker, "In progress");
}

export async function markFixed(worker: Page, note?: string) {
  await worker.locator("input[name=media]").setInputFiles(asset("photo.jpg"));
  await expect(worker.getByText(/KB ready to upload/)).toBeVisible();
  if (note) await worker.locator("textarea[name=note]").fill(note);
  await worker.getByRole("button", { name: "Mark as fixed" }).click();
  await expectStatus(worker, "Fixed, awaiting proof");
}

/** Takes a freshly filed issue all the way to "Fixed, awaiting proof". */
export async function driveToFixed(officer: Page, worker: Page, id: string, who: Who = "worker") {
  await verifyIssue(officer, id);
  await assignIssue(officer, id, who);
  await startWork(worker, id);
  await markFixed(worker);
}

export async function noHorizontalOverflow(page: Page) {
  const result = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const wide: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>("body *")) {
      // Content inside a scrolling or clipping box does not widen the page.
      if (el.closest(".overflow-x-auto, .leaflet-container")) continue;
      const box = el.getBoundingClientRect();
      if (box.width && box.right > width + 1) wide.push(`${el.tagName.toLowerCase()}.${el.className} right=${Math.round(box.right)}`);
    }
    return { scroll: document.documentElement.scrollWidth, width, wide: wide.slice(0, 5) };
  });
  expect(result.scroll, `${page.url()} scrolls sideways: ${result.wide.join(" | ")}`).toBeLessThanOrEqual(result.width);
}
