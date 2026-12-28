"use client";
import { useState } from "react";

export type PickableResource = { id: string; name: string; type: string; detail: string; entityId: string; entity: string };

/** Resources by tick. Those of other subjects step aside once one is chosen, since a lease has one subject. With `first`, which may be empty, any subject's can be mixed and that one's come first. */
export function ResourcePicker({ resources, initial, first, legend, empty }: { resources: PickableResource[]; initial: string[]; first?: string; legend: string; empty: string }) {
  const [chosen, setChosen] = useState(initial), [search, setSearch] = useState("");
  const mixed = first !== undefined, usable = first ? [...resources].sort((a, b) => Number(b.entityId === first) - Number(a.entityId === first)) : resources;
  const picked = chosen.filter(id => usable.some(r => r.id === id));
  const subject = mixed ? undefined : resources.find(r => r.id === picked[0])?.entityId;
  const shown = usable.filter(r => picked.includes(r.id) || ((!subject || r.entityId === subject) && [r.name, r.detail, r.type, r.entity].some(text => text.toLowerCase().includes(search.trim().toLowerCase()))));
  return <fieldset className="wide"><legend>{legend}{picked.length > 0 && `（已选 ${picked.length} 项）`}</legend>
    {picked.map(id => <input key={id} type="hidden" name="resourceIds" value={id}/>)}
    {usable.length > 8 && <input type="search" aria-label="查找资源" value={search} onChange={event => setSearch(event.target.value)} placeholder="查找资源" style={{ marginBottom: 8 }}/>}
    {usable.length ? <div className="pick-list">{shown.map(r => <label key={r.id}><input type="checkbox" checked={picked.includes(r.id)} onChange={event => setChosen(event.target.checked ? [...picked, r.id] : picked.filter(id => id !== r.id))}/>
      <span>{r.name}<small>{[r.type, r.detail, r.entity].filter(Boolean).join(" · ")}</small></span></label>)}{!shown.length && <p className="muted">没有符合条件的资源。</p>}</div> : <p className="muted">{empty}</p>}
  </fieldset>;
}
