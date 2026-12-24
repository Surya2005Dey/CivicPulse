import { ACCOUNTS, expect, stateFile, test, type Who } from "./fixtures";
import { hydrated, pressAuth, visit } from "./helpers";

// Each demo account signs in once, through its one-click button, and the session is reused.
for (const who of Object.keys(ACCOUNTS) as Who[]) {
  test(`sign in as ${who} with the demo button`, async ({ page }) => {
    const account = ACCOUNTS[who];
    await visit(page, "/login");
    await pressAuth(page, () => page.getByRole("button", { name: account.name, exact: true }).click());
    await page.waitForURL(`**${account.home}`);
    await hydrated(page);
    await expect(page.getByRole("banner")).toContainText(account.name);
    await page.context().storageState({ path: stateFile(who) });
  });
}
