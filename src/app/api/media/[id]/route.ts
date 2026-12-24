import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { media } from "@/lib/schema";
import { getSessionUser } from "@/lib/session";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!(await getSessionUser())) return new Response("Sign in first", { status: 401 });
  const { id } = await context.params;
  const [file] = await db.select().from(media).where(eq(media.id, id));
  if (!file) return new Response("Not found", { status: 404 });
  if (file.url) return Response.redirect(file.url, 302);
  const data = new Uint8Array(file.data!);
  const headers: Record<string, string> = {
    "Content-Type": file.contentType,
    "Cache-Control": "private, max-age=86400",
    "X-Content-Type-Options": "nosniff",
    "Accept-Ranges": "bytes",
  };
  const range = byteRange(request.headers.get("range"), data.length);
  if (range === "unsatisfiable") {
    return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${data.length}` } });
  }
  if (!range) return new Response(data, { headers });
  const [start, end] = range;
  headers["Content-Range"] = `bytes ${start}-${end}/${data.length}`;
  return new Response(data.subarray(start, end + 1), { status: 206, headers });
}

/** Reads a single "bytes=a-b" range, which video players (iPhones above all) ask for. */
function byteRange(header: string | null, size: number): [number, number] | "unsatisfiable" | null {
  const match = header?.match(/^bytes=(\d*)-(\d*)$/);
  if (!match || (!match[1] && !match[2])) return null;
  if (!match[1]) return Number(match[2]) === 0 ? "unsatisfiable" : [Math.max(size - Number(match[2]), 0), size - 1];
  const start = Number(match[1]);
  const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return start >= size || start > end ? "unsatisfiable" : [start, end];
}
