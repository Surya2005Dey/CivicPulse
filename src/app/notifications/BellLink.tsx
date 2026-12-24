"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

const POLL_MS = 20_000;

/** `data` is a new object on every server render, which tells us the server count is newer than ours. */
export function BellLink({ data }: { data: { count: number } }) {
  const [state, setState] = useState({ data, count: data.count });
  if (state.data !== data) setState({ data, count: data.count });

  useEffect(() => {
    let stopped = false;
    async function poll() {
      if (document.visibilityState !== "visible") return;
      try {
        const response = await fetch("/api/notifications/unread", { cache: "no-store" });
        if (!response.ok) return;
        const { count } = (await response.json()) as { count: number };
        if (!stopped) setState((previous) => ({ ...previous, count }));
      } catch {
        // Offline or the server is restarting: try again on the next tick.
      }
    }
    const timer = setInterval(poll, POLL_MS);
    document.addEventListener("visibilitychange", poll);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", poll);
    };
  }, []);

  const { count } = state;
  return (
    <Link
      href="/notifications"
      className="text-slate-600 hover:text-slate-900"
      aria-label={count > 0 ? `Notifications, ${count} unread` : "Notifications"}
    >
      Notifications
      {count > 0 && <span className="badge ml-1 bg-rose-600 text-white">{count > 99 ? "99+" : count}</span>}
    </Link>
  );
}
