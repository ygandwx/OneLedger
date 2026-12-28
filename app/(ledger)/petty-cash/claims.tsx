"use client";
import Link from "next/link";
import { startTransition, useActionState, useState } from "react";
import { submitBusiness } from "@/app/(ledger)/business-actions";
import { Badge } from "@/components/page";
import { usePaged } from "@/components/paging";
import { formatMoney } from "@/lib/money";

export type ClaimRow = { id: string; cardId: string; person: string; date: string; who: string; about: string; amount: string; /** In the smallest unit, to add up. */ value: string; currency: string; state: string; more: string; files: number };
export type Repayment = { id: string; cardId: string; label: string };
/** What can be done, and with claims in which state. */
const ACTIONS: Record<string, { label: string; from: string[] }> = { accept: { label: "标为已报销", from: ["待报销"] }, reject: { label: "退回，不报销", from: ["待报销", "已报销"] }, reopen: { label: "恢复为待报销", from: ["已报销", "已退回"] } };

/** Claims are ticked and then handled together. Which transfer paid them back can be said for one person at a time. */
export function Claims({ rows, repayments, today, back, empty }: { rows: ClaimRow[]; repayments: Repayment[]; today: string; back: string; empty: string }) {
  // A tick holds for the state it was made in, so what was just handled is free again.
  const [ticks, setTicks] = useState<Record<string, string>>({}), [op, setOp] = useState<string>("accept"), [error, submit, pending] = useActionState(submitBusiness, "");
  const { start, end, foot, top } = usePaged(rows.length, { unit: "笔" }), page = rows.slice(start, end), free = (r: ClaimRow) => ACTIONS[op].from.includes(r.state);
  const chosen = rows.filter(r => ticks[r.id] === r.state && free(r)), all = page.some(free) && page.filter(free).every(r => ticks[r.id] === r.state), whole = chosen.length > 0 && chosen.length === rows.filter(free).length, people = new Set(chosen.map(r => r.cardId));
  const tick = (list: ClaimRow[], on: boolean) => setTicks(old => ({ ...old, ...Object.fromEntries(list.filter(free).map(r => [r.id, on ? r.state : ""])) }));
  const sums = [...new Set(chosen.map(r => r.currency))].map(c => formatMoney(chosen.filter(r => r.currency === c).reduce((sum, r) => sum + BigInt(r.value), 0n), c) + " " + c);
  const paid = repayments.filter(t => people.has(t.cardId));
  return <form onSubmit={event => { event.preventDefault(); const form = new FormData(event.currentTarget); for (const r of chosen) form.append("ids", r.id); startTransition(() => submit(form)); }}>
    <input type="hidden" name="kind" value="fund"/><input type="hidden" name="op" value={op}/><input type="hidden" name="back" value={back}/>
    {rows.length > 0 && <div className="toolbar"><div className="actions"><button type="button" className="secondary" disabled={!page.some(free)} onClick={() => tick(page, !all)}>{all ? "取消本页" : "勾选本页"}</button>
      <button type="button" className="secondary" disabled={!rows.some(free)} onClick={() => tick(rows, !whole)}>{!whole ? `勾选全部 ${rows.filter(free).length} 笔` : "全部取消"}</button></div>
      {chosen.length > 0 && <span role="status">已选 {chosen.length} 笔，共 <strong>{sums.join("、")}</strong></span>}</div>}
    <div ref={top}/>{rows.length ? <ul className="import-rows">{page.map(r => <li key={r.id}>
      <label className="pick"><input type="checkbox" aria-label={`${r.date} ${r.who} ${r.amount}`} disabled={!free(r)} checked={ticks[r.id] === r.state && free(r)} onChange={e => tick([r], e.target.checked)}/></label>
      <div className="what"><strong>{r.who}</strong><small>{r.date} · {r.person} · {r.about}</small>{r.more && <small>{r.more}</small>}
        <span className="row-actions" style={{ marginTop: 4, flexWrap: "wrap" }}><Badge>{r.state}</Badge><Link href={"/expenses?files=" + r.id}>{r.files ? `附件 ${r.files}` : "上传发票"}</Link><Link href={"/expenses/" + r.id}>编辑</Link></span></div>
      <strong className="sum">{r.amount}</strong></li>)}</ul> : <p className="empty">{empty}</p>}
    {foot}
    {rows.length > 0 && <div className="form-divider"><div className="grid">
      <label>处理方式<select value={op} onChange={e => setOp(e.target.value)}>{Object.entries(ACTIONS).map(([key, a]) => <option key={key} value={key}>{a.label}</option>)}</select><small>只能勾选{ACTIONS[op].from.map(s => `「${s}」`).join("和")}的凭证。</small></label>
      {op === "accept" && <><label>报销日期<input type="date" name="on" required max={today} defaultValue={today}/></label>
        <label>对应的报销款<select name="transferId" key={[...people].join()} disabled={people.size !== 1} defaultValue=""><option value="">不关联，从备用金里冲抵</option>{people.size === 1 && paid.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}</select>
          <small>{people.size > 1 ? "一次只选一个人的凭证时，才能关联报销款。" : people.size === 1 && !paid.length ? "这个人还没有收到过公司的款项。" : "公司另外付款报销时选择那笔转账。"}</small></label></>}
      {op === "reject" && <label>退回原因<input name="note" maxLength={200} placeholder="选填，例如 发票抬头不符"/><small>退回后不再计入公司支出，可以随时恢复。</small></label>}</div>
      <div className="actions" style={{ marginTop: 14 }}>{error && <p role="alert" style={{ width: "100%", margin: 0 }}>{error}</p>}<button disabled={pending || !chosen.length}>{pending ? "处理中…" : `处理所选 ${chosen.length} 笔`}</button></div></div>}
  </form>;
}
