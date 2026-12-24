import { localUrl } from "../tests/local-postgres";

// The test run has its own port and database, so it never touches the developer's data.
// Set E2E_PORT if another program already uses 3200.
export const E2E_PORT = Number(process.env.E2E_PORT) || 3200;
export const BASE_URL = `http://localhost:${E2E_PORT}`;
export const E2E_DB_NAME = "civicpulse_e2e";
// Set E2E_DATABASE_URL to run against a hosted database of that name, such as a Neon branch.
export const E2E_DATABASE_URL = process.env.E2E_DATABASE_URL || localUrl(E2E_DB_NAME);
export const CRON_SECRET = "e2e-only-cron-secret";

/** Given to the build, the server and the seed. These win over .env.local. */
export const E2E_ENV: Record<string, string> = {
  DATABASE_URL: E2E_DATABASE_URL,
  DATABASE_URL_UNPOOLED: E2E_DATABASE_URL,
  BETTER_AUTH_URL: BASE_URL,
  BETTER_AUTH_SECRET: "e2e-only-secret-not-used-anywhere-else-000000000000",
  CRON_SECRET,
  NEXT_PUBLIC_DEMO_LOGINS: "true",
  // Never send real mail or upload to a real account from a test run.
  RESEND_API_KEY: "",
  EMAIL_FROM: "",
  CLOUDINARY_CLOUD_NAME: "",
  CLOUDINARY_API_KEY: "",
  CLOUDINARY_API_SECRET: "",
};
