"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { CATEGORIES, type Category } from "@/lib/constants";
import { ServiceError } from "@/lib/errors";
import { saveMedia } from "@/lib/media";
import * as service from "@/lib/service";
import { requireUser } from "@/lib/session";

export type ActionState = { error?: string; ok?: boolean };

const text = (form: FormData, name: string) => String(form.get(name) ?? "");

async function run(work: () => Promise<void>): Promise<ActionState> {
  try {
    await work();
  } catch (error) {
    if (error instanceof ServiceError) return { error: error.message };
    console.error(error);
    return { error: "Something went wrong. Please try again." };
  }
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Stores the attached file, if any, and removes it again if the work that needs it fails. */
async function withMedia(form: FormData, ownerId: string, work: (mediaId?: string) => Promise<void>) {
  const file = form.get("media");
  const mediaId = file instanceof File && file.size > 0 ? await saveMedia(file, ownerId) : undefined;
  try {
    await work(mediaId);
  } catch (error) {
    if (mediaId) await service.discardMedia(mediaId, ownerId);
    throw error;
  }
}

export async function reportIssueAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireUser(["citizen"]);
  let id = "";
  const state = await run(async () => {
    const parsed = service.reportSchema.safeParse(Object.fromEntries(form));
    if (!parsed.success) throw new ServiceError(parsed.error.issues[0].message);
    await service.assertCanReport(user);
    await withMedia(form, user.id, async (mediaId) => {
      id = await service.createIssue(user, parsed.data, mediaId);
    });
  });
  if (id) redirect(`/issues/${id}`);
  return state;
}

/** Used by the report form before submitting. */
export async function findSimilarAction(lat: number, lng: number, category: string) {
  await requireUser(["citizen"]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || !CATEGORIES.includes(category as Category)) return [];
  return service.findSimilar(lat, lng, category as Category);
}

export async function supportIssueAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireUser(["citizen"]);
  return run(async () => {
    const issueId = text(form, "issueId");
    await service.assertCanSupport(user, issueId);
    await withMedia(form, user.id, (mediaId) => service.supportIssue(user, issueId, text(form, "description"), mediaId));
  });
}

export async function verifyIssueAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireUser(["officer", "admin"]);
  return run(() => service.verifyIssue(user, text(form, "issueId")));
}

export async function rejectIssueAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireUser(["officer", "admin"]);
  return run(() => service.rejectIssue(user, text(form, "issueId"), text(form, "note")));
}

export async function assignIssueAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireUser(["officer", "admin"]);
  return run(() => service.assignIssue(user, text(form, "issueId"), text(form, "workerId")));
}

export async function markDuplicateAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireUser(["officer", "admin"]);
  return run(() => service.markDuplicate(user, text(form, "issueId"), text(form, "targetIssueId")));
}

export async function startWorkAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireUser(["worker"]);
  return run(() => service.startWork(user, text(form, "issueId")));
}

export async function markFixedAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireUser(["worker"]);
  return run(async () => {
    const issueId = text(form, "issueId");
    await service.assertCanMarkFixed(user, issueId);
    const number = (name: string) => (text(form, name) === "" ? undefined : Number(text(form, name)));
    await withMedia(form, user.id, async (mediaId) => {
      if (!mediaId) throw new ServiceError("Add a photo of the finished work.");
      await service.markFixed(user, issueId, { mediaId, note: text(form, "note"), lat: number("lat"), lng: number("lng") });
    });
  });
}

export async function voteOnFixAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireUser(["citizen"]);
  return run(async () => {
    const verdict = text(form, "verdict");
    if (verdict !== "fixed" && verdict !== "not_fixed") throw new ServiceError("Choose fixed or not fixed.");
    await service.voteOnFix(user, text(form, "issueId"), verdict, text(form, "note"));
  });
}

export async function addCommentAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireUser();
  return run(() => service.addComment(user, text(form, "issueId"), text(form, "body")));
}
