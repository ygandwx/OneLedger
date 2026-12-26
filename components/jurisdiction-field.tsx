"use client";

import { useState } from "react";
import { jurisdictionGroups, jurisdictions } from "@/lib/jurisdictions";

/** Offers the usual places of registration, and free text for any other. The form sends "jurisdiction" either way. */
export function JurisdictionField({ initial }: { initial: string }) {
  const [choice, setChoice] = useState(!initial || jurisdictions.includes(initial) ? initial : "other");
  return <>
    <label>注册地<select value={choice} onChange={event => setChoice(event.target.value)}>
      <option value="">未填写</option>
      {jurisdictionGroups.map(group => <optgroup key={group.name} label={group.name}>{group.places.map(place => <option key={place}>{place}</option>)}</optgroup>)}
      <option value="other">其他（手动填写）</option>
    </select></label>
    {choice === "other" ? <label><span className="required">注册地名称</span><input name="jurisdiction" required maxLength={100} defaultValue={jurisdictions.includes(initial) ? "" : initial} placeholder="例如 美国特拉华州"/></label>
      : <input type="hidden" name="jurisdiction" value={choice}/>}
  </>;
}
