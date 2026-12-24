import { ACCOUNTS, expect, test, unique, type Who } from "./fixtures";
import { alertIn, hydrated, PASSWORD, pressAuth, signInByForm, signUp, visit } from "./helpers";

test("sign up, sign out and sign in again", async ({ page }) => {
  const { email, name } = await signUp(page, "Priya Test");
  await expect(page.getByRole("banner")).toContainText("Priya Test · citizen");
  await expect(page.getByText("You have not reported or supported any problem yet.")).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL("**/login");
  await hydrated(page);
  await expect(page.getByRole("banner").getByRole("link", { name: "Sign in" })).toBeVisible();
  await expect(page.getByRole("banner")).not.toContainText(name);
  await page.goto("/citizen");
  await expect(page).toHaveURL(/\/login$/);

  await hydrated(page);
  await signInByForm(page, email);
  await page.waitForURL("**/citizen");
  await expect(page.getByRole("banner")).toContainText("Priya Test · citizen");
});

test("a wrong password and an already used email show an error", async ({ page, allowProblem }) => {
  allowProblem(/status of (401|422)/);
  await visit(page, "/login");
  await signInByForm(page, ACCOUNTS.citizen.email, "Wrong@12345");
  await expect(alertIn(page)).toHaveText(/Invalid email or password/i);
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.locator("input[name=email]")).toHaveValue(ACCOUNTS.citizen.email);
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeEnabled();

  await page.getByRole("button", { name: "New here? Create an account" }).click();
  await page.locator("input[name=name]").fill("Copy Cat");
  await page.locator("input[name=password]").fill(PASSWORD);
  await pressAuth(page, () => page.getByRole("button", { name: "Create account", exact: true }).click());
  await expect(alertIn(page)).toHaveText(/already exists/i);
  await expect(page).toHaveURL(/\/login$/);
});

test("signed-in people are sent to their own home from / and /login", async ({ actor }) => {
  for (const who of ["citizen", "officer", "worker", "admin"] as Who[]) {
    const page = await actor(who);
    for (const url of ["/", "/login"]) {
      await page.goto(url);
      await expect(page).toHaveURL(new RegExp(`${ACCOUNTS[who].home}$`));
    }
  }
});

test("the visitor home page offers reporting and the scorecard", async ({ page }) => {
  await visit(page, "/");
  await expect(page.getByRole("heading", { level: 1, name: "Report it. Fix it. Prove it." })).toBeVisible();
  await page.getByRole("main").getByRole("link", { name: "Report a problem" }).click();
  await expect(page).toHaveURL(/\/citizen\/report$/);
  await page.goto("/");
  await page.getByRole("link", { name: "See the public scorecard" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Public scorecard" })).toBeVisible();
});

test("pressing Sign in before the page has loaded does not put the password in the address", async ({ actor }) => {
  const page = await actor(null, { javaScriptEnabled: false });
  await page.goto("/login");
  const secret = unique("Secret").replace(" ", "-");
  await page.locator("input[name=email]").fill("someone@civicpulse.test");
  await page.locator("input[name=password]").fill(secret);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForLoadState("load");
  expect(page.url()).not.toContain(secret);
});
