import path from "node:path";
import { defineConfig } from "vitest/config";
import { localUrl } from "./tests/local-postgres";

// Tests use their own database, never the app's.
const url = process.env.TEST_DATABASE_URL || localUrl("civicpulse_test");

export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  test: {
    include: ["tests/**/*.test.ts"],
    fileParallelism: false,
    env: { DATABASE_URL: url, DATABASE_URL_UNPOOLED: url },
    globalSetup: "./tests/global-setup.ts",
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
