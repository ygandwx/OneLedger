"use client";
import Link from "next/link";
import { useState } from "react";
import { BusinessForm } from "@/components/business";
import { formatMoney, toMinor } from "@/lib/money";
import { fitInvoice, leasesFor, showAmount, usedFor } from "@/lib/whmcs-terms";
import { type Joint, JointRow, NoInvoices, type Payable, ShareCheck } from "./renew";

/** All that one customer rents, to renew in one go or to put on one bill. */
export function Together({ customerId, leases, payable, closeHref }: { customerId: string; payable: Payable; leases: Joint[]; closeHref: string }) {
  const [rows, setRows] = useState(leases.map(l => ({ ...l, chosen: true })));
  const change = (id: string, changes: Partial<typeof rows[number]>) => setRows(old => old.map(r => r.id === id ? { ...r, ...changes } : r));
  const [paidWith, setPaidWith] = useState(""), invoices = (payable?.invoices ?? []).filter(i => leases.some(l => !usedFor(i, l.id))), invoice = invoices.find(i => i.id === paidWith);
  // Leases the invoice carries on take its days and are chosen. Without any, the choice stays, except for those it already renewed.
  function pay(id: string) {
    const picked = invoices.find(i => i.id === id), ids = picked ? leasesFor(picked, leases).ids : [];
    setPaidWith(id);
    setRows(old => old.map(r => { const lease = leases.find(l => l.id === r.id)!; return { ...r, next: (picked && fitInvoice(lease, picked)?.expiresOn) ?? lease.next, chosen: ids.length ? ids.includes(r.id) : r.chosen && !(picked && usedFor(picked, r.id)) }; }));
  }
  const chosen = rows.filter(r => r.chosen), sums = new Map<string, bigint>();
  for (const r of chosen) try { sums.set(r.currency, (sums.get(r.currency) ?? 0n) + (r.amount.trim() ? toMinor(r.amount, r.currency) : 0n)); } catch { /* still being typed */ }
  const apart = new Set(chosen.map(r => r.entityId)).size > 1 ? "出租主体" : new Set(chosen.map(r => r.currency)).size > 1 ? "币种" : "";
  return <>
    <section><h3>合开账单</h3><p className="muted">为下面勾选的租用开一份账单，每份租用一行，内容是到期后的下一期。请在续费之前开。</p>
      {!chosen.length ? <p className="muted">请先勾选租用。</p> : apart ? <p className="notice">所选租用的{apart}不同，不能开在同一份账单上，请分开勾选。</p>
        : <p><Link className="btn secondary" href={"/bills?edit=new&lease=" + chosen.map(r => r.id).join(",")}>为 {chosen.length} 份租用开账单</Link></p>}</section>
    <section><h3>一起续费</h3><BusinessForm kind="lease" op="renewMany" id={customerId} submitLabel={`确认续费 ${chosen.length} 份`} cancelHref={closeHref}>
      {!invoices.length ? <NoInvoices payable={payable}/> : <label>关联 WHMCS 账单<select name="invoiceId" value={paidWith} onChange={event => pay(event.target.value)}><option value="">不关联账单</option>{invoices.map(i => <option key={i.id} value={i.id}>{`${i.name} · ${i.paidOn} 付款 · ${showAmount(i.total, i.currency)} · ${i.state}${Number(i.refunded) > 0 ? " · 已部分退款" : ""}${leases.some(l => !usedFor(i, l.id) && fitInvoice(l, i)) ? " · 账期相符" : ""}`}</option>)}</select><small>会关联到下面勾选的每一份租用。选账单后会自动勾选相符的，请核对。</small></label>}
      <ul className="joint-leases">{rows.map(r => <JointRow key={r.id} row={r} change={changes => change(r.id, changes)}/>)}</ul>
      <p role="status"><strong>合计 {[...sums].map(([currency, sum]) => `${formatMoney(sum, currency)} ${currency}`).join("，") || "0"}</strong></p>
      {invoice && <ShareCheck invoice={invoice} chosen={chosen}/>}
      <label>备注<input name="detail" maxLength={200} placeholder="选填，会写进每份租用的历史"/></label>
      <p className="muted">有一份不能续费时，全部都不会改动。续费不会记录收入。</p></BusinessForm></section>
  </>;
}
