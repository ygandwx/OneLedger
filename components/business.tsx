import type { ReactNode } from "react";
import { submitBusiness } from "@/app/(ledger)/business-actions";
import { ActionForm } from "./action-form";
import { DeleteRecord } from "./delete-record";

type Kind = "customer" | "resource" | "lease" | "contract" | "domain" | "abuse" | "compliance" | "bill" | "plan" | "template" | "loan" | "term" | "fee" | "fund";

/** A form about one business record. `op` says what to do with it. */
export function BusinessForm({ kind, op, id = "", submitLabel, cancelHref, inline, children }: {
  kind: Kind; op: string; id?: string; submitLabel: string; cancelHref?: string; inline?: boolean; children?: ReactNode;
}) {
  return <ActionForm action={submitBusiness} submitLabel={submitLabel} cancelHref={cancelHref} inline={inline}>
    <input type="hidden" name="kind" value={kind}/><input type="hidden" name="op" value={op}/><input type="hidden" name="id" value={id}/>{children}
  </ActionForm>;
}

export function ArchiveOrDelete({ kind, id, name, archived, note }: { kind: "customer" | "resource" | "contract" | "domain"; id: string; name: string; archived: boolean; note: string }) {
  return <section><h3>归档或删除</h3><p className="muted">{note}</p>
    <div className="actions" style={{ alignItems: "flex-start" }}><BusinessForm kind={kind} op={archived ? "restore" : "archive"} id={id} submitLabel={archived ? "恢复使用" : "归档"} inline/>
      <DeleteRecord kind={kind} id={id} name={name}/></div></section>;
}

export function Facts({ items }: { items: [string, ReactNode][] }) {
  return <dl className="facts">{items.filter(([, value]) => value).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}
