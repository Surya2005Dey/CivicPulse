import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { nextCookies } from "better-auth/next-js";
import { getAuthDb } from "./db";
import { emailConfigured, sendEmail } from "./email";

export const auth = betterAuth({
  database: mongodbAdapter(getAuthDb()),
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
  user: {
    additionalFields: {
      // input: false means nobody can choose their own role while signing up.
      role: { type: "string", defaultValue: "citizen", input: false },
      departmentKey: { type: "string", required: false, input: false },
    },
  },
  plugins: [nextCookies()], // keep last, so server actions can set cookies
});
