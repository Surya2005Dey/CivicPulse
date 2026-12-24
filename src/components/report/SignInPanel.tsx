"use client";

import { useState } from "react";
import { authClient } from "@/lib/auth-client";
import type { Role } from "@/lib/constants";

export const NEEDS_CITIZEN = "Reporting needs a citizen account.";

/** The role of whoever is signed in right now, or null. Throws if it cannot be checked. */
export async function currentRole(): Promise<Role | null> {
  const { data, error } = await authClient.getSession();
  if (error) throw new Error(error.message);
  return data ? ((data.user as { role?: Role }).role ?? "citizen") : null;
}

/**
 * Sign-in and sign-up shown inside the report form, so nothing typed there is lost.
 * It is its own <form> and must not be placed inside another one.
 */
export function SignInPanel({ onSignedIn }: { onSignedIn: () => Promise<void> }) {
  const [mode, setMode] = useState<"signIn" | "signUp">("signIn");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email"));
    const password = String(form.get("password"));
    setBusy(true);
    setError("");
    try {
      const result =
        mode === "signIn"
          ? await authClient.signIn.email({ email, password })
          : await authClient.signUp.email({ email, password, name: String(form.get("name")) });
      if (result.error) return setError(result.error.message ?? "Could not sign in.");
      const role = await currentRole();
      if (role === null) return setError("Could not sign in. Please try again.");
      if (role !== "citizen") {
        // Not kept signed in: the page behind this panel is for citizens only.
        await authClient.signOut();
        return setError(`${NEEDS_CITIZEN} That login is for staff, so sign in with a citizen account or create one.`);
      }
      await onSignedIn();
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form method="post" onSubmit={submit} className="card space-y-3" aria-labelledby="report-sign-in">
      <h2 id="report-sign-in" className="section-title">
        {mode === "signIn" ? "Sign in to send your report" : "Create a citizen account to send your report"}
      </h2>
      <p className="muted">What you filled in above stays as it is.</p>
      {mode === "signUp" && (
        <label className="block">
          <span className="label">Name</span>
          <input name="name" className="input" required maxLength={60} autoComplete="name" />
        </label>
      )}
      <label className="block">
        <span className="label">Email</span>
        <input name="email" type="email" className="input" required autoComplete="email" autoFocus />
      </label>
      <label className="block">
        <span className="label">Password</span>
        <input name="password" type="password" className="input" required minLength={8} autoComplete={mode === "signIn" ? "current-password" : "new-password"} />
      </label>
      {error && <p role="alert" className="text-sm text-rose-600">{error}</p>}
      <button type="submit" className="btn w-full" disabled={busy}>
        {busy ? "Please wait…" : mode === "signIn" ? "Sign in and continue" : "Create account and continue"}
      </button>
      <button
        type="button"
        className="muted underline"
        disabled={busy}
        onClick={() => {
          setMode(mode === "signIn" ? "signUp" : "signIn");
          setError("");
        }}
      >
        {mode === "signIn" ? "New here? Create an account" : "I already have an account"}
      </button>
    </form>
  );
}
