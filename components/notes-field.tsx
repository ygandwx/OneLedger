"use client";

import { useId, useState } from "react";
import { Notes } from "./notes";

export function NotesField({ initial = "", onChange, placeholder }: { initial?: string; onChange?: (value: string) => void; placeholder?: string }) {
  const [value, setValue] = useState(initial);
  const [preview, setPreview] = useState(false);
  const id = useId();
  return <div className="wide notes-field">
    <div className="notes-head"><label htmlFor={id}>备注</label>
      <div className="segments" role="group" aria-label="备注显示方式"><button type="button" aria-pressed={!preview} onClick={() => setPreview(false)}>编辑</button>
        <button type="button" aria-pressed={preview} onClick={() => setPreview(true)}>预览</button></div></div>
    {/* The text stays in the form while the preview is open, so it is still saved. */}
    <textarea id={id} name="notes" rows={5} hidden={preview} value={value} placeholder={placeholder} onChange={event => { setValue(event.target.value); onChange?.(event.target.value); }}/>
    {preview && <div className="notes-preview">{value.trim() ? <Notes>{value}</Notes> : <p className="muted">还没有填写备注。</p>}</div>}
    <small>支持 Markdown，例如 **加粗**、- 列表、[文字](网址)。连续几行都写成“名称: 内容”时，会自动对齐显示。</small>
  </div>;
}
