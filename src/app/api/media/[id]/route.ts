import mongoose from "mongoose";
import { connectDb } from "@/lib/db";
import { Media } from "@/lib/models";
import { getSessionUser } from "@/lib/session";

/* eslint-disable @typescript-eslint/no-explicit-any */

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  if (!(await getSessionUser())) return new Response("Sign in first", { status: 401 });
  const { id } = await context.params;
  if (!mongoose.isValidObjectId(id)) return new Response("Not found", { status: 404 });
  await connectDb();
  const media: any = await Media.findById(id);
  if (!media) return new Response("Not found", { status: 404 });
  if (media.url) return Response.redirect(media.url, 302);
  return new Response(new Uint8Array(media.data), {
    headers: {
      "Content-Type": media.contentType,
      "Cache-Control": "private, max-age=86400",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
