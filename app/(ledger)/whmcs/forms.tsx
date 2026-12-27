"use client";
import Link from "next/link";
import { startTransition, type ReactNode, useActionState, useState } from "react";
import { ActionForm } from "@/components/action-form";
import { usePaged } from "@/components/paging";
import { submitWhmcs } from "./actions";

type Option = { id: string; name: string };
export function WhmcsForm({ op, id = "", back, submitLabel, cancelHref, inline, children }: { op: string; id?: string; back: string; submitLabel: string; cancelHref?: string; inline?: boolean; children?: ReactNode }) {
  return <ActionForm action={submitWhmcs} submitLabel={submitLabel} cancelHref={cancelHref} inline={inline}><input type="hidden" name="op" value={op}/><input type="hidden" name="id" value={id}/><input type="hidden" name="back" value={back}/>{children}</ActionForm>;
}
/** One action on one record, asking first where there is a question. */
export function WhmcsButton({ op, id, back, label, busy, question, className = "link", values = {} }: { op: string; id: string; back: string; label: string; busy?: string; question?: string; className?: string; values?: Record<string, string> }) {
  const [error, submit, pending] = useActionState(submitWhmcs, "");
  return <form onSubmit={e => { e.preventDefault(); const form = new FormData(); for (const [k, v] of Object.entries({ ...values, op, id, back })) form.set(k, v); if (!question || window.confirm(question)) startTransition(() => submit(form)); }}>
    <button className={className} disabled={pending}>{pending ? busy ?? "处理中…" : label}</button>{error && <p role="alert">{error}</p>}</form>;
}

