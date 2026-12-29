"use client";
import Link from "next/link";
import { Fragment, startTransition, useActionState, useEffect, useState } from "react";
import { submitBusiness } from "@/app/(ledger)/business-actions";
import { Badge } from "@/components/page";
import { usePaged } from "@/components/paging";
import { formatMoney } from "@/lib/money";

export type ClaimRow = { id: string; cardId: string; person: string; date: string; who: string; /** As on the invoice, where it is listed under another name. */ payee: string; merged: boolean; about: string; amount: string; /** In the smallest unit, to add up. */ value: string; currency: string; state: string; more: string; files: number };
export type Repayment = { id: string; cardId: string; label: string };
/** What can be done, and with claims in which state. */
const ACTIONS: Record<string, { label: string; from: string[] }> = { accept: { label: "标为已报销", from: ["待报销"] }, reject: { label: "退回，不报销", from: ["待报销", "已报销"] }, reopen: { label: "恢复为待报销", from: ["已报销", "已退回"] } };

/** Map.groupBy is missing in browsers from before 2024. */
const groupBy = (list: ClaimRow[], key: (r: ClaimRow) => string) => { const map = new Map<string, ClaimRow[]>(); for (const r of list) map.set(key(r), [...map.get(key(r)) ?? [], r]); return map; };
const total = (list: ClaimRow[]) => [...new Set(list.map(r => r.currency))].map(c => formatMoney(list.filter(r => r.currency === c).reduce((sum, r) => sum + BigInt(r.value), 0n), c) + " " + c);

