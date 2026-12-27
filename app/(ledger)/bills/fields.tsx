"use client";
import { useState } from "react";
import { BILL_TYPES, billTotals, LANGUAGES } from "@/lib/bill-terms";
import { CURRENCIES, formatMoney, toMinor } from "@/lib/money";

type Party = { name: string; number: string; address: string; contact: string };
type Subject = Party & { id: string; label: string };
type Line = { description: string; quantity: string; unitPrice: string };
type PayOption = { id: string; entityId: string; label: string; zh: string; en: string };
export type BillDraft = { type: string; language: string; number: string; entityId: string; customerId: string; leaseIds: string[]; issuedOn: string; dueOn: string; currency: string; ours: Party; other: Party; payTo: string; taxName: string; taxRate: string; notes: string; reminderDays: string; lines: Line[] };
const parts = [["name", "Name", "名称", 200], ["number", "Number", "注册编号或税号", 100], ["address", "Address", "地址", 500], ["contact", "Contact", "联系方式", 200]] as const;

function PartyFields({ title, prefix, value, onChange }: { title: string; prefix: "our" | "other"; value: Party; onChange: (party: Party) => void }) {
  return <fieldset className="wide"><legend>{title}</legend><div className="grid">{parts.map(([key, suffix, label, limit]) =>
    <label key={key}><span className={key === "name" ? "required" : undefined}>{label}</span><input name={prefix + suffix} required={key === "name"} maxLength={limit} value={value[key]} onChange={event => onChange({ ...value, [key]: event.target.value })}/></label>)}</div></fieldset>;
}
function total(lines: Line[], currency: string, taxRate: string) {
  try {
    const sum = billTotals(lines.filter(l => l.description || l.unitPrice).map(l => { if (!/^\d{1,7}(\.\d{1,4})?$/.test(l.quantity)) throw 0; return { quantity: l.quantity, unitPrice: toMinor(l.unitPrice, currency) }; }), /^\d{1,2}(\.\d{1,3})?$/.test(taxRate) ? taxRate : "0");
    return `${formatMoney(sum.total, currency)} ${currency}${sum.tax ? `（含税 ${formatMoney(sum.tax, currency)}）` : ""}`;
  } catch { return "填写数量和单价后计算"; }
}

