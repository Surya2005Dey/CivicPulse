import { after } from "next/server";
import { db } from "./db";
import { emailConfigured, sendEmail } from "./email";
import { notifications } from "./schema";
import { getUserById } from "./users";

/** For steps after a change is saved: a failure is logged, not reported as if the change failed. */
export async function bestEffort(step: () => Promise<unknown>) {
  try {
    await step();
  } catch (error) {
    console.error("follow-up after saving failed", error);
  }
}

/** Creates an in-app notification for each user. Never throws: a failed notice must not undo the change. */
export async function notify(userIds: (string | undefined | null)[], issueId: string, message: string) {
  const ids = [...new Set(userIds.filter((id): id is string => Boolean(id)))];
  if (ids.length === 0) return;
  try {
    await db.insert(notifications).values(ids.map((userId) => ({ userId, issueId, message })));
  } catch (error) {
    console.error("notify failed", error);
  }
  queueEmail(ids, issueId, message);
}

/** Email is optional and best effort. It runs after the response, so the person who clicked never waits. */
function queueEmail(userIds: string[], issueId: string, message: string) {
  if (!emailConfigured()) return;
  const task = () => sendEmails(userIds, issueId, message).catch((error) => console.error("email failed", error));
  try {
    after(task);
  } catch {
    void task(); // no request to run after (a script or a test)
  }
}

// Resend allows 10 requests a second by default.
const PAUSE_MS = 120;

async function sendEmails(userIds: string[], issueId: string, message: string) {
  const users = await Promise.all(userIds.map((id) => getUserById(id)));
  // Only addresses their owner has verified, so nobody can sign someone else up for mail.
  const addresses = users.flatMap((user) => (user?.emailVerified ? [user.email] : []));
  const site = process.env.BETTER_AUTH_URL?.replace(/\/+$/, "");
  const link = site ? `\n\nSee the issue: ${site}/issues/${issueId}` : "";
  const subject = `CivicPulse: ${message}`.replace(/\s+/g, " ").slice(0, 150);

  // One request per person, so nobody sees another address and one bad address does not block the rest.
  for (const [index, to] of addresses.entries()) {
    if (index > 0) await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
    try {
      await sendEmail(to, subject, `${message}${link}\n`);
    } catch (error) {
      console.error("email failed", error);
    }
  }
}
