"use client";

import { useState } from "react";
import { authClient } from "@/lib/auth-client";

type Demo = { email: string; name: string; role: string };

export function LoginForm({ demoAccounts, demoPassword }: { demoAccounts: Demo[]; demoPassword: string }) {
  const [mode, setMode] = useState<"signIn" | "signUp">("signIn");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function run(work: () => Promise<{ error: { message?: string } | null }>) {
    setBusy(true);
    setError("");
    const result = await work();
    if (result.error) {
      setError(result.error.message ?? "Could not sign in.");
      setBusy(false);
    } else {
      // A full load, so the server renders the header for the new session.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign("/");
    }
  }

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email"));
    const password = String(form.get("password"));
    run(() =>
      mode === "signIn"
        ? authClient.signIn.email({ email, password })
        : authClient.signUp.email({ email, password, name: String(form.get("name")) }),
    );
  }

  return (
    <div className="mx-auto max-w-sm space-y-4">
      <h1 className="page-title">{mode === "signIn" ? "Sign in" : "Create a citizen account"}</h1>
      <form method="post" onSubmit={submit} className="card space-y-3">
        {mode === "signUp" && (
          <label className="block">
            <span className="label">Name</span>
            <input name="name" className="input" required maxLength={60} />
          </label>
        )}
        <label className="block">
          <span className="label">Email</span>
          <input name="email" type="email" className="input" required autoComplete="email" />
        </label>
        <label className="block">
          <span className="label">Password</span>
          <input name="password" type="password" className="input" required minLength={8} autoComplete={mode === "signIn" ? "current-password" : "new-password"} />
        </label>
        {error && <p role="alert" className="text-sm text-rose-600">{error}</p>}
        <button className="btn w-full" disabled={busy}>{mode === "signIn" ? "Sign in" : "Create account"}</button>
        <button type="button" className="muted underline" onClick={() => setMode(mode === "signIn" ? "signUp" : "signIn")}>
          {mode === "signIn" ? "New here? Create an account" : "I already have an account"}
        </button>
      </form>
      {demoAccounts.length > 0 && (
        <div className="card space-y-2">
          <p className="label">Demo logins</p>
          {demoAccounts.map((account) => (
            <button
              key={account.email}
              type="button"
              disabled={busy}
              className="btn-secondary w-full"
              onClick={() => run(() => authClient.signIn.email({ email: account.email, password: demoPassword }))}
            >
              {account.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
