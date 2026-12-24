"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { startTransition, useActionState, useEffect, useRef, useState } from "react";
import { reportIssueAction, supportIssueAction, findSimilarAction, type ActionState } from "@/app/actions/issues";
import { ImageInput } from "@/components/ImageInput";
import { LocationPicker } from "@/components/map/LocationPicker";
import type { LatLng } from "@/components/map/shared";
import { currentRole, NEEDS_CITIZEN, SignInPanel } from "@/components/report/SignInPanel";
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

export function ReportForm({ signedIn, supportedIds }: { signedIn: boolean; supportedIds: string[] }) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const matchesRef = useRef<HTMLElement>(null);
  // Whether a citizen is signed in. Visitors can fill everything in and sign in when they submit.
  const [citizen, setCitizen] = useState(signedIn);
  const [askSignIn, setAskSignIn] = useState(false);
  // True once matches were found right after signing in, while the report is still unsent.
  const [held, setHeld] = useState(false);
  const [checkingSession, setCheckingSession] = useState(false);
  const [category, setCategory] = useState("");
  const [location, setLocation] = useState<LatLng | null>(null);
  const [similar, setSimilar] = useState<{ key: string; issues: IssueSummary[] }>({ key: "", issues: [] });
  const [formError, setFormError] = useState("");

  const [reportState, report, reporting] = useActionState(reportIssueAction, {});
  const [supportState, support, supporting] = useActionState(async (previous: ActionState, data: FormData) => {
    const result = await supportIssueAction(previous, data);
    if (result.ok) router.push(`/issues/${data.get("issueId")}`);
    return result;
  }, {});
  const busy = reporting || supporting || checkingSession;

  const key = location && category ? `${location.lat},${location.lng},${category}` : "";
  useEffect(() => {
    // The server only answers signed-in citizens.
    if (!citizen || !location || !category || similar.key === key) return;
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
  }, [citizen, key, location, category, similar.key]);

  const checking = citizen && key !== "" && similar.key !== key;
  const matches = citizen && key !== "" && similar.key === key ? similar.issues : [];

  useEffect(() => {
    if (held) matchesRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [held]);

  /** True if a citizen is signed in right now. Otherwise explains, or asks them to sign in. */
  async function confirmCitizen(): Promise<boolean> {
    setCheckingSession(true);
    try {
      const role = await currentRole();
      if (role === "citizen") return true;
      if (role) {
        setFormError(`${NEEDS_CITIZEN} You are signed in with a staff account.`);
      } else {
        setCitizen(false);
        setHeld(false);
        setAskSignIn(true);
      }
    } catch {
      setFormError("Could not check your sign-in. Check your connection and try again.");
    } finally {
      setCheckingSession(false);
    }
    return false;
  }

  /** Right after signing in: show what is already reported nearby once, before creating anything. */
  async function continueAfterSignIn() {
    setCheckingSession(true);
    const typed = new FormData(formRef.current!);
    const lat = String(typed.get("lat"));
    const lng = String(typed.get("lng"));
    const chosen = String(typed.get("category"));
    // A failed check must not block reporting.
    const issues = await findSimilarAction(Number(lat), Number(lng), chosen).catch(() => []);
    setSimilar({ key: `${lat},${lng},${chosen}`, issues });
    setCitizen(true);
    setAskSignIn(false);
    setCheckingSession(false);
    router.refresh(); // Updates the header and which issues they already support.
    if (issues.length > 0) return setHeld(true);
    // The fields may have been edited while signing in.
    const form = formRef.current!;
    if (!form.reportValidity()) return;
    const data = new FormData(form);
    const problem = fileProblem(data.get("media"));
    setFormError(problem);
    if (!problem) startTransition(() => report(data));
  }

  // Submitted by hand: a form `action` would clear the fields and the photo whenever the server returns an error.
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    // Checked here too, so nobody signs in only to be told something is missing.
    const problem = fileProblem(data.get("media")) || (data.get("lat") ? "" : "Set the location first: click the map where the problem is.");
    setFormError(problem);
    if (problem || !(await confirmCitizen())) return;
    if (!citizen) return continueAfterSignIn(); // They signed in somewhere else, such as another tab.
    startTransition(() => report(data));
  }

  /** Adds this person (with their photo and description) to an existing issue. */
  async function supportInstead(issueId: string) {
    const typed = new FormData(formRef.current!);
    const media = typed.get("media");
    const problem = fileProblem(media);
    setFormError(problem);
    if (problem || !(await confirmCitizen())) return;
    const data = new FormData();
    data.set("issueId", issueId);
    data.set("description", String(typed.get("description") ?? ""));
    if (media) data.set("media", media);
    startTransition(() => support(data));
  }

  const error = formError || supportState.error || reportState.error;

  return (
    <>
      <form ref={formRef} method="post" onSubmit={submit} className="card space-y-4">
        <ImageInput name="media" label="Photo or short video (optional)" allowVideo />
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
          <LocationPicker
            autoLocate
            onChange={(position) => {
              setLocation(position);
              setFormError("");
            }}
          />
        </div>

        {checking && <p role="status" className="muted">Checking for the same problem nearby…</p>}
        {matches.length > 0 && (
          <section ref={matchesRef} aria-live="polite" className="rounded-xl border border-amber-300 bg-amber-50 p-4">
            {held && <p role="status" className="mb-2 text-sm font-medium">You are signed in. Your report has not been sent yet.</p>}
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
        {!askSignIn && (
          <>
            <button type="submit" className="btn" disabled={busy}>
              {reporting || checkingSession ? "Please wait…" : matches.length > 0 ? "No, report a new problem" : "Submit report"}
            </button>
            {!citizen && <p className="muted">You will sign in or create an account when you submit. Nothing you fill in is lost.</p>}
          </>
        )}
      </form>
      {askSignIn && <SignInPanel onSignedIn={continueAfterSignIn} />}
    </>
  );
}
