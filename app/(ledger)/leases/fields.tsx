"use client";
import { useState } from "react";
import { CurrencyOptions } from "@/components/currency-options";
import { NotesField } from "@/components/notes-field";
import { type PickableResource, ResourcePicker } from "@/components/resource-picker";
import { CONTRACT_STATES, CYCLES, periodEnd } from "@/lib/business-terms";
import { validDate } from "@/lib/calendar";

export type LeaseDraft = { customerId: string; startsOn: string; expiresOn: string; cycleMonths: number; amount: string; currency: string; deposit: string; contractState: string; customerIps: string; graceDays: string; reminderDays: string; notes: string; resourceIds: string[] };

export function LeaseFields({ initial, customers, customerName, resources }: { initial: LeaseDraft; customers: { id: string; name: string }[]; customerName?: string; resources: PickableResource[] }) {
  const [startsOn, setStart] = useState(initial.startsOn), [cycle, setCycle] = useState(initial.cycleMonths), [expiresOn, setEnd] = useState(initial.expiresOn);
  // Until a lease exists its first period follows the start and the cycle.
  function follow(start: string, months: number) { if (!customerName && validDate(start)) setEnd(periodEnd(start, months)); }
  return <div className="grid">
    {customerName ? <label className="wide">租用用户<input value={customerName} disabled readOnly/></label>
      : <label className="wide"><span className="required">租用用户</span><select name="customerId" required defaultValue={initial.customerId}><option value="" disabled>请选择</option>{customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
    <ResourcePicker resources={resources} initial={initial.resourceIds} legend="租用资源（可多选）" empty="没有空闲的资源，请先在「资源管理」添加。"/>
    <label><span className="required">开始日期</span><input type="date" name="startsOn" required value={startsOn} onChange={event => { setStart(event.target.value); follow(event.target.value, cycle); }}/></label>
    <label><span className="required">付款周期</span><select name="cycleMonths" value={cycle} onChange={event => { const months = Number(event.target.value); setCycle(months); follow(startsOn, months); }}>{CYCLES.map(([months, name]) => <option key={months} value={months}>{name}</option>)}</select></label>
    <label><span className="required">到期日期</span><input type="date" name="expiresOn" required min={startsOn} value={expiresOn} onChange={event => setEnd(event.target.value)}/><small>已付费用覆盖的最后一天。</small></label>
    <label>每期金额<input name="amount" inputMode="decimal" defaultValue={initial.amount}/></label>
    <label>币种<select name="currency" defaultValue={initial.currency}><CurrencyOptions/></select></label>
    <label>押金<input name="deposit" inputMode="decimal" defaultValue={initial.deposit}/><small>币种与每期金额相同，没有可留空。</small></label>
    <label>合同<select name="contractState" defaultValue={initial.contractState}><option value="">未记录</option>{CONTRACT_STATES.map(s => <option key={s}>{s}</option>)}</select></label>
    <label className="wide">客户自带 IP<textarea name="customerIps" maxLength={5000} rows={2} defaultValue={initial.customerIps} placeholder="203.0.113.0/24"/><small>用户自己的地址段，每行一个。公司的地址段请在上面选择。</small></label>
    <label>提前几天提醒<input name="reminderDays" defaultValue={initial.reminderDays}/></label>
    <label>到期后保留天数<input name="graceDays" type="number" min={0} max={365} defaultValue={initial.graceDays}/><small>超过这个天数仍未续费，会自动退租并释放资源。留空则不自动退租，只会每天提醒。</small></label>
    <NotesField initial={initial.notes}/>
  </div>;
}
