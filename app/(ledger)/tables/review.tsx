"use client";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { CurrencyOptions } from "@/components/currency-options";
import { TABLE_FIELDS, TABLE_KINDS, type TableKind } from "@/lib/table-fields";
import type { TableView } from "@/lib/table-import";

type Choices = { sheet: string; kind: string; columns: string[] | null; entityId: string; currency: string; dates: string };
const start: Choices = { sheet: "", kind: "", columns: null, entityId: "", currency: "USD", dates: "" };

/** The file stays in the browser and is sent again for every reading, so the server keeps no copy. */
export function TableImport({ entities }: { entities: { id: string; name: string }[] }) {
  const router = useRouter(), latest = useRef(0);
  const [file, setFile] = useState<File | null>(null), [choices, setChoices] = useState(start), [plan, setPlan] = useState<TableView | null>(null), [ticked, setTicked] = useState(new Set<string>());
  const [busy, setBusy] = useState(""), [error, setError] = useState(""), [done, setDone] = useState("");

  async function send(sent: File, with_: Choices, picks?: string[]) {
    const form = new FormData();
    form.set("file", sent);
    for (const [key, value] of Object.entries(with_)) form.set(key, key === "columns" ? value ? JSON.stringify(value) : "" : value as string);
    if (picks) { form.set("op", "apply"); for (const id of picks) form.append("picks", id); }
    const response = await fetch("/api/tables", { method: "POST", body: form });
    if (!response.headers.get("content-type")?.includes("json")) throw new Error(response.redirected ? "登录已过期，请刷新页面重新登录" : "处理失败，请重试");
    const answer = await response.json() as { error?: string; plan?: TableView; done?: number };
    if (answer.error) throw new Error(answer.error);
    return answer;
  }
  async function read(sent: File, with_: Choices) {
    const turn = ++latest.current;
    setBusy("read"); setError("");
    try {
      const { plan: next } = await send(sent, with_);
      // A slower answer to an earlier choice must not replace this one.
      if (turn !== latest.current) return;
      setPlan(next!); setTicked(new Set(next!.items.flatMap(i => i.changes.filter(c => c.tick).map(c => c.id))));
    } catch (problem) { if (turn === latest.current) { setPlan(null); setError(problem instanceof Error ? problem.message : "处理失败，请重试"); } }
    if (turn === latest.current) setBusy("");
  }
  const choose = (changes: Partial<Choices>) => { const next = { ...choices, ...changes }; setChoices(next); setDone(""); if (file) void read(file, next); };
  async function apply() {
    if (!file) return;
    setBusy("apply"); setError(""); setDone("");
    try { const { done: count } = await send(file, choices, [...ticked]); setDone(`已写入 ${count} 项。下面是还没有写入的内容。`); router.refresh(); await read(file, choices); }
    catch (problem) { setError(problem instanceof Error ? problem.message : "处理失败，请重试"); setBusy(""); }
  }
  const all = plan?.items.flatMap(i => i.changes.map(c => c.id)) ?? [], groups = [...new Set(plan?.items.map(i => i.group))], kind = plan?.kind as TableKind | "" | undefined;
  const tick = (id: string, on: boolean) => setTicked(old => { const next = new Set(old); if (on) next.add(id); else next.delete(id); return next; });
  return <>
    <section className="panel"><div className="grid">
      <label className="wide"><span className="required">表格文件</span><input type="file" accept=".xlsx,.csv" onChange={event => { const next = event.target.files?.[0] ?? null; setFile(next); setChoices({ ...start, entityId: choices.entityId, currency: choices.currency }); setPlan(null); setDone(""); setError(""); if (next) void read(next, { ...start, entityId: choices.entityId, currency: choices.currency }); }}/>
        <small>xlsx 或 CSV，最大 8 MB。文件只用来核对，不会保存。银行卡资料和密码栏位不会读取。</small></label>
      {plan && <>
        {plan.sheets.length > 1 && <label>工作表<select value={plan.sheet} onChange={event => choose({ sheet: event.target.value, kind: "", columns: null })}>{plan.sheets.map(s => <option key={s}>{s}</option>)}</select></label>}
        <label>表格内容<select value={plan.kind} onChange={event => choose({ kind: event.target.value, sheet: plan.sheet, columns: null })}>{!plan.kind && <option value="">请选择</option>}{Object.entries(TABLE_KINDS).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></label>
        {kind !== "company" && kind !== "customer" && <><label>新增资料的主体<select value={choices.entityId} onChange={event => choose({ entityId: event.target.value, sheet: plan.sheet })}><option value="">只更新已有的</option>{entities.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</select><small>表格写了公司时，以表格为准。</small></label>
          <label>币种<select value={choices.currency} onChange={event => choose({ currency: event.target.value, sheet: plan.sheet })}><CurrencyOptions/></select><small>用于新增的租用，和没写币种的续费价格。</small></label></>}</>}
    </div>
      {plan && kind && plan.columns.length > 0 && <details style={{ marginTop: 14 }}><summary>栏位对应（已认出 {plan.columns.filter(c => c.field).length} / {plan.columns.filter(c => c.title).length} 列）</summary><div className="grid" style={{ marginTop: 12 }}>
        {plan.columns.map((c, i) => c.title && <label key={i}>{c.title}<select value={c.field} onChange={event => choose({ kind, sheet: plan.sheet, columns: plan.columns.map((x, n) => n === i ? event.target.value : x.field) })}><option value="">不导入</option>{TABLE_FIELDS[kind].map(f => <option key={f.key} value={f.key}>{f.label}</option>)}</select>{c.sample && <small>例如 {c.sample}</small>}</label>)}
        <label>斜杠日期的写法<select value={choices.dates} onChange={event => choose({ dates: event.target.value, kind, sheet: plan.sheet })}><option value="">自动判断</option><option value="mdy">月/日/年</option></select></label></div></details>}
    </section>
    {busy === "read" && <p className="muted" role="status">正在读取并核对…</p>}
    {done && <p className="notice" role="status">{done}</p>}
    {error && !plan && <p className="notice" role="alert">{error}</p>}
    {plan && <>
      {plan.dropped.length > 0 && <p className="notice">{plan.dropped.join("；")}。</p>}
      <section className="panel"><div className="panel-head"><h2>核对结果</h2><span className="muted">{plan.items.length} 项有差异，{plan.same} 项一致</span></div>
        {plan.items.length ? <><p className="muted">默认只勾选补充空白、续费和新增的内容。会改掉已有内容的没有勾选，请核对后再勾。</p>
          <p><button type="button" className="secondary" disabled={!all.length} onClick={() => setTicked(ticked.size < all.length ? new Set(all) : new Set())}>{ticked.size < all.length ? "全部勾选" : "全部取消"}</button></p>
          {groups.map(group => <div key={group}><h3>{group}</h3><ul className="table-plan">{plan.items.filter(i => i.group === group).map((item, n) => <li key={n}>
            <div><strong>{item.title}</strong>{item.detail && <small>{item.detail}</small>}</div>
            <div>{item.changes.map(c => <label key={c.id} className="pick"><input type="checkbox" checked={ticked.has(c.id)} onChange={event => tick(c.id, event.target.checked)}/><span>{c.label}：{c.from && <><s>{c.from}</s> 改为 </>}{c.to}</span></label>)}
              {item.notes.map(note => <small key={note} className="warn-text">{note}</small>)}</div></li>)}</ul></div>)}
          <div className="form-foot" style={{ flexWrap: "wrap" }}>{error && <p role="alert" style={{ width: "100%", margin: 0 }}>{error}</p>}<button type="button" disabled={Boolean(busy) || !ticked.size} onClick={() => void apply()}>{busy === "apply" ? "写入中…" : `写入所选 ${ticked.size} 项`}</button></div></>
          : <p>{plan.same ? "表格与系统一致，没有需要写入的内容。" : "没有可以写入的内容。"}</p>}</section>
      {plan.skipped.length > 0 && <section className="panel"><h2>没有处理的内容</h2><ul className="hints">{plan.skipped.map((s, i) => <li key={i}>{s}</li>)}</ul></section>}
      {plan.missing.length > 0 && <section className="panel"><details><summary>系统里有、这张表里没有的 {plan.missing.length} 项</summary><p>{plan.missing.join("、")}</p></details></section>}
    </>}
  </>;
}
