"use client";

import { createContext, startTransition, useActionState, useContext, useEffect, useRef } from "react";
import type { ActionState } from "@/app/actions/issues";

type Action = (state: ActionState, form: FormData) => Promise<ActionState>;

const Pending = createContext(false);

/**
 * A form bound to a server action. Shows the action's error message.
 * What the person typed is kept when the action fails, and cleared when it succeeds.
 */
export function ActionForm({
  action,
  children,
  className,
  success,
}: {
  action: Action;
  children: React.ReactNode;
  className?: string;
  success?: string;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const ref = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state.ok) ref.current?.reset();
  }, [state]);

  // Submitting by hand stops React from emptying the form before we know the result.
  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const data = new FormData(event.currentTarget, submitter);
    startTransition(() => formAction(data));
  }

  return (
    <Pending.Provider value={pending}>
      <form ref={ref} action={formAction} onSubmit={onSubmit} className={className}>
        {children}
        {state.error && <p role="alert" className="mt-2 text-sm text-rose-600">{state.error}</p>}
        {state.ok && success && <p role="status" className="mt-2 text-sm text-emerald-700">{success}</p>}
      </form>
    </Pending.Provider>
  );
}

export function SubmitButton({
  children,
  className = "btn",
  name,
  value,
}: {
  children: React.ReactNode;
  className?: string;
  name?: string;
  value?: string;
}) {
  const pending = useContext(Pending);
  return (
    <button type="submit" className={className} disabled={pending} name={name} value={value}>
      {pending ? "Please wait…" : children}
    </button>
  );
}
