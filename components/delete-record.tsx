"use client";
import { startTransition, useActionState } from "react";
import { submitBusiness } from "@/app/(ledger)/business-actions";

/** A button that asks before it changes a business record. */
export function ConfirmBusiness({ kind, op, id, label, question, danger, fields = {} }: { kind: string; op: string; id: string; label: string; question: string; danger?: boolean; fields?: Record<string, string> }) {
  const [error, submit, pending] = useActionState(submitBusiness, "");
  return <form style={{ marginTop: fields.back ? 0 : 14 }} onSubmit={event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (window.confirm(question)) startTransition(() => submit(form));
  }}><input type="hidden" name="kind" value={kind}/><input type="hidden" name="op" value={op}/><input type="hidden" name="id" value={id}/>{Object.entries(fields).map(([name, value]) => <input key={name} type="hidden" name={name} value={value}/>)}
    <button className={danger ? "link danger-link" : "secondary"} style={danger && !fields.back ? { minHeight: 34 } : undefined} disabled={pending}>{label}</button>{error && <p role="alert">{error}</p>}</form>;
}

export function DeleteRecord({ kind, id, name }: { kind: string; id: string; name: string }) {
  return <ConfirmBusiness kind={kind} op="delete" id={id} label="删除" question={`永久删除「${name}」？删除后无法恢复。`} danger/>;
}
