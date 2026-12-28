"use client";
import Link from "next/link";
import { useState } from "react";
import { BusinessForm } from "@/components/business";
import { Badge } from "@/components/page";
import { addDays } from "@/lib/calendar";
import { compareShare, fitInvoice, leasesFor, paidBefore, type RenewalInvoice, showAmount, usedFor } from "@/lib/whmcs-terms";

export type Payable = { invoices: RenewalInvoice[]; unpaid: number } | null;
/** Says why there is no invoice to choose. */
export function NoInvoices({ payable }: { payable: Payable }) {
  return <p className="muted">{!payable ? <>这个用户还没有对应的 WHMCS 客户。在 <Link href="/whmcs">WHMCS 账单</Link>打开他的任意一份账单，选好对应用户后，这里会列出可关联的账单。</>
    : payable.unpaid ? `没有可关联的已付账单。这个用户还有 ${payable.unpaid} 份未付账单，付款并同步后会出现在这里。` : "这个用户没有可关联的已付账单。"}</p>;
}

/** One of several leases to renew, with its own days and price. */
export type Joint = { id: string; name: string; entityId: string; entity: string; currency: string; expiresOn: string; next: string; amount: string };
export function JointRow({ row: r, change }: { row: Joint & { chosen: boolean }; change: (changes: Partial<Joint & { chosen: boolean }>) => void }) {
  return <li><label className="pick"><input type="checkbox" name="leaseIds" value={r.id} checked={r.chosen} onChange={event => change({ chosen: event.target.checked })}/><span><strong>{r.name}</strong><small>{r.entity} · 现在 {r.expiresOn} 到期</small></span></label>
    <input type="hidden" name={"prior:" + r.id} value={r.expiresOn}/>
    <label>新到期日<input type="date" name={"expiresOn:" + r.id} required={r.chosen} disabled={!r.chosen} min={addDays(r.expiresOn, 1)} value={r.next} onChange={event => change({ next: event.target.value })}/></label>
    <label>本次金额（{r.currency}）<input name={"amount:" + r.id} inputMode="decimal" disabled={!r.chosen} value={r.amount} onChange={event => change({ amount: event.target.value })}/></label></li>;
}
/** Holds the chosen renewals against the invoice. A difference is told, and stops nothing. */
export function ShareCheck({ invoice, chosen }: { invoice: RenewalInvoice; chosen: { amount: string; currency: string }[] }) {
  const c = compareShare(invoice, chosen), show = (amount: string) => showAmount(amount, invoice.currency), gap = Number(c?.gap ?? 0);
  return <p className={"notice" + (c && gap ? " warning" : "")} role="status">账单 {invoice.name} 不含手续费 {show(invoice.net)}{Number(invoice.refunded) > 0 && `（已扣除退款 ${show(invoice.refunded)}）`}{!c ? "。币种不同或金额没有填好，没有核对合计。" : <>{Number(c.taken) !== 0 && `，之前已续 ${show(c.taken)}`}，这次续费合计 {show(c.sum)}。{!gap ? "金额一致。" : gap > 0 ? `账单还有 ${show(c.gap)} 没有对应的租用，可以以后再续。` : `续费合计比账单多 ${show(c.gap.replace("-", ""))}，请核对。`}</>}</p>;
}

