"use client";
import Link from "next/link";
import { useState } from "react";
import { BusinessForm } from "@/components/business";
import { Badge } from "@/components/page";
import { addDays } from "@/lib/calendar";
import { fitInvoice, paidBefore, type RenewalInvoice, showAmount } from "@/lib/whmcs-terms";

export type Payable = { invoices: RenewalInvoice[]; unpaid: number } | null;
/** Says why there is no invoice to choose. */
export function NoInvoices({ payable }: { payable: Payable }) {
  return <p className="muted">{!payable ? <>这个用户还没有对应的 WHMCS 客户。在 <Link href="/whmcs">WHMCS 账单</Link>打开他的任意一份账单，选好对应用户后，这里会列出可关联的账单。</>
    : payable.unpaid ? `没有可关联的已付账单。这个用户还有 ${payable.unpaid} 份未付账单，付款并同步后会出现在这里。` : "这个用户没有可关联的已付账单。"}</p>;
}

/** Renews one lease, by hand or with an invoice the customer paid in WHMCS. */
export function Renew({ lease, next, payable }: { lease: { id: string; expiresOn: string; amount: string; currency: string }; next: string; payable: Payable }) {
  const [chosen, setChosen] = useState(""), [expiresOn, setEnd] = useState(next), [amount, setAmount] = useState(lease.amount);
  const usable = (payable?.invoices ?? []).filter(i => !i.usedBy.includes(lease.id)).map(i => ({ ...i, fit: fitInvoice(lease, i), before: paidBefore(lease.expiresOn, i) }));
  const current = usable.filter(i => i.fit || !i.before).sort((a, b) => rank(b) - rank(a)), before = usable.filter(i => !i.fit && i.before);
  function rank(i: { fit: { exact: boolean } | null }) { return i.fit ? i.fit.exact ? 2 : 1 : 0; }
  function choose(id: string) {
    const fit = usable.find(i => i.id === id)?.fit;
    setChosen(id); setEnd(fit?.expiresOn ?? next); setAmount(fit?.amount ?? lease.amount);
  }
  const row = (i: typeof usable[number]) => <li key={i.id}><label className="pick"><input type="radio" name="invoiceId" value={i.id} checked={chosen === i.id} onChange={() => choose(i.id)}/>
    <span><strong>{i.name}</strong> <Badge>{i.state}</Badge> {i.fit && <span className="badge good">{i.fit.exact ? "账期和金额相符" : "账期相符"}</span>} {i.open && <span className="badge warn">未付清</span>} {Number(i.refunded) > 0 && <span className="badge bad">已退款 {showAmount(i.refunded, i.currency)}</span>}
      <small>{i.paidOn} 付款，共 {showAmount(i.total, i.currency)}{Number(i.credit) > 0 && `，其中 WHMCS 余额抵扣 ${showAmount(i.credit, i.currency)}`}{i.usedBy.length > 0 && `，已用于续费另外 ${i.usedBy.length} 份租用`}</small>
      {i.lines.map((l, at) => <small key={at}>{l.text}，{showAmount(l.amount, i.currency)}</small>)}</span></label></li>;
  return <BusinessForm kind="lease" op="renew" id={lease.id} submitLabel={chosen ? `确认账单 ${usable.find(i => i.id === chosen)?.name ?? ""} 并续费` : "确认续费"} inline>
    <input type="hidden" name="prior" value={lease.expiresOn}/>
    {!usable.length ? <NoInvoices payable={payable}/> : <fieldset className="invoice-picks"><legend>关联 WHMCS 账单</legend>
      <ul><li><label className="pick"><input type="radio" name="invoiceId" value="" checked={!chosen} onChange={() => choose("")}/><span>不关联账单</span></label></li>{current.map(row)}</ul>
      {before.length > 0 && <details><summary>以前账期的账单 {before.length} 份</summary><ul>{before.map(row)}</ul></details>}</fieldset>}
    <div className="grid">
      <label><span className="required">新到期日</span><input type="date" name="expiresOn" required min={addDays(lease.expiresOn, 1)} value={expiresOn} onChange={event => setEnd(event.target.value)}/></label>
      <label>本次金额（{lease.currency}）<input name="amount" inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)}/></label>
      <label className="wide">备注<input name="detail" maxLength={200} placeholder="选填，例如付款方式"/></label></div>
    <p className="muted">续费只更新到期日，不会记录收入。待入账的收款仍在「WHMCS 账单」里入账。</p>
  </BusinessForm>;
}
