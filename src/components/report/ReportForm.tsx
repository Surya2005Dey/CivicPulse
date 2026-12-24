"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { startTransition, useActionState, useEffect, useRef, useState } from "react";
import { reportIssueAction, supportIssueAction, findSimilarAction, type ActionState } from "@/app/actions/issues";
import { ImageInput } from "@/components/ImageInput";
import { LocationPicker } from "@/components/map/LocationPicker";
import type { LatLng } from "@/components/map/shared";
import { StatusBadge } from "@/components/StatusBadge";
import { CATEGORIES, CATEGORY_LABELS, DUPLICATE_RADIUS_METERS, MAX_IMAGE_BYTES, MAX_VIDEO_BYTES, PRIORITIES } from "@/lib/constants";
import { distanceMeters } from "@/lib/geo";
import type { IssueSummary } from "@/lib/queries";

/** Catches oversized files before they are sent, since a huge request fails without a useful message. */
function fileProblem(file: FormDataEntryValue | null): string {
  if (!(file instanceof File) || file.size === 0) return "";
  const limit = file.type.startsWith("image/") ? MAX_IMAGE_BYTES : MAX_VIDEO_BYTES;
  return file.size > limit ? `That file is too large (${limit / 1024 / 1024} MB at most). Choose a smaller one.` : "";
}

export function ReportForm({ supportedIds }: { supportedIds: string[] }) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [category, setCategory] = useState("");
  const [location, setLocation] = useState<LatLng | null>(null);
  const [similar, setSimilar] = useState<{ key: string; issues: IssueSummary[] }>({ key: "", issues: [] });
  const [fileError, setFileError] = useState("");

  const [reportState, report, reporting] = useActionState(reportIssueAction, {});
  const [supportState, support, supporting] = useActionState(async (previous: ActionState, data: FormData) => {
    const result = await supportIssueAction(previous, data);
    if (result.ok) router.push(`/issues/${data.get("issueId")}`);
    return result;
  }, {});
  const busy = reporting || supporting;

  const key = location && category ? `${location.lat},${location.lng},${category}` : "";
  useEffect(() => {
    if (!location || !category) return;
    let cancelled = false;
    const show = (issues: IssueSummary[]) => {
      if (!cancelled) setSimilar({ key, issues });
    };
    const timer = setTimeout(() => {
      // A failed check must not block reporting.
      findSimilarAction(location.lat, location.lng, category).then(show, () => show([]));
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [key, location, category]);

  const checking = key !== "" && similar.key !== key;
  const matches = key !== "" && similar.key === key ? similar.issues : [];

  // Submitted by hand: a form `action` would clear the fields and the photo whenever the server returns an error.
  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const problem = fileProblem(data.get("media"));
    setFileError(problem);
    if (!problem) startTransition(() => report(data));
  }

  /** Adds this person (with their photo and description) to an existing issue. */
  function supportInstead(issueId: string) {
    const typed = new FormData(formRef.current!);
    const media = typed.get("media");
    const problem = fileProblem(media);
    setFileError(problem);
    if (problem) return;
    const data = new FormData();
    data.set("issueId", issueId);
    data.set("description", String(typed.get("description") ?? ""));
    if (media) data.set("media", media);
    startTransition(() => support(data));
  }

  const error = fileError || supportState.error || reportState.error;

  return (
    <form ref={formRef} method="post" onSubmit={submit} className="card space-y-4">
      <label className="block">
        <span className="label">Title</span>
        <input name="title" className="input" required minLength={5} maxLength={120} placeholder="Deep pothole near the main gate" />
      </label>
      <label className="block">
        <span className="label">Description</span>
        <textarea name="description" className="input" rows={4} required minLength={10} maxLength={2000} placeholder="What is wrong, since when, and who it affects" />
      </label>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block">
          <span className="label">Category</span>
          <select name="category" className="input" required value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="" disabled>Choose a category</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="label">Priority</span>
          <select name="priority" className="input capitalize" defaultValue="medium">
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>
        </label>
      </div>
      <label className="block">
        <span className="label">Address or landmark (optional)</span>
        <input name="address" className="input" maxLength={200} />
      </label>
      <div>
        <span className="label">Location</span>
        <LocationPicker onChange={setLocation} />
      </div>
      <ImageInput name="media" label="Photo or short video (optional)" allowVideo />

      {checking && <p role="status" className="muted">Checking for the same problem nearby…</p>}
      {matches.length > 0 && (
        <section aria-live="polite" className="rounded-xl border border-amber-300 bg-amber-50 p-4">
          <h2 className="section-title">Is this the same problem?</h2>
          <p className="muted">
            Already reported within {DUPLICATE_RADIUS_METERS} m. Supporting it moves it up the queue and lets you confirm the fix.
          </p>
          <ul className="mt-3 space-y-2">
            {matches.map((issue) => (
              <li key={issue.id} className="card flex flex-wrap items-center justify-between gap-2">
                <div>
                  <Link href={`/issues/${issue.id}`} target="_blank" className="font-medium underline">{issue.title}</Link>{" "}
                  <StatusBadge status={issue.status} />
                  <p className="muted">
                    {Math.round(distanceMeters(location!, issue))} m from your pin · {issue.supporterCount} affected
                    {issue.address ? ` · ${issue.address}` : ""}
                  </p>
                </div>
                {supportedIds.includes(issue.id) ? (
                  <span className="muted">You already support this</span>
                ) : (
                  <button type="button" className="btn-secondary" disabled={busy} onClick={() => supportInstead(issue.id)}>
                    {supporting ? "Please wait…" : "Yes, support this one"}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {error && <p role="alert" className="text-sm text-rose-600">{error}</p>}
      <button type="submit" className="btn" disabled={busy}>
        {reporting ? "Please wait…" : matches.length > 0 ? "No, report a new problem" : "Submit report"}
      </button>
    </form>
  );
}
