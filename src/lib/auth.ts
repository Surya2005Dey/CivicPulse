import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { MAX_NAME_LENGTH } from "./constants";
import { db } from "./db";
import { emailConfigured, sendEmail } from "./email";
import { account, session, user, verification } from "./schema";

function cleanName(value: unknown) {
  const name = typeof value === "string" ? value.replaceAll("\0", "").trim() : "";
  if (!name || name.length > MAX_NAME_LENGTH) {
    throw new APIError("BAD_REQUEST", { message: `Enter a name of 1 to ${MAX_NAME_LENGTH} characters.` });
  }
  return name;
}

export const auth = betterAuth({
  database: drizzleAdapter(db, { provider: "pg", schema: { user, session, account, verification }, transaction: true }),
  emailAndPassword: { enabled: true, minPasswordLength: 8 },
  // Signing in works without it, but notification emails only go to verified addresses.
  ...(emailConfigured() && {
    emailVerification: {
      sendOnSignUp: true,
      sendVerificationEmail: async ({ user, url }: { user: { email: string }; url: string }) => {
        // No user-chosen text in here, so it cannot be used to send someone a message.
        await sendEmail(user.email, "Confirm your email for CivicPulse", `Open this link to get updates by email:\n${url}\n\nIf you did not sign up, ignore this message.\n`);
      },
    },
  }),
  // Sign-up and update-user accept any JSON, so the name is checked before it is stored.
  databaseHooks: {
    user: {
      create: { before: async (user) => ({ data: { ...user, name: cleanName(user.name) } }) },
      update: {
        before: async (user) => (user.name === undefined ? undefined : { data: { ...user, name: cleanName(user.name) } }),
      },
    },
  },
  user: {
    additionalFields: {
      // input: false means nobody can choose their own role while signing up.
      role: { type: "string", defaultValue: "citizen", input: false },
      departmentKey: { type: "string", required: false, input: false },
    },
  },
  plugins: [nextCookies()], // keep last, so server actions can set cookies
});
