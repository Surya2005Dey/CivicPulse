import { readFileSync } from "node:fs";
import { type Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { issues, user } from "../src/lib/schema";
import { testDb } from "./db";
import { ACCOUNTS, expect, spot, test, unique } from "./fixtures";
import {
  alertIn, asset, expectStatus, fileReport, fillReport, hydrated, ISSUE_URL, PASSWORD, pressAuth,
  reportButton, section, signInByForm, signUp, visit,
} from "./helpers";

const imageLoaded = (page: Page, label: string) =>
  expect.poll(() => page.getByRole("img", { name: label }).evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBeGreaterThan(0);

const filesChosen = (page: Page) => page.locator("input[name=media]").evaluate((el: HTMLInputElement) => el.files?.length ?? 0);

async function typedValuesSurvived(page: Page, title: string) {
  await expect(page.locator("input[name=title]")).toHaveValue(title);
  await expect(page.locator("textarea[name=description]")).toHaveValue(`${title}. Filed by the browser tests.`);
  await expect(page.locator("select[name=category]")).toHaveValue("pothole");
  await expect(page.locator("select[name=priority]")).toHaveValue("high");
  await expect(page.locator("input[name=address]")).toHaveValue("Corner shop");
  await expect(page.locator("input[name=lat]")).not.toHaveValue("");
  expect(await filesChosen(page)).toBe(1);
}

test("a visitor fills in a report, signs in when sending, and nothing is lost", async ({ actor, allowProblem }) => {
  allowProblem(/status of 401/);
  const at = spot();
  const page = await actor(null, { at });
  const title = unique("Visitor pothole");
  await visit(page, "/citizen/report");
  await expect(page.getByText("You will sign in or create an account when you submit.")).toBeVisible();
  await fillReport(page, { title, priority: "high", address: "Corner shop", file: "photo.jpg" });
  await reportButton(page).click();

  const panel = page.getByRole("form", { name: "Sign in to send your report" });
  await expect(panel).toBeVisible();
  await expect(reportButton(page)).toHaveCount(0);

  const sendWith = async (email: string, password: string) => {
    await panel.locator("input[name=email]").fill(email);
    await panel.locator("input[name=password]").fill(password);
    await pressAuth(page, () => panel.getByRole("button", { name: "Sign in and continue" }).click());
  };
  await sendWith(ACCOUNTS.citizen2.email, "Wrong@12345");
  await expect(panel.getByRole("alert")).toHaveText(/Invalid email or password/i);
  await typedValuesSurvived(page, title);

  await sendWith(ACCOUNTS.officer.email, PASSWORD);
  await expect(panel.getByRole("alert")).toContainText("Reporting needs a citizen account.");
  await typedValuesSurvived(page, title);
  expect((await page.request.get("/api/notifications/unread")).status()).toBe(401); // the staff login was undone

  await sendWith(ACCOUNTS.citizen2.email, PASSWORD);
  // Nothing is nearby, so the report goes straight out.
  await page.waitForURL(ISSUE_URL);
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await expect(page.getByRole("banner")).toContainText(ACCOUNTS.citizen2.name);
  await expect(page.getByText("Corner shop").first()).toBeVisible();
  await imageLoaded(page, "Before");
});

test("after signing up at submit, the duplicate check shows before anything is sent", async ({ actor }) => {
  const at = spot();
  const first = await actor("citizen", { at });
  const earlier = unique("Earlier pothole");
  await fileReport(first, at, { title: earlier });

  const page = await actor(null, { at });
  const title = unique("Second view of pothole");
  await visit(page, "/citizen/report");
  await fillReport(page, { title, priority: "high", address: "Corner shop", file: "photo.jpg" });
  await expect(page.getByText("Is this the same problem?")).toHaveCount(0); // visitors are not shown issues
  await reportButton(page).click();

  await page.getByRole("button", { name: "New here? Create an account" }).click();
  const panel = page.getByRole("form", { name: "Create a citizen account to send your report" });
  await panel.locator("input[name=name]").fill("Late Signer");
  await panel.locator("input[name=email]").fill(`${unique("late").replace(" ", "-")}@civicpulse.test`);
  await panel.locator("input[name=password]").fill(PASSWORD);
  await pressAuth(page, () => panel.getByRole("button", { name: "Create account and continue" }).click());

  await expect(page.getByText("You are signed in. Your report has not been sent yet.")).toBeVisible();
  await expect(page.getByRole("link", { name: earlier })).toBeVisible();
  await expect(page.getByRole("banner")).toContainText("Late Signer · citizen");
  await typedValuesSurvived(page, title);
  expect(await testDb().$count(issues, eq(issues.title, title))).toBe(0);

  await reportButton(page).click();
  await page.waitForURL(ISSUE_URL);
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await imageLoaded(page, "Before");
});

test("a photo report is stored as a JPEG and shown on the issue", async ({ actor }) => {
  const at = spot();
  const page = await actor("citizen", { at });
  await fileReport(page, at, { title: unique("PNG photo report"), file: "photo.png" });
  await imageLoaded(page, "Before");
  const src = await page.getByRole("img", { name: "Before" }).getAttribute("src");
  const media = await page.request.get(src!);
  expect(media.headers()["content-type"]).toBe("image/jpeg");

  const stranger = await actor(null);
  expect((await stranger.request.get(src!)).status()).toBe(401);
});

for (const file of ["clip.mp4", "clip.webm"]) {
  test(`a video report (${file}) plays on the issue page`, async ({ actor }) => {
    const at = spot();
    const page = await actor("citizen", { at });
    await fileReport(page, at, { title: unique("Video report"), file });
    const video = page.locator("video");
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThan(0);
    expect(await video.evaluate((v: HTMLVideoElement) => v.videoWidth)).toBe(96);
    const media = await page.request.get((await video.getAttribute("src"))!);
    expect(media.headers()["content-type"]).toBe(file.endsWith("mp4") ? "video/mp4" : "video/webm");
    if (file.endsWith("mp4")) {
      expect(readFileSync(asset(file)).includes("loci")).toBe(true);
      expect((await media.body()).includes("loci")).toBe(false); // location box blanked
    }
  });
}

test("stored videos answer range requests, which iPhones need to play them", async ({ actor }) => {
  const at = spot();
  const page = await actor("citizen", { at });
  await fileReport(page, at, { title: unique("Range video"), file: "clip.mp4" });
  const src = await page.locator("video").getAttribute("src");
  const part = await page.request.get(src!, { headers: { Range: "bytes=0-1" } });
  expect(part.status()).toBe(206);
});

test("files that are too big or not media are refused and typed text is kept", async ({ actor }) => {
  const at = spot();
  const page = await actor("citizen", { at });
  await visit(page, "/citizen/report");
  const title = unique("Bad file report");

  const big = Buffer.alloc(4 * 1024 * 1024 + 10);
  big.write("\0\0\0\x18ftypisom", 0, "latin1");
  await page.locator("input[name=media]").setInputFiles({ name: "big.mp4", mimeType: "video/mp4", buffer: big });
  await expect(page.getByText("That file is too large. The limit is 4 MB.")).toBeVisible();
  expect(await filesChosen(page)).toBe(0);

  await fillReport(page, { title });
  await page.locator("input[name=media]").setInputFiles({ name: "notes.mp4", mimeType: "video/mp4", buffer: Buffer.from("this is only some text, not a video") });
  await expect(page.getByText("Checking for the same problem nearby")).toHaveCount(0);
  await reportButton(page).click();
  await expect(alertIn(page)).toHaveText("Only JPG, PNG, WebP, MP4 and WebM files are allowed.");
  await expect(page.locator("input[name=title]")).toHaveValue(title);
  expect(await filesChosen(page)).toBe(1);
  expect(await testDb().$count(issues, eq(issues.title, title))).toBe(0);
});

test("server-side validation errors are shown and keep what was typed", async ({ actor }) => {
  const at = spot();
  const page = await actor("citizen", { at });
  await visit(page, "/citizen/report");
  await fillReport(page, { title: "      ", description: "A long enough description of it.", file: "photo.jpg" });
  await expect(page.getByText("Checking for the same problem nearby")).toHaveCount(0);
  await reportButton(page).click();
  await expect(alertIn(page)).toHaveText("Title needs at least 5 characters.");
  await expect(page.locator("textarea[name=description]")).toHaveValue("A long enough description of it.");
  expect(await filesChosen(page)).toBe(1);
});

test("allowed location sets the pin by itself", async ({ actor }) => {
  const at = spot();
  const page = await actor("citizen", { at });
  await visit(page, "/citizen/report");
  await expect(page.locator("input[name=lat]")).toHaveValue(String(at.lat));
  await expect(page.locator("input[name=lng]")).toHaveValue(String(at.lng));
  await expect(page.getByText("Accurate to about 8 m.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Problem location" })).toBeVisible();
});

test("denied location: the pin is placed on the map by hand", async ({ actor }) => {
  const page = await actor("citizen");
  await visit(page, "/citizen/report");
  await expect(page.getByText("We could not get your location automatically.")).toBeVisible();
  await page.getByRole("button", { name: "Use my location" }).click();
  await expect(page.getByText("Location permission was denied.")).toBeVisible();

  const title = unique("Hand placed pin");
  await fillReport(page, { title, category: "drainage" });
  await reportButton(page).click();
  await expect(alertIn(page)).toHaveText("Set the location first: click the map where the problem is.");

  // Away from the seeded sample issues, so no duplicate is offered.
  await page.locator(".leaflet-container").click({ position: { x: 40, y: 250 } });
  await expect(page.getByText(/Pin set at/)).toBeVisible();
  await expect(alertIn(page)).toHaveCount(0);
  await expect(page.getByText("Checking for the same problem nearby")).toHaveCount(0);
  await reportButton(page).click();
  await page.waitForURL(ISSUE_URL);
  await expectStatus(page, "Submitted");
  await expect(section(page, "History")).toContainText("Citizen");
});

test("double-clicking submit files one issue", async ({ actor }) => {
  const at = spot();
  const page = await actor("citizen", { at });
  const title = unique("Double click report");
  await visit(page, "/citizen/report");
  await fillReport(page, { title });
  await expect(page.getByText(/Accurate to about/)).toBeVisible();
  await expect(page.getByText("Checking for the same problem nearby")).toHaveCount(0);
  await reportButton(page).dblclick();
  await page.waitForURL(ISSUE_URL);
  await expect.poll(() => testDb().$count(issues, eq(issues.title, title))).toBe(1);
});

test("a signed-in citizen keeps the photo when the session has ended", async ({ actor }) => {
  const at = spot();
  const page = await actor(null, { at });
  await visit(page, "/login");
  await signInByForm(page, ACCOUNTS.citizen2.email);
  await page.waitForURL("**/citizen");
  await visit(page, "/citizen/report");
  await hydrated(page);
  const title = unique("Expired session report");
  await fillReport(page, { title, file: "photo.jpg" });
  await expect(page.getByText("Checking for the same problem nearby")).toHaveCount(0);
  await page.context().clearCookies();
  await reportButton(page).click();
  await expect(page.getByRole("form", { name: "Sign in to send your report" })).toBeVisible();
  await expect(page.locator("input[name=title]")).toHaveValue(title);
  expect(await filesChosen(page)).toBe(1);
});

test("someone who already supports the nearby issue is not offered it again after signing in", async ({ actor }) => {
  const at = spot();
  const first = await actor("citizen", { at });
  const earlier = unique("Mine already");
  await fileReport(first, at, { title: earlier });

  const page = await actor(null, { at });
  await visit(page, "/citizen/report");
  await fillReport(page, { title: unique("Same person again") });
  await reportButton(page).click();
  const panel = page.getByRole("form", { name: "Sign in to send your report" });
  await panel.locator("input[name=email]").fill(ACCOUNTS.citizen.email);
  await panel.locator("input[name=password]").fill(PASSWORD);
  await pressAuth(page, () => panel.getByRole("button", { name: "Sign in and continue" }).click());
  await expect(page.getByText("You are signed in. Your report has not been sent yet.")).toBeVisible();
  await expect(page.locator("li").filter({ hasText: earlier })).toContainText("You already support this");
  await expect(page.getByRole("button", { name: "Yes, support this one" })).toHaveCount(0);
});

test("the eleventh report in an hour is refused with a message", async ({ actor }) => {
  const at = spot();
  const page = await actor(null, { at });
  const { email } = await signUp(page, "Busy Reporter");
  const [reporter] = await testDb().select().from(user).where(eq(user.email, email));
  const [sample] = await testDb().select().from(issues).limit(1);
  await testDb()
    .insert(issues)
    .values(
      Array.from({ length: 10 }, () => ({
        ...sample, id: undefined, title: "Filler for the hourly limit", status: "rejected" as const,
        reporterId: reporter.id, createdAt: new Date(),
      })),
    );
  try {
    await visit(page, "/citizen/report");
    const title = unique("One too many");
    await fillReport(page, { title, file: "photo.jpg" });
    await expect(page.getByText(/Accurate to about/)).toBeVisible();
    await expect(page.getByText("Checking for the same problem nearby")).toHaveCount(0);
    await reportButton(page).click();
    await expect(alertIn(page)).toHaveText("You have filed many reports in the last hour. Please try again later.");
    await expect(page.locator("input[name=title]")).toHaveValue(title);
  } finally {
    await testDb().delete(issues).where(eq(issues.title, "Filler for the hourly limit"));
  }
});
