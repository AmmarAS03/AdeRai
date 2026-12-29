"use client";

import { useActionState } from "react";
import type { ActionState } from "@/app/calendar/actions";

type Props = {
  action: (previous: ActionState, form: FormData) => Promise<ActionState>;
  label: string;
  busyLabel: string;
  look?: "primary" | "light" | "link";
  className?: string;
  children?: React.ReactNode;
};

const LOOKS = {
  primary: "btn",
  light: "btn light",
  link: "min-h-11 font-bold underline underline-offset-4 hover:text-accent disabled:opacity-60",
};

/** A form with one button that shows progress and any error next to it. */
export function ActionForm({ action, label, busyLabel, look = "primary", className, children }: Props) {
  const [state, run, busy] = useActionState(action, {});
  return (
    <form action={run} className={className}>
      {children}
      <button disabled={busy} className={LOOKS[look]}>{busy ? busyLabel : label}</button>
      {state.error && <p role="alert" className="basis-full font-bold text-danger">{state.error}</p>}
    </form>
  );
}
