"use client";
import { useState } from "react";
import { BILL_TYPES, billTotals, LANGUAGES, TO_FILL_IN } from "@/lib/bill-terms";
import { CURRENCIES, formatMoney, toMinor } from "@/lib/money";

type Party = { name: string; number: string; address: string; contact: string };
type Subject = Party & { id: string; label: string };
type Line = { description: string; quantity: string; unitPrice: string };
type PayOption = { id: string; entityId: string; label: string; zh: string; en: string; currencies: string[] };
export type BillDraft = { type: string; language: string; number: string; entityId: string; customerId: string; leaseIds: string[]; issuedOn: string; dueOn: string; currency: string; ours: Party; other: Party; payTo: string; taxName: string; taxRate: string; notes: string; reminderDays: string; lines: Line[] };
/** When the bills of a plan come, in place of one number and one date. */
export type Schedule = { firstDue: string; coversFrom: string; payDay: string; cycleMonths: string; month: string; leadDays: string; endDate: string; contractId: string };
export type ContractOption = { id: string; label: string; entityId: string; customerId: string; ours: Party; other: Party; line: Line | null; currency: string; expiresOn: string };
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
export function BillFields({ initial, entities, customers, accounts, numbers, fixed, schedule, contracts = [] }: { schedule?: Schedule; contracts?: ContractOption[]; initial: BillDraft; entities: Subject[]; customers: Subject[]; accounts: PayOption[]; numbers: Record<string, string>; fixed: boolean }) {
  const [draft, setDraft] = useState(initial), [account, setAccount] = useState(""), [numbered, setNumbered] = useState(fixed);
  const set = (changes: Partial<BillDraft>) => setDraft(old => ({ ...old, ...changes })), from = ({ name, number, address, contact }: Subject): Party => ({ name, number, address, contact });
  const line = (index: number, changes: Partial<Line>) => set({ lines: draft.lines.map((l, i) => i === index ? { ...l, ...changes } : l) });
  const payFrom = (id: string, language: string) => { const found = accounts.find(a => a.id === id); return found ? { payTo: found[language === "en" ? "en" : "zh"] } : {}; };
  const [contract, setContract] = useState(schedule?.contractId ?? ""), chosen = contracts.find(c => c.id === contract);
  // Only what is still empty is filled in, so that nothing typed is lost.
  const byContract = (id: string) => { setContract(id); const c = contracts.find(x => x.id === id); if (c) { setAccount(""); set({ entityId: c.entityId, customerId: c.customerId || draft.customerId, ours: c.ours, other: c.other, ...(c.entityId !== draft.entityId && { payTo: "" }), ...(c.line && !draft.lines.some(l => l.description || l.unitPrice) && { lines: [c.line], currency: c.currency }) }); } };
  const paying = accounts.find(a => a.id === account);
  const concerns = [draft.payTo.includes(TO_FILL_IN) && "收款信息里的横线是没有填写的账号，请在这里补全，或先到「银行与账户」填写完整账号再选择。", paying && !paying.currencies.includes(draft.currency) && `所选收款账户没有选择 ${draft.currency}，请核对币种。`].filter(Boolean);
  const locked = draft.leaseIds.length > 0;
  const others = (entityId: string, customerId: string) => { if (chosen && (chosen.entityId !== entityId || (chosen.customerId && chosen.customerId !== customerId))) setContract(""); };
  return <div className="grid">{schedule && <><fieldset className="wide"><legend>付款时间</legend><div className="grid">
      <label><span className="required">每月几号付款</span><input type="number" name="payDay" required min={1} max={31} defaultValue={schedule.payDay} placeholder="例如 10 或 20"/><small>没有这一天的月份，按月底算。</small></label>
      <label><span className="required">几个月付一次</span><input type="number" name="cycleMonths" required min={1} max={60} defaultValue={schedule.cycleMonths}/></label>
      <label><span className="required">下次付款的月份</span><input type="month" name="month" required defaultValue={schedule.month} placeholder="2027-01"/></label>
      <label>首期付款日<input type="date" name="firstDue" defaultValue={schedule.firstDue}/><small>合同第一期的付款日，已过去的也可以填。留空则从下次付款算起。</small></label>
      <label>首期从哪天起算<input type="date" name="coversFrom" defaultValue={schedule.coversFrom}/><small>例如 1 月 20 日付 2 月的租金，首期就填 2 月 1 日。</small></label>
      <label><span className="required">提前几天生成账单</span><input type="number" name="leadDays" required min={0} max={60} defaultValue={schedule.leadDays}/><small>生成时会通知，方便及时发给客户。</small></label>
      <label>结束日期<input type="date" name="endDate" defaultValue={schedule.endDate}/><small>{chosen?.expiresOn ? `留空则到合同到期日 ${chosen.expiresOn} 为止。` : "留空则一直循环，直到停止。"}</small></label>
      <label>关联合同<select name="contractId" value={contract} onChange={e => byContract(e.target.value)}><option value="">不关联</option>{contracts.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}</select><small>选择后填入双方信息。合同终止后不再生成账单。</small></label></div></fieldset></>}
    {draft.leaseIds.map(id => <input key={id} type="hidden" name="leaseIds" value={id}/>)}<input type="hidden" name="lines" value={JSON.stringify(draft.lines)}/>
    <label><span className="required">类型</span><select name="type" value={draft.type} onChange={e => set({ type: e.target.value })}>{BILL_TYPES.map(t => <option key={t}>{t}</option>)}</select></label>
    <label><span className="required">语言</span><select name="language" value={draft.language} onChange={e => set({ language: e.target.value, ...payFrom(account, e.target.value) })}>{LANGUAGES.map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select><small>只影响 PDF 上的固定文字，明细请自行填写。</small></label>
    <label><span className="required">开票主体</span>{locked && <input type="hidden" name="entityId" value={draft.entityId}/>}<select name={locked ? undefined : "entityId"} disabled={locked} required value={draft.entityId} onChange={e => { const found = entities.find(x => x.id === e.target.value)!; setAccount(""); others(found.id, draft.customerId); set({ entityId: found.id, ours: from(found), payTo: "", ...(!numbered && { number: numbers[found.id] ?? numbers[""] }) }); }}>
      <option value="" disabled>请选择</option>{entities.map(e => <option key={e.id} value={e.id}>{e.label}</option>)}</select></label>
    <label><span className="required">用户</span>{locked && <input type="hidden" name="customerId" value={draft.customerId}/>}<select name={locked ? undefined : "customerId"} disabled={locked} required value={draft.customerId} onChange={e => { const found = customers.find(x => x.id === e.target.value)!; others(draft.entityId, found.id); set({ customerId: found.id, other: from(found) }); }}>
      <option value="" disabled>请选择</option>{customers.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}</select></label>
    {!schedule && <label><span className="required">账单编号</span><input name="number" required maxLength={60} value={draft.number} onChange={e => { setNumbered(true); set({ number: e.target.value }); }}/></label>}
    <label><span className="required">币种</span><select name="currency" value={draft.currency} onChange={e => set({ currency: e.target.value })}>{CURRENCIES.map(c => <option key={c}>{c}</option>)}</select></label>
    {!schedule && <><label><span className="required">账单日期</span><input type="date" name="issuedOn" required value={draft.issuedOn} onChange={e => set({ issuedOn: e.target.value })}/></label>
    <label>付款期限<input type="date" name="dueOn" min={draft.issuedOn} value={draft.dueOn} onChange={e => set({ dueOn: e.target.value })}/><small>到期前和逾期后会提醒，留空不提醒。</small></label></>}
    <fieldset className="wide"><legend>明细</legend>{draft.lines.map((l, i) => <div className="bill-line" key={i}>
      <label>说明<input required maxLength={500} value={l.description} onChange={e => line(i, { description: e.target.value })}/></label>
      <label>数量<input required inputMode="decimal" value={l.quantity} onChange={e => line(i, { quantity: e.target.value })}/></label>
      <label>单价<input required inputMode="decimal" value={l.unitPrice} onChange={e => line(i, { unitPrice: e.target.value })}/></label>
      <button type="button" className="link danger-link" aria-label={`删除第 ${i + 1} 项`} disabled={draft.lines.length === 1} onClick={() => set({ lines: draft.lines.filter((_, n) => n !== i) })}>删除</button></div>)}
      <p className="actions"><button type="button" className="secondary" onClick={() => set({ lines: [...draft.lines, { description: "", quantity: "1", unitPrice: "" }] })}>添加一项</button><strong role="status">合计 {total(draft.lines, draft.currency, draft.taxRate)}</strong></p>{schedule && <small>说明和备注里可以写 {"{年月}"}（付款当月）、{"{上月}"} 或 {"{下月}"}，生成账单时换成对应的月份。</small>}</fieldset>
    <label>税项名称<input name="taxName" maxLength={40} value={draft.taxName} onChange={e => set({ taxName: e.target.value })} placeholder="例如 VAT、GST，没有可留空"/></label>
    <label>税率（%）<input name="taxRate" inputMode="decimal" value={draft.taxRate} onChange={e => set({ taxRate: e.target.value })}/></label>
    <label className="wide">收款账户<select value={account} onChange={e => { setAccount(e.target.value); set(payFrom(e.target.value, draft.language)); }}><option value="">不自动填写</option>{accounts.filter(a => a.entityId === draft.entityId).map(a => <option key={a.id} value={a.id}>{a.label}</option>)}</select></label>
    <label className="wide">账单上显示的收款信息<textarea name="payTo" maxLength={2000} rows={5} value={draft.payTo} onChange={e => set({ payTo: e.target.value })}/><small>来自账户的收款资料。请核对，需要时补充分行代码或付款备注。</small></label>
    {concerns.length > 0 && <p className="notice warning wide" role="status" style={{ margin: 0 }}>{concerns.join("")}</p>}
    <PartyFields title="开票方信息" prefix="our" value={draft.ours} onChange={ours => set({ ours })}/>
    <PartyFields title="收票方信息" prefix="other" value={draft.other} onChange={other => set({ other })}/>
    <label className="wide">备注<textarea name="notes" maxLength={5000} rows={3} value={draft.notes} onChange={e => set({ notes: e.target.value })}/><small>会显示在账单上。</small></label>
    <label>{schedule ? "付款日前几天提醒" : "到期前几天提醒"}<input name="reminderDays" value={draft.reminderDays} onChange={e => set({ reminderDays: e.target.value })}/></label>
  </div>;
}
