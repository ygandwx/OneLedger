"use client";

import { NotesField } from "@/components/notes-field";
import { useState } from "react";
import { CurrencyPicker, type CurrencyChoice } from "@/components/currency-picker";
import { JurisdictionField } from "@/components/jurisdiction-field";

export function EntityFields({ initial }: { initial: { name: string; type: string; jurisdiction: string; state: string; currencies: CurrencyChoice; notes: string } }) {
  const [type, setType] = useState(initial.type);
  const [currencies, setCurrencies] = useState(initial.currencies);
  return <div className="grid">
    <label className="wide"><span className="required">名称</span><input name="name" required defaultValue={initial.name} placeholder="例如 本人，或公司简称"/></label>
    <label><span className="required">类型</span><select name="type" required value={type} onChange={event => setType(event.target.value)}>
      <option disabled value="">请选择</option><option>个人</option><option>公司</option>
    </select></label>
    {type !== "个人" && <JurisdictionField initial={initial.jurisdiction} initialState={initial.state}/>}
    <CurrencyPicker value={currencies} onChange={setCurrencies} hint="记账和新建周期事项时，这些币种会排在前面。"/>
    <NotesField initial={initial.notes}/>
  </div>;
}