/** Choosing a subject, customer or account fills in the text from the records; the text itself is what gets printed. */
export function BillFields({ initial, entities, customers, accounts, numbers, fixed }: { initial: BillDraft; entities: Subject[]; customers: Subject[]; accounts: PayOption[]; numbers: Record<string, string>; fixed: boolean }) {
  const [draft, setDraft] = useState(initial), [account, setAccount] = useState(""), [numbered, setNumbered] = useState(fixed);
  const set = (changes: Partial<BillDraft>) => setDraft(old => ({ ...old, ...changes })), from = ({ name, number, address, contact }: Subject): Party => ({ name, number, address, contact });
  const line = (index: number, changes: Partial<Line>) => set({ lines: draft.lines.map((l, i) => i === index ? { ...l, ...changes } : l) });
  const payFrom = (id: string, language: string) => { const found = accounts.find(a => a.id === id); return found ? { payTo: found[language === "en" ? "en" : "zh"] } : {}; };
  const locked = draft.leaseIds.length > 0;
  return <div className="grid">{draft.leaseIds.map(id => <input key={id} type="hidden" name="leaseIds" value={id}/>)}<input type="hidden" name="lines" value={JSON.stringify(draft.lines)}/>
    <label><span className="required">类型</span><select name="type" value={draft.type} onChange={e => set({ type: e.target.value })}>{BILL_TYPES.map(t => <option key={t}>{t}</option>)}</select></label>
    <label><span className="required">语言</span><select name="language" value={draft.language} onChange={e => set({ language: e.target.value, ...payFrom(account, e.target.value) })}>{LANGUAGES.map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select><small>只影响 PDF 上的固定文字，明细请自行填写。</small></label>
    <label><span className="required">开票主体</span>{locked && <input type="hidden" name="entityId" value={draft.entityId}/>}<select name={locked ? undefined : "entityId"} disabled={locked} required value={draft.entityId} onChange={e => { const found = entities.find(x => x.id === e.target.value)!; setAccount(""); set({ entityId: found.id, ours: from(found), payTo: "", ...(!numbered && { number: numbers[found.id] ?? numbers[""] }) }); }}>
      <option value="" disabled>请选择</option>{entities.map(e => <option key={e.id} value={e.id}>{e.label}</option>)}</select></label>
    <label><span className="required">用户</span>{locked && <input type="hidden" name="customerId" value={draft.customerId}/>}<select name={locked ? undefined : "customerId"} disabled={locked} required value={draft.customerId} onChange={e => { const found = customers.find(x => x.id === e.target.value)!; set({ customerId: found.id, other: from(found) }); }}>
      <option value="" disabled>请选择</option>{customers.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}</select></label>
    <label><span className="required">账单编号</span><input name="number" required maxLength={60} value={draft.number} onChange={e => { setNumbered(true); set({ number: e.target.value }); }}/></label>
    <label><span className="required">币种</span><select name="currency" value={draft.currency} onChange={e => set({ currency: e.target.value })}>{CURRENCIES.map(c => <option key={c}>{c}</option>)}</select></label>
    <label><span className="required">账单日期</span><input type="date" name="issuedOn" required value={draft.issuedOn} onChange={e => set({ issuedOn: e.target.value })}/></label>
    <label>付款期限<input type="date" name="dueOn" min={draft.issuedOn} value={draft.dueOn} onChange={e => set({ dueOn: e.target.value })}/><small>到期前和逾期后会提醒，留空不提醒。</small></label>
    <fieldset className="wide"><legend>明细</legend>{draft.lines.map((l, i) => <div className="bill-line" key={i}>
      <label>说明<input required maxLength={500} value={l.description} onChange={e => line(i, { description: e.target.value })}/></label>
      <label>数量<input required inputMode="decimal" value={l.quantity} onChange={e => line(i, { quantity: e.target.value })}/></label>
      <label>单价<input required inputMode="decimal" value={l.unitPrice} onChange={e => line(i, { unitPrice: e.target.value })}/></label>
      <button type="button" className="link danger-link" aria-label={`删除第 ${i + 1} 项`} disabled={draft.lines.length === 1} onClick={() => set({ lines: draft.lines.filter((_, n) => n !== i) })}>删除</button></div>)}
      <p className="actions"><button type="button" className="secondary" onClick={() => set({ lines: [...draft.lines, { description: "", quantity: "1", unitPrice: "" }] })}>添加一项</button><strong role="status">合计 {total(draft.lines, draft.currency, draft.taxRate)}</strong></p></fieldset>
    <label>税项名称<input name="taxName" maxLength={40} value={draft.taxName} onChange={e => set({ taxName: e.target.value })} placeholder="例如 VAT、GST，没有可留空"/></label>
    <label>税率（%）<input name="taxRate" inputMode="decimal" value={draft.taxRate} onChange={e => set({ taxRate: e.target.value })}/></label>
    <label className="wide">收款账户<select value={account} onChange={e => { setAccount(e.target.value); set(payFrom(e.target.value, draft.language)); }}><option value="">不自动填写</option>{accounts.filter(a => a.entityId === draft.entityId).map(a => <option key={a.id} value={a.id}>{a.label}</option>)}</select></label>
    <label className="wide">账单上显示的收款信息<textarea name="payTo" maxLength={2000} rows={5} value={draft.payTo} onChange={e => set({ payTo: e.target.value })}/><small>来自账户的收款资料。请核对，需要时补充分行代码或付款备注。</small></label>
    <PartyFields title="开票方信息" prefix="our" value={draft.ours} onChange={ours => set({ ours })}/>
    <PartyFields title="收票方信息" prefix="other" value={draft.other} onChange={other => set({ other })}/>
    <label className="wide">备注<textarea name="notes" maxLength={5000} rows={3} value={draft.notes} onChange={e => set({ notes: e.target.value })}/><small>会显示在账单上。</small></label>
    <label>到期前几天提醒<input name="reminderDays" value={draft.reminderDays} onChange={e => set({ reminderDays: e.target.value })}/></label>
  </div>;
}
