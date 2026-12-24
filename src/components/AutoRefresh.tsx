"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

const NOT_TYPED_INTO = ["button", "submit", "reset", "checkbox", "radio"];

function isTyping() {
  const element = document.activeElement;
  if (element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement) return true;
  if (element instanceof HTMLInputElement) return !NOT_TYPED_INTO.includes(element.type);
  return element instanceof HTMLElement && element.isContentEditable;
}

/** Re-fetches the server-rendered page now and then. Client state and typed text are kept. */
export function AutoRefresh({ seconds = 15 }: { seconds?: number }) {
  const router = useRouter();

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible" && !isTyping()) router.refresh();
    };
    const timer = setInterval(refresh, Math.max(5, seconds) * 1000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [router, seconds]);

  return null;
}