/** Renews one lease, by hand or with an invoice the customer paid in WHMCS. Other leases the same invoice carries on can be renewed along with it. */
export function Renew({ lease, customerId, others, next, payable }: { lease: { id: string; expiresOn: string; amount: string; currency: string }; customerId: string; others: Joint[]; next: string; payable: Payable }) {
  const [chosen, setChosen] = useState(""), [expiresOn, setEnd] = useState(next), [amount, setAmount] = useState(lease.amount), [along, setAlong] = useState<(Joint & { chosen: boolean })[]>([]);
  const usable = (payable?.invoices ?? []).filter(i => !usedFor(i, lease.id)).map(i => ({ ...i, fit: fitInvoice(lease, i), before: paidBefore(lease.expiresOn, i) }));
  const current = usable.filter(i => i.fit || !i.before).sort((a, b) => rank(b) - rank(a)), before = usable.filter(i => !i.fit && i.before);
  const invoice = usable.find(i => i.id === chosen), joined = along.filter(r => r.chosen), many = joined.length > 0, field = (name: string) => many ? `${name}:${lease.id}` : name;
  function rank(i: { fit: { exact: boolean } | null }) { return i.fit ? i.fit.exact ? 2 : 1 : 0; }
  function choose(id: string) {
    const picked = usable.find(i => i.id === id), fit = picked?.fit, group = picked && fit ? leasesFor(picked, [lease, ...others]) : null;
    // Shared with others, a line is more than this lease alone, so its own price is kept.
    const even = Boolean(group?.even), shared = others.some(o => picked && !usedFor(picked, o.id) && fitInvoice(o, picked));
    setChosen(id); setEnd(fit?.expiresOn ?? next); setAmount((shared || even) && lease.amount ? lease.amount : fit?.amount ?? lease.amount);
    // The others are offered. They start out chosen only when all prices together are just what the invoice says.
    setAlong(!picked ? [] : others.flatMap(o => { const theirs = usedFor(picked, o.id) ? null : fitInvoice(o, picked); return theirs ? [{ ...o, next: theirs.expiresOn, chosen: even && o.currency === picked.currency }] : []; }));
  }
  const row = (i: typeof usable[number]) => <li key={i.id}><label className="pick"><input type="radio" name="invoiceId" value={i.id} checked={chosen === i.id} onChange={() => choose(i.id)}/>
    <span><strong>{i.name}</strong> <Badge>{i.state}</Badge> {i.fit && <span className="badge good">{i.fit.exact ? "账期和金额相符" : "账期相符"}</span>} {i.open && <span className="badge warn">未付清</span>} {Number(i.refunded) > 0 && <span className="badge bad">已退款 {showAmount(i.refunded, i.currency)}</span>}
      <small>{i.paidOn} 付款，共 {showAmount(i.total, i.currency)}{Number(i.credit) > 0 && `，其中 WHMCS 余额抵扣 ${showAmount(i.credit, i.currency)}`}</small>
      {i.lines.map((l, at) => <small key={at}>{l.text}，{showAmount(l.amount, i.currency)}</small>)}
      {i.used.length > 0 && <small>已续：{i.used.map(u => `${u.name}（${showAmount(u.amount, u.currency)}）`).join("；")}</small>}</span></label></li>;
  return <BusinessForm kind="lease" op={many ? "renewMany" : "renew"} id={many ? customerId : lease.id} submitLabel={invoice ? `确认账单 ${invoice.name} 并续费${many ? ` ${joined.length + 1} 份` : ""}` : "确认续费"} inline>
    <input type="hidden" name={field("prior")} value={lease.expiresOn}/>{many && <input type="hidden" name="leaseIds" value={lease.id}/>}
    {!usable.length ? <NoInvoices payable={payable}/> : <fieldset className="invoice-picks"><legend>关联 WHMCS 账单</legend>
      <ul><li><label className="pick"><input type="radio" name="invoiceId" value="" checked={!chosen} onChange={() => choose("")}/><span>不关联账单</span></label></li>{current.map(row)}</ul>
      {before.length > 0 && <details><summary>以前账期的账单 {before.length} 份</summary><ul>{before.map(row)}</ul></details>}</fieldset>}
    <div className="grid">
      <label><span className="required">新到期日</span><input type="date" name={field("expiresOn")} required min={addDays(lease.expiresOn, 1)} value={expiresOn} onChange={event => setEnd(event.target.value)}/></label>
      <label>本次金额（{lease.currency}）<input name={field("amount")} inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)}/></label></div>
    {along.length > 0 && <div className="along"><h4>这个用户还有 {along.length} 份租用与账单账期相符，勾选后一起续费</h4>
      <ul className="joint-leases">{along.map(r => <JointRow key={r.id} row={r} change={changes => setAlong(old => old.map(o => o.id === r.id ? { ...o, ...changes } : o))}/>)}</ul></div>}
    {invoice && <ShareCheck invoice={invoice} chosen={[{ amount, currency: lease.currency }, ...joined]}/>}
    <label>备注<input name="detail" maxLength={200} placeholder={many ? "选填，会写进每份租用的历史" : "选填，例如付款方式"}/></label>
    <p className="muted">续费只更新到期日，不会记录收入。待入账的收款仍在「WHMCS 账单」里入账。</p>
  </BusinessForm>;
}
