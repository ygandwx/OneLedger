"use client";
import Link from "next/link";
import { useState } from "react";
import { BusinessForm } from "@/components/business";
import { addDays } from "@/lib/calendar";
import { formatMoney, toMinor } from "@/lib/money";

export type Joint = { id: string; name: string; entityId: string; entity: string; currency: string; expiresOn: string; next: string; amount: string };

/** All that one customer rents, to renew in one go or to put on one bill. */
export function Together({ customerId, leases, closeHref }: { customerId: string; leases: Joint[]; closeHref: string }) {
  const [rows, setRows] = useState(leases.map(l => ({ ...l, chosen: true })));
  const change = (id: string, changes: Partial<typeof rows[number]>) => setRows(old => old.map(r => r.id === id ? { ...r, ...changes } : r));
  const chosen = rows.filter(r => r.chosen), sums = new Map<string, bigint>();
  for (const r of chosen) try { sums.set(r.currency, (sums.get(r.currency) ?? 0n) + (r.amount.trim() ? toMinor(r.amount, r.currency) : 0n)); } catch { /* still being typed */ }
  const apart = new Set(chosen.map(r => r.entityId)).size > 1 ? "出租主体" : new Set(chosen.map(r => r.currency)).size > 1 ? "币种" : "";
  return <>
    <section><h3>合开账单</h3><p className="muted">为下面勾选的租用开一份账单，每份租用一行，内容是到期后的下一期。请在续费之前开。</p>
      {!chosen.length ? <p className="muted">请先勾选租用。</p> : apart ? <p className="notice">所选租用的{apart}不同，不能开在同一份账单上，请分开勾选。</p>
        : <p><Link className="btn secondary" href={"/bills?edit=new&lease=" + chosen.map(r => r.id).join(",")}>为 {chosen.length} 份租用开账单</Link></p>}</section>
    <section><h3>一起续费</h3><BusinessForm kind="lease" op="renewMany" id={customerId} submitLabel={`确认续费 ${chosen.length} 份`} cancelHref={closeHref}>
      <ul className="joint-leases">{rows.map(r => <li key={r.id}>
        <label className="pick"><input type="checkbox" name="leaseIds" value={r.id} checked={r.chosen} onChange={event => change(r.id, { chosen: event.target.checked })}/><span><strong>{r.name}</strong><small>{r.entity} · 现在 {r.expiresOn} 到期</small></span></label>
        <input type="hidden" name={"prior:" + r.id} value={r.expiresOn}/>
        <label>新到期日<input type="date" name={"expiresOn:" + r.id} required={r.chosen} disabled={!r.chosen} min={addDays(r.expiresOn, 1)} value={r.next} onChange={event => change(r.id, { next: event.target.value })}/></label>
        <label>本次金额（{r.currency}）<input name={"amount:" + r.id} inputMode="decimal" disabled={!r.chosen} value={r.amount} onChange={event => change(r.id, { amount: event.target.value })}/></label></li>)}</ul>
      <p role="status"><strong>合计 {[...sums].map(([currency, sum]) => `${formatMoney(sum, currency)} ${currency}`).join("，") || "0"}</strong></p>
      <label>备注<input name="detail" maxLength={200} placeholder="选填，会写进每份租用的历史"/></label>
      <p className="muted">有一份不能续费时，全部都不会改动。续费不会记录收入。</p></BusinessForm></section>
  </>;
}
