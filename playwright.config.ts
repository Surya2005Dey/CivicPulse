import { defineConfig } from "@playwright/test";
import { BASE_URL, E2E_ENV, E2E_PORT } from "./e2e/env";

const channel = process.env.E2E_CHANNEL || "msedge";

export default defineConfig({
  testDir: "./e2e",
  // One database and one server, so tests run one at a time.
  workers: 1,
  fullyParallel: false,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  reporter: [["list"], ["html", { open: "never" }]],
  globalSetup: "./e2e/global-setup.ts",
  use: {
    baseURL: BASE_URL,
    channel,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
  },
  projects: [
    { name: "sign-in", testMatch: /auth\.setup\.ts/ },
    { name: "app", testMatch: /.*\.spec\.ts/, dependencies: ["sign-in"] },
  ],
  webServer: {
    command: `npm run build && npx next start -p ${E2E_PORT}`,
    // Answers 401 without opening the database, which global setup is about to drop.
    url: `${BASE_URL}/api/cron/sweep`,
    env: E2E_ENV,
    reuseExistingServer: false,
    timeout: 600_000,
  },
});