/** Claims are ticked and then handled together. Which transfer paid them back can be said for one person at a time. Those paid to the same company are folded into one line with their sum. */
export function Claims({ rows, companies, repayments, today, back, empty }: { rows: ClaimRow[]; companies: { id: string; name: string }[]; repayments: Repayment[]; today: string; back: string; empty: string }) {
  // A tick holds for the state and the name it was made in, so what was just handled is free again.
  const [ticks, setTicks] = useState<Record<string, string>>({}), [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set()), [op, setOp] = useState<string>("accept"), [error, submit, pending] = useActionState(submitBusiness, ""), [target, setTarget] = useState(companies.length ? "" : "new"), [placed, submitJoin, joining] = useActionState(async (_: { error: string; done: string }, { form, done }: { form: FormData; done: string }) => { const error = await submitBusiness("", form); return { error, done: error ? "" : done }; }, { error: "", done: "" });
  // A group stands where its latest claim does. A page holds so many companies, however many claims they have.
  const groups = [...groupBy(rows, r => r.who)], { start, end, foot, top } = usePaged(groups.length, { unit: "家" }), shown = groups.slice(start, end), page = shown.flatMap(([, list]) => list), folds = shown.filter(([, list]) => list.length > 1).map(([who]) => who), open = folds.length > 0 && folds.every(who => unfolded.has(who));
  const fold = (names: string[], on: boolean) => setUnfolded(old => new Set(on ? [...old, ...names] : [...old].filter(n => !names.includes(n))));
  const mark = (r: ClaimRow) => r.state + " " + r.who;
  // Handled claims lose their tick for good, or it would come back once they are as they were.
  useEffect(() => setTicks(old => { const now = new Map(rows.map(r => [r.id, mark(r)])), kept = Object.entries(old).filter(([id, was]) => was && (now.get(id) ?? was) === was); return kept.length === Object.keys(old).length ? old : Object.fromEntries(kept); }), [rows]);
  const ticked = (r: ClaimRow) => ticks[r.id] === mark(r), picked = rows.filter(ticked), all = page.length > 0 && page.every(ticked), whole = picked.length > 0 && picked.length === rows.length;
  /** Of the ticked claims, those the chosen way of handling is for. */
  const chosen = picked.filter(r => ACTIONS[op].from.includes(r.state)), left = picked.length - chosen.length, people = new Set(chosen.map(r => r.cardId));
  const tick = (list: ClaimRow[], on: boolean) => setTicks(old => ({ ...old, ...Object.fromEntries(list.map(r => [r.id, on ? mark(r) : ""])) }));
  const place = (op: "join" | "leave", form: FormData) => { form.set("kind", "fund"); form.set("op", op); const list = op === "leave" ? picked.filter(r => r.merged) : picked, to = target === "new" ? String(form.get("name")).trim() : companies.find(c => c.id === target)?.name;
    for (const r of list) form.append("ids", r.id);
    const payees = new Set(list.map(r => r.payee)).size; startTransition(() => submitJoin({ form, done: op === "join" ? `已将 ${payees} 个收款方加入「${to}」，以后它们的新凭证也会自动归入。` : `已移出 ${payees} 个收款方，恢复按原名称显示。` })); };
  const row = (r: ClaimRow, inside = false) => <li key={r.id} className={inside ? "inside" : undefined}>
    <label className="pick"><input type="checkbox" aria-label={`${r.date} ${r.who} ${r.amount}`} checked={ticked(r)} onChange={e => tick([r], e.target.checked)}/></label>
    <div className="what">{!inside && <strong>{r.who}</strong>}{r.payee !== r.who && <span>{r.payee}</span>}<small>{r.date} · {r.person} · {r.about}</small>{r.more && <small>{r.more}</small>}
      <span className="row-actions" style={{ marginTop: 4, flexWrap: "wrap" }}><Badge>{r.state}</Badge><Link href={"/expenses?files=" + r.id}>{r.files ? `附件 ${r.files}` : "上传发票"}</Link><Link href={"/expenses/" + r.id}>编辑</Link></span></div>
    <strong className="sum">{r.amount}</strong></li>;
  const group = (who: string, list: ClaimRow[]) => { const on = unfolded.has(who), some = list.filter(ticked).length, states = [...groupBy(list, r => r.state)], dates = list.map(r => r.date).sort(), first = dates[0], last = dates.at(-1);
    return <Fragment key={who}><li>
      <label className="pick"><input type="checkbox" aria-label={`${who} 的 ${list.length} 笔`} checked={some === list.length} ref={el => { if (el) el.indeterminate = some > 0 && some < list.length; }} onChange={e => tick(list, e.target.checked)}/></label>
      <div className="what"><button type="button" className="fold" aria-expanded={on} onClick={() => fold([who], !on)}>{who}</button><small>{list.length} 笔 · {first === last ? first : `${first} 至 ${last}`} · {[...new Set(list.map(r => r.person))].join("、")}{list.some(r => r.merged) && ` · ${new Set(list.map(r => r.payee)).size} 个收款方`}{some > 0 && some < list.length && ` · 已选 ${some} 笔`}</small>
        {states.map(([state, part]) => <span className="state" key={state}><Badge>{state}</Badge>{states.length > 1 && <small>{part.length} 笔，{total(part).join("、")}</small>}</span>)}</div>
      <strong className="sum">{total(list).map(t => <span key={t} style={{ display: "block" }}>{t}</span>)}</strong></li>{on && list.map(r => row(r, true))}</Fragment>; };
  const paid = repayments.filter(t => people.has(t.cardId));
  return <>{rows.length > 0 && <form className="claim-tools" onSubmit={event => { event.preventDefault(); place("join", new FormData(event.currentTarget)); }}>
      <div className="toolbar"><div className="actions"><button type="button" className="secondary" onClick={() => tick(page, !all)}>{all ? "取消本页" : "勾选本页"}</button>
        <button type="button" className="secondary" onClick={() => tick(rows, !whole)}>{!whole ? `勾选全部 ${rows.length} 笔` : "全部取消"}</button>
        {folds.length > 0 && <button type="button" className="secondary" onClick={() => fold(open ? groups.map(([who]) => who) : groups.filter(([, list]) => list.length > 1).map(([who]) => who), !open)}>{open ? "全部折叠" : "全部展开"}</button>}</div>
        <span role="status">{picked.length ? <>已选 {picked.length} 笔，共 <strong>{total(picked).join("、")}</strong></> : <span className="muted">勾选凭证后，可以加入自定义公司，或在下方标记报销</span>}</span></div>
      <div className="actions"><select name="companyId" aria-label="自定义公司" required value={target} onChange={e => setTarget(e.target.value)}><option value="" disabled>选择自定义公司</option>{companies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}<option value="new">新建自定义公司…</option></select>
        {target === "new" && <input name="name" aria-label="新公司的名称" required maxLength={100} autoComplete="off" placeholder="名称，例如 京东"/>}
        <button className="secondary" disabled={joining || !picked.length || !target}>加入</button>
        <button type="button" className="secondary" disabled={joining || !picked.some(r => r.merged)} onClick={() => place("leave", new FormData())}>移出</button>
        {placed.error && <p role="alert" style={{ margin: 0 }}>{placed.error}</p>}{placed.done && !picked.length && <span role="status" className="muted">{placed.done}</span>}</div></form>}
    <form onSubmit={event => { event.preventDefault(); const form = new FormData(event.currentTarget); for (const r of chosen) form.append("ids", r.id); startTransition(() => submit(form)); }}>
    <input type="hidden" name="kind" value="fund"/><input type="hidden" name="op" value={op}/><input type="hidden" name="back" value={back}/>
    <div ref={top}/>{rows.length ? <ul className="import-rows">{shown.map(([who, list]) => list.length > 1 ? group(who, list) : row(list[0]))}</ul> : <p className="empty">{empty}</p>}
    {foot}
    {rows.length > 0 && <div className="form-divider"><div className="grid">
      <label>处理方式<select value={op} onChange={e => setOp(e.target.value)}>{Object.entries(ACTIONS).map(([key, a]) => <option key={key} value={key}>{a.label}</option>)}</select><small>{left > 0 ? `已选的 ${picked.length} 笔中，有 ${left} 笔不是${ACTIONS[op].from.map(s => `「${s}」`).join("或")}，不会处理。` : `适用于${ACTIONS[op].from.map(s => `「${s}」`).join("和")}的凭证。`}</small></label>
      {op === "accept" && <><label>报销日期<input type="date" name="on" required max={today} defaultValue={today}/></label>
        <label>对应的报销款<select name="transferId" key={[...people].join()} disabled={people.size !== 1} defaultValue=""><option value="">不关联，从备用金里冲抵</option>{people.size === 1 && paid.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}</select>
          <small>{people.size > 1 ? "一次只选一个人的凭证时，才能关联报销款。" : people.size === 1 && !paid.length ? "这个人还没有收到过公司的款项。" : "公司另外付款报销时选择那笔转账。"}</small></label></>}
      {op === "reject" && <label>退回原因<input name="note" maxLength={200} placeholder="选填，例如 发票抬头不符"/><small>退回后不再计入公司支出，可以随时恢复。</small></label>}</div>
      <div className="actions" style={{ marginTop: 14 }}>{error && <p role="alert" style={{ width: "100%", margin: 0 }}>{error}</p>}<button disabled={pending || !chosen.length}>{pending ? "处理中…" : `处理所选 ${chosen.length} 笔`}</button></div></div>}
  </form></>;
}
