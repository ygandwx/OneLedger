"use client";

import { useActionState } from "react";
import { CURRENCIES } from "@/lib/money";
import { fetchRates, saveRate } from "./actions";

export function RateForms({ today, base, quote }: { today: string; base: string; quote: string }) {
  const [manualMessage, manualAction, saving] = useActionState(saveRate, "");
  const [syncMessage, syncAction, syncing] = useActionState(fetchRates, "");
  const currencies = CURRENCIES.map(c => <option key={c}>{c}</option>);
  return <div className="columns">
    <section className="panel"><h2>手动录入</h2>
      <form action={manualAction} className="grid">
        <label>报价日期<input type="date" name="date" defaultValue={today} required /></label>
        <label>基准币种<select name="base" defaultValue={base}>{currencies}</select></label>
        <label>目标币种<select name="quote" defaultValue={quote}>{currencies}</select></label>
        <label>汇率（1 基准币兑多少目标币）<input name="rate" inputMode="decimal" required /></label>
        <div className="actions wide"><button disabled={saving}>保存汇率</button></div>
      </form><p role="status">{manualMessage}</p>
    </section>
    <section className="panel"><h2>自动获取</h2>
      <form action={syncAction} className="grid">
        <label>日期<input type="date" name="date" max={today} /><small>留空获取最新报价。来源为 Frankfurter，不含虚拟货币。</small></label>
        <div className="actions wide"><button className="secondary" disabled={syncing}>获取报价</button></div>
      </form><p role="status">{syncMessage}</p>
    </section>
  </div>;
}