export type PaymentRow = { id: string; date: string; who: string; about: string; amount: string; currency: string; refund: boolean; fee: string; charged: string; doubt: string; cardId: string; categoryId: string; problem: string; duplicate: string; matchId: string; removed: boolean; invoiceHref: string };
type Field = "cardId" | "categoryId" | "fee";
type Edits = Partial<Record<Field, [from: string, to: string]>>;
/** Payments wait here until someone confirms them. What cannot be placed, or looks recorded already, starts unticked. */
export function PaymentReview({ rows, accounts, categories, methods, back }: { rows: PaymentRow[]; accounts: Option[]; categories: Option[]; methods: Option[]; back: string }) {
  // Only what was changed by hand is kept here, so that saving one row leaves the others as they were typed. An edit ends once the value under it changes.
  const [edits, setEdits] = useState<Record<string, Edits>>({}), [ticks, setTicks] = useState<Record<string, boolean>>({});
  const draft = rows.map(r => ({ ...r, ...Object.fromEntries(Object.entries(edits[r.id] ?? {}).filter(([key, edit]) => edit && r[key as Field] === edit[0]).map(([key, edit]) => [key, edit![1]])) }));
  const ticked = new Set(rows.filter(r => ticks[r.id] ?? (!r.problem && !r.duplicate && !r.doubt && !r.removed && Boolean(r.refund || r.cardId))).map(r => r.id));
  const [done, setDone] = useState("");
  const [error, submit, pending] = useActionState(async (previous: string, form: FormData) => { const problem = await submitWhmcs(previous, form); setDone(problem ? "" : String(form.get("done")));
    // Another way of paying brings its own account and fee.
    if (!problem && form.get("op") === "method") setEdits(old => ({ ...old, ...Object.fromEntries((JSON.parse(String(form.get("choices"))) as { id: string }[]).map(({ id }) => [id, { categoryId: old[id]?.categoryId }])) }));
    return problem; }, "");
  const { start, end, foot, top } = usePaged(draft.length, { unit: "笔" }), chosen = draft.filter(r => ticked.has(r.id)), missing = chosen.filter(r => !r.refund && !r.cardId).length;
  const change = (ids: Set<string>, changes: Partial<Record<Field, string>>) => setEdits(old => ({ ...old, ...Object.fromEntries(rows.filter(r => ids.has(r.id) && (!r.refund || "fee" in changes)).map(r => [r.id, { ...old[r.id], ...Object.fromEntries(Object.entries(changes).map(([key, to]) => [key, [r[key as Field], to]])) }])) }));
  const tick = (ids: string[], on: boolean) => setTicks(old => ({ ...old, ...Object.fromEntries(ids.map(id => [id, on])) }));
  const given = new Map(rows.map(r => [r.id, r.fee]));
  const send = (op: string, done: string, method = "") => { const form = new FormData(); form.set("stay", "1"); form.set("done", done); form.set("op", op); form.set("method", method); form.set("back", back); form.set("choices", JSON.stringify(chosen.map(({ id, cardId, categoryId, fee }) => ({ id, cardId, categoryId, fee })))); startTransition(() => submit(form)); };
  const items = (list: Option[]) => list.map(o => <option key={o.id} value={o.id}>{o.name}</option>);
  return <div>
    <div className="toolbar"><div className="actions"><button type="button" className="secondary" onClick={() => tick(draft.map(r => r.id), ticked.size < draft.length)}>{ticked.size < draft.length ? "全部勾选" : "全部取消"}</button>
      {chosen.some(r => !r.refund) && <><select aria-label="所选的收款账户" value="" style={{ width: 190 }} onChange={e => change(ticked, { cardId: e.target.value })}><option value="">所选的收款账户…</option>{items(accounts)}</select>
        <select aria-label="所选的分类" value="" style={{ width: 160 }} onChange={e => change(ticked, { categoryId: e.target.value })}><option value="">所选的分类…</option>{items(categories)}</select></>}
      {chosen.length > 0 && <select aria-label="更改所选的支付方式" value="" disabled={pending} style={{ width: 190 }} onChange={e => send("method", `已把 ${chosen.length} 笔的支付方式改为「${methods.find(m => m.id === e.target.value)?.name}」`, e.target.value)}><option value="">更改支付方式…</option>{items(methods)}</select>}</div>
      {missing > 0 && <span className="muted">所选中有 {missing} 笔还没有收款账户</span>}</div>
    <div ref={top}/><ul className="import-rows">{draft.slice(start, end).map(r => <li key={r.id} className={ticked.has(r.id) ? undefined : "off"}>
      <label className="pick"><input type="checkbox" aria-label={`${r.date} ${r.who}`} checked={ticked.has(r.id)} onChange={e => tick([r.id], e.target.checked)}/></label>
      <div className="what"><strong>{r.who}</strong><small>{r.date} · {r.about}{r.invoiceHref && <> · <Link href={r.invoiceHref} scroll={false}>查看账单</Link></>}</small>
        {r.problem && <span className="badge bad">{r.problem}</span>}{r.doubt && <span className="badge warn">{r.doubt}</span>}{r.removed && <span className="badge warn">入账后在收支明细里被移除，可重新入账或忽略</span>}
        {r.duplicate && <><span className="badge warn">可能重复：{r.duplicate}</span>{r.matchId && <WhmcsButton op="link" id={r.id} back={back} label="就是这笔，不再入账" values={{ stay: "1", expenseId: r.matchId }}/>}</>}</div>
      <strong className={"sum" + (r.refund ? "" : " amount-in")}>{r.refund ? "−" : "+"}{r.amount}{r.charged && <small className="fee">账单手续费 {r.charged}</small>}</strong>
      <div className="fill">{r.refund ? <span className="muted">退款，记在原来的收入下。平台退回手续费时填负数</span> : <><select aria-label="收款账户" value={r.cardId} onChange={e => change(new Set([r.id]), { cardId: e.target.value })}><option value="">收款账户…</option>{items(accounts)}</select>
        <select aria-label="分类" value={r.categoryId} onChange={e => change(new Set([r.id]), { categoryId: e.target.value })}>{items(categories)}</select></>}<label className="cost">平台扣除<input inputMode="decimal" aria-label="平台扣除的手续费" value={r.fee} maxLength={20} onChange={e => change(new Set([r.id]), { fee: e.target.value })}/>{r.currency}</label>{r.fee !== given.get(r.id) && <WhmcsButton op="fee" id={r.id} back={back} label="保存手续费" values={{ stay: "1", fee: r.fee.trim() }}/>}</div></li>)}</ul>
    {foot}
    <div className="form-foot" style={{ flexWrap: "wrap" }}>{error ? <p role="alert" style={{ width: "100%", margin: 0 }}>{error}</p> : done && <p role="status" className="muted" style={{ width: "100%", margin: 0 }}>{done}</p>}
      <button type="button" disabled={pending || !chosen.length} onClick={() => send("book", `已入账 ${chosen.length} 笔`)}>{pending ? "处理中…" : `入账所选 ${chosen.length} 笔`}</button><button type="button" className="secondary" disabled={pending || !chosen.length} onClick={() => send("ignore", `已忽略 ${chosen.length} 笔`)}>忽略所选</button></div>
  </div>;
}
/** What the platform keeps of each payment. The price is asked for only where it is used. */
export function FeeFields({ id, from, rate, fixed, sources }: { id: string; from: string; rate: string; fixed: string; sources: readonly (readonly [string, string])[] }) {
  const [chosen, setChosen] = useState(from);
  return <><label>平台扣除的手续费<select name={"from:" + id} value={chosen} onChange={e => setChosen(e.target.value)}>{sources.map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select></label>
    {chosen === "费率" && <div className="rate"><label>费率（%）<input name={"rate:" + id} inputMode="decimal" defaultValue={rate} placeholder="3.4" maxLength={8}/></label><label>每笔另加<input name={"fixed:" + id} inputMode="decimal" defaultValue={fixed} placeholder="0.30" maxLength={10}/></label></div>}</>;
}
