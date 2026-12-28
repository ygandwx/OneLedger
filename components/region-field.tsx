"use client";

import { useState } from "react";
import { jurisdictionGroups, jurisdictions } from "@/lib/jurisdictions";

/** Where a bank is. The usual places, and free text for any other. */
export function RegionField({ name, initial = "", onChange }: { name: string; initial?: string; onChange?: (region: string) => void }) {
  const [choice, setChoice] = useState(!initial || jurisdictions.includes(initial) ? initial : "other");
  return <>
    <label><span className="required">所在地区</span><select required value={choice} onChange={event => { setChoice(event.target.value); onChange?.(event.target.value); }}>
      <option value="" disabled>请选择</option>
      {jurisdictionGroups.map(group => <optgroup key={group.name} label={group.name}>{group.places.map(place => <option key={place}>{place}</option>)}</optgroup>)}
      <option value="other">其他（手动填写）</option>
    </select></label>
    {choice === "other" ? <label><span className="required">地区名称</span><input name={name} required maxLength={100} defaultValue={jurisdictions.includes(initial) ? "" : initial}/></label>
      : <input type="hidden" name={name} value={choice}/>}
  </>;
}
