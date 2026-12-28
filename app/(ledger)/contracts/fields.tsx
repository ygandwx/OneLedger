"use client";
import { useState } from "react";
import { CurrencyOptions } from "@/components/currency-options";
import { NotesField } from "@/components/notes-field";
import { type PickableResource, ResourcePicker } from "@/components/resource-picker";

type Party = { name: string; number: string; address: string; contact: string };
type Subject = Party & { id: string; label: string };
export type ContractDraft = { title: string; number: string; entityId: string; customerId: string; ours: Party; other: Party; signedOn: string; startsOn: string; expiresOn: string; amount: string; currency: string; reminderDays: string; notes: string; resourceIds: string[] };
const parts = [["name", "Name", "名称", 200], ["number", "Number", "注册编号或证件号", 100], ["address", "Address", "地址", 500], ["contact", "Contact", "联系人及联系方式", 200]] as const;

function PartyFields({ title, prefix, value, onChange }: { title: string; prefix: "our" | "other"; value: Party; onChange: (party: Party) => void }) {
  return <fieldset className="wide"><legend>{title}</legend><div className="grid">{parts.map(([key, suffix, label, limit]) =>
    <label key={key}><span className={key === "name" ? "required" : undefined}>{label}</span><input name={prefix + suffix} required={key === "name"} maxLength={limit} value={value[key]} onChange={event => onChange({ ...value, [key]: event.target.value })}/></label>)}</div></fieldset>;
}

/** Choosing a subject or customer fills in its side from the records; the text can then be changed to match the signed copy. */
export function ContractFields({ initial, entities, customers, resources }: { initial: ContractDraft; entities: Subject[]; customers: Subject[]; resources: PickableResource[] }) {
  const [entityId, setEntity] = useState(initial.entityId), [ours, setOurs] = useState(initial.ours), [other, setOther] = useState(initial.other);
  const from = ({ name, number, address, contact }: Subject): Party => ({ name, number, address, contact });
  return <div className="grid">
    <label className="wide"><span className="required">合同名称</span><input name="title" required maxLength={200} defaultValue={initial.title} placeholder="例如 服务器租用合同"/></label>
    <label>合同编号<input name="number" maxLength={100} defaultValue={initial.number}/></label>
    <label>签订日期<input type="date" name="signedOn" defaultValue={initial.signedOn}/></label>
    <label><span className="required">我方主体</span><select name="entityId" required value={entityId} onChange={event => { setEntity(event.target.value); const found = entities.find(e => e.id === event.target.value); if (found) setOurs(from(found)); }}>
      <option value="" disabled>请选择</option>{entities.map(e => <option key={e.id} value={e.id}>{e.label}</option>)}</select></label>
    <label>对方用户<select name="customerId" defaultValue={initial.customerId} onChange={event => { const found = customers.find(c => c.id === event.target.value); if (found) setOther(from(found)); }}>
      <option value="">不关联用户</option>{customers.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}</select></label>
    <PartyFields title="我方信息" prefix="our" value={ours} onChange={setOurs}/>
    <PartyFields title="对方信息" prefix="other" value={other} onChange={setOther}/>
    <label>生效日期<input type="date" name="startsOn" defaultValue={initial.startsOn}/></label>
    <label>到期日期<input type="date" name="expiresOn" defaultValue={initial.expiresOn}/><small>留空表示长期有效。</small></label>
    <label>合同金额<input name="amount" inputMode="decimal" defaultValue={initial.amount}/></label>
    <label>币种<select name="currency" defaultValue={initial.currency}><CurrencyOptions/></select></label>
    <label>到期前几天提醒<input name="reminderDays" defaultValue={initial.reminderDays}/></label>
    {entityId ? <ResourcePicker resources={resources} initial={initial.resourceIds} entityId={entityId} legend="关联资源（可多选）" empty="这个主体名下还没有资源。"/> : <p className="muted wide">选择我方主体后，可关联它名下的资源。</p>}
    <NotesField initial={initial.notes}/>
  </div>;
}
