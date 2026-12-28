"use client";
import { startTransition, useActionState, useState } from "react";
import { submitImport } from "./actions";

type Option = { id: string; name: string };
export type ReviewRow = { id: string; date: string; kind: string; amount: string; counterparty: string; description: string; method: string; note: string; duplicate: string; website: string; categoryId: string; ownerId: string; source: string };
const PAGE = 50;

/** Rows wait here until someone confirms them. Anything that looks recorded already, or cannot be placed, starts unticked. */
export function ImportReview({ id, rows, categories, owners, sources }: { id: string; rows: ReviewRow[]; categories: Record<string, Option[]>; owners: Option[]; sources: Option[] | null }) {
  const [draft, setDraft] = useState(rows), [ticked, setTicked] = useState(() => new Set(rows.filter(r => !r.duplicate && !r.note && r.source).map(r => r.id))), [page, setPage] = useState(0);
  const [error, submit, pending] = useActionState(submitImport, "");
  const pages = Math.ceil(draft.length / PAGE), shown = draft.slice(page * PAGE, (page + 1) * PAGE), chosen = draft.filter(r => ticked.has(r.id));
  const change = (ids: Set<string>, changes: Partial<ReviewRow>, kind?: string) => setDraft(old => old.map(r => ids.has(r.id) && (!kind || r.kind === kind) ? { ...r, ...changes } : r));
  const tick = (ids: string[], on: boolean) => setTicked(old => { const next = new Set(old); for (const x of ids) if (on) next.add(x); else next.delete(x); return next; });
  const send = (op: string) => { const form = new FormData(); form.set("id", id); form.set("op", op); form.set("choices", JSON.stringify(chosen.map(({ id, categoryId, ownerId, source }) => ({ id, categoryId, ownerId, source })))); startTransition(() => submit(form)); };
  const items = (list: Option[]) => list.map(o => <option key={o.id} value={o.id}>{o.name}</option>), kinds = ["支出", "收入"].filter(k => chosen.some(r => r.kind === k)), missing = sources ? chosen.filter(r => r.kind === "支出" && !r.source).length : 0;
  return <div>
    <div className="toolbar"><div className="actions"><button type="button" className="secondary" onClick={() => tick(draft.map(r => r.id), ticked.size < draft.length)}>{ticked.size < draft.length ? "全部勾选" : "全部取消"}</button>
      {kinds.map(kind => <select key={kind} aria-label={`所选${kind}的分类`} value="" style={{ width: 170 }} onChange={e => change(ticked, { categoryId: e.target.value }, kind)}><option value="">所选{kind}的分类…</option>{items(categories[kind])}</select>)}
      {chosen.length > 0 && <select aria-label="所选的归属主体" value="" style={{ width: 170 }} onChange={e => change(ticked, { ownerId: e.target.value })}><option value="">所选的归属主体…</option>{items(owners)}</select>}
      {sources && missing > 0 && <select aria-label="未填写的资金来源" value="" style={{ width: 190 }} onChange={e => change(new Set(chosen.filter(r => r.kind === "支出" && !r.source).map(r => r.id)), { source: e.target.value })}><option value="">补填 {missing} 笔资金来源…</option>{items(sources)}</select>}</div></div>
    <ul className="import-rows">{shown.map(r => <li key={r.id} className={ticked.has(r.id) ? undefined : "off"}>
      <label className="pick"><input type="checkbox" aria-label={`${r.date} ${r.counterparty || r.description}`} checked={ticked.has(r.id)} onChange={e => tick([r.id], e.target.checked)}/></label>
      <div className="what"><strong>{r.counterparty || r.description || r.kind}</strong><small>{[r.date, r.counterparty && r.description, r.method, r.website && "网站 " + r.website].filter(Boolean).join(" · ")}</small>
        {r.duplicate && <span className="badge warn">可能重复：{r.duplicate}</span>}{r.note && <span className="badge warn">{r.note === "退款" ? "退款相关，请在原支出上办理退款" : r.note}</span>}</div>
      <strong className={"sum" + (r.kind === "收入" ? " amount-in" : "")}>{r.kind === "收入" ? "+" : "−"}{r.amount}</strong>
      <div className="fill"><select aria-label="分类" value={r.categoryId} onChange={e => change(new Set([r.id]), { categoryId: e.target.value })}>{items(categories[r.kind])}</select>
        <select aria-label="归属主体" value={r.ownerId} onChange={e => change(new Set([r.id]), { ownerId: e.target.value })}>{items(owners)}</select>
        {sources && r.kind === "支出" && <select aria-label="资金来源" value={r.source} onChange={e => change(new Set([r.id]), { source: e.target.value })}><option value="">资金来源…</option>{items(sources)}</select>}</div></li>)}</ul>
    {pages > 1 && <div className="actions pager"><button type="button" className="secondary" disabled={!page} onClick={() => setPage(page - 1)}>上一页</button><span>{page + 1} / {pages}</span><button type="button" className="secondary" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>下一页</button></div>}
    <div className="form-foot" style={{ flexWrap: "wrap" }}>{error && <p role="alert" style={{ width: "100%", margin: 0 }}>{error}</p>}
      <button disabled={pending || !chosen.length} onClick={() => send("import")}>{pending ? "处理中…" : `入账所选 ${chosen.length} 笔`}</button><button className="secondary" disabled={pending || !chosen.length} onClick={() => send("ignore")}>忽略所选</button></div>
  </div>;
}

export function ImportButton({ id, op, row = "", label, question }: { id: string; op: string; row?: string; label: string; question?: string }) {
  const [error, submit, pending] = useActionState(submitImport, "");
  return <form onSubmit={e => { e.preventDefault(); const form = new FormData(e.currentTarget); if (!question || window.confirm(question)) startTransition(() => submit(form)); }}>
    <input type="hidden" name="id" value={id}/><input type="hidden" name="op" value={op}/><input type="hidden" name="row" value={row}/>
    <button className={op === "delete" ? "link danger-link" : "link"} disabled={pending}>{label}</button>{error && <p role="alert">{error}</p>}</form>;
}
