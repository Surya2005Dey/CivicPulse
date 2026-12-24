import { type Page } from "@playwright/test";
import { expect, north, spot, test, unique } from "./fixtures";
import { fileReport, ISSUE_URL, verifyIssue, visit } from "./helpers";

const filter = (page: Page, label: string) => page.locator("label").filter({ hasText: label }).locator("select");
const card = (page: Page, title: string) => page.getByRole("main").getByRole("link", { name: new RegExp(title) });

test("map filters by category, priority, status and distance", async ({ actor }) => {
  const at = spot();
  const citizen = await actor("citizen", { at });
  const hole = unique("Map hole");
  const bin = unique("Map bin");
  await fileReport(citizen, at, { title: hole, category: "pothole", priority: "high" });
  const binId = await fileReport(citizen, north(at, 120), { title: bin, category: "garbage", priority: "low" });
  const officer = await actor("officer");
  await verifyIssue(officer, binId);

  await citizen.context().setGeolocation({ latitude: at.lat, longitude: at.lng });
  await visit(citizen, "/citizen/map");
  await expect(filter(citizen, "Status")).toHaveValue("unresolved");
  await filter(citizen, "Distance from me").selectOption("0.5");
  await expect(citizen.getByText("2 issues shown")).toBeVisible();
  // two pins, the circle of the search radius and the "you are here" dot
  await expect(citizen.locator(".leaflet-interactive")).toHaveCount(4);

  await filter(citizen, "Category").selectOption("garbage");
  await expect(citizen.getByText("1 issue shown")).toBeVisible();
  await expect(card(citizen, bin)).toBeVisible();
  await expect(card(citizen, hole)).toHaveCount(0);

  await filter(citizen, "Category").selectOption("");
  await filter(citizen, "Priority").selectOption("high");
  await expect(card(citizen, hole)).toBeVisible();
  await expect(card(citizen, bin)).toHaveCount(0);

  await filter(citizen, "Priority").selectOption("");
  await filter(citizen, "Status").selectOption("verified");
  await expect(card(citizen, bin)).toBeVisible();
  await expect(card(citizen, hole)).toHaveCount(0);

  await filter(citizen, "Status").selectOption("confirmed");
  await expect(citizen.getByText("0 issues shown")).toBeVisible();
  await expect(citizen.getByText("No issues match these filters.")).toBeVisible();

  await filter(citizen, "Status").selectOption("verified");
  await citizen.locator(".leaflet-marker-pane, .leaflet-overlay-pane").first().waitFor({ state: "attached" });
  await citizen.locator('.leaflet-interactive[fill="#64748b"]').click({ force: true });
  const popup = citizen.locator(".leaflet-popup");
  await expect(popup).toContainText(bin);
  await popup.getByRole("link", { name: "View issue" }).click();
  await citizen.waitForURL(ISSUE_URL);
  await expect(citizen.getByRole("heading", { level: 1, name: bin })).toBeVisible();
});

test("asking for distance without location permission explains and keeps any distance", async ({ actor }) => {
  const page = await actor("citizen");
  await visit(page, "/citizen/map");
  const before = await page.getByText(/issues? shown/).textContent();
  await filter(page, "Distance from me").selectOption("1");
  await expect(page.getByText("Location permission was denied.")).toBeVisible();
  await expect(filter(page, "Distance from me")).toHaveValue("0");
  await expect(page.getByText(/issues? shown/)).toHaveText(before!);
});

test("leaving an issue page while its map is still zooming throws no error", async ({ actor }) => {
  const at = spot();
  const page = await actor("citizen", { at });
  const title = unique("Quick leaver");
  await fileReport(page, at, { title });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));

  await visit(page, "/citizen");
  // Press Back the moment the issue page's map starts its zoom.
  await page.evaluate(() => {
    new MutationObserver((_, observer) => {
      if (!document.querySelector(".leaflet-zoom-anim")) return;
      observer.disconnect();
      history.back();
    }).observe(document.body, { subtree: true, childList: true, attributes: true });
  });
  await page.getByRole("link", { name: new RegExp(title) }).click();
  await expect(page.getByRole("heading", { level: 1, name: "My issues" })).toBeVisible();
  await expect(page.locator(".leaflet-container")).toHaveCount(0);
  await page.waitForTimeout(600); // the animation's own timer is 250 ms
  expect(errors).toEqual([]);
});
