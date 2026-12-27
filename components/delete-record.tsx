"use client";
import { startTransition, useActionState } from "react";
import { submitBusiness } from "@/app/(ledger)/business-actions";

export function DeleteRecord({ kind, id, name }: { kind: string; id: string; name: string }) {
  const [error, submit, pending] = useActionState(submitBusiness, "");
  return <form style={{ marginTop: 14 }} onSubmit={event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (window.confirm(`永久删除「${name}」？删除后无法恢复。`)) startTransition(() => submit(form));
  }}><input type="hidden" name="kind" value={kind}/><input type="hidden" name="op" value="delete"/><input type="hidden" name="id" value={id}/>
    <button className="link danger-link" style={{ minHeight: 34 }} disabled={pending}>删除</button>{error && <p role="alert">{error}</p>}</form>;
}
