"use client";
import Link from "next/link";
import { startTransition, useActionState, type ReactNode } from "react";

/** Shows the action's error in place. Submitting by hand keeps what was typed, which React's own form reset would clear. */
export function ActionForm({ action, submitLabel, cancelHref, children }: {
  action: (previous: string, form: FormData) => Promise<string>; submitLabel: string; cancelHref: string; children: ReactNode;
}) {
  const [error, submit, pending] = useActionState(action, "");
  return <form action={submit} onSubmit={event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    startTransition(() => submit(form));
  }}>
    {children}
    <div className="form-foot" style={{ flexWrap: "wrap" }}>
      {error && <p role="alert" style={{ width: "100%", margin: 0 }}>{error}</p>}
      <button disabled={pending}>{pending ? "保存中…" : submitLabel}</button>
      <Link className="btn secondary" href={cancelHref} scroll={false}>取消</Link>
    </div>
  </form>;
}
