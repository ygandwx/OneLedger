"use client";
import Link from "next/link";
import { startTransition, useActionState, type ReactNode } from "react";

/** `inline` suits a panel with several forms: the button stays with its fields and there is nothing to cancel.
 * `quiet` is for a lesser action, such as one in a row of a table.
 * Shows the action's error in place. Submitting by hand keeps what was typed, which React's own form reset would clear. */
export function ActionForm({ action, submitLabel, cancelHref, inline, quiet, children }: {
  action: (previous: string, form: FormData) => Promise<string>; submitLabel: string; cancelHref?: string; inline?: boolean; quiet?: boolean; children: ReactNode;
}) {
  const [error, submit, pending] = useActionState(action, "");
  return <form action={submit} onSubmit={event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    startTransition(() => submit(form));
  }}>
    {children}
    <div className={inline ? "actions" : "form-foot"} style={inline ? { marginTop: quiet ? 0 : 14 } : { flexWrap: "wrap" }}>
      {error && <p role="alert" style={{ width: "100%", margin: 0 }}>{error}</p>}
      <button className={quiet ? "secondary" : undefined} disabled={pending}>{pending ? "保存中…" : submitLabel}</button>
      {cancelHref && <Link className="btn secondary" href={cancelHref} scroll={false}>取消</Link>}
    </div>
  </form>;
}
