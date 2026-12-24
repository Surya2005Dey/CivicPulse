import { createHash, timingSafeEqual } from "node:crypto";
import { runSweep } from "@/lib/jobs";

export const maxDuration = 60;

const digest = (value: string) => createHash("sha256").update(value).digest();

/** Hashing first gives equal lengths, so the comparison takes the same time whatever was sent. */
function authorized(header: string | null) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  return timingSafeEqual(digest(header ?? ""), digest(`Bearer ${secret}`));
}

export async function GET(request: Request) {
  if (!authorized(request.headers.get("authorization"))) return new Response("Unauthorized", { status: 401 });
  return Response.json(await runSweep());
}
