"use client";

import { useRef, useState, useTransition, type FormEvent } from "react";
import { defaultTemplate, itemFields, renderSummary, sampleDay, sampleEvents, summaryFields, templateProblem, type Template } from "@/lib/notify-template";
import { saveNotifyTemplate, type ChannelResult } from "./actions";

type Key = keyof Template;
const same = (a: Template, b: Template) => a.subject === b.subject && a.body === b.body && a.item === b.item;

export function TemplateForm({ initial }: { initial: Template }) {
  const [saved, setSaved] = useState(initial);
  const [value, setValue] = useState(initial);
  const [result, setResult] = useState<ChannelResult | null>(null);
  const [busy, start] = useTransition();
  const inputs = useRef<Partial<Record<Key, HTMLInputElement | HTMLTextAreaElement | null>>>({});
  const problem = templateProblem(value);
  const preview = renderSummary(value, sampleEvents, sampleDay, 4000);
  const change = (key: Key, text: string) => { setResult(null); setValue(current => ({ ...current, [key]: text })); };
  function insert(key: Key, name: string) {
    const input = inputs.current[key], text = value[key], mark = `{${name}}`;
    const from = input?.selectionStart ?? text.length, to = input?.selectionEnd ?? from;
    change(key, text.slice(0, from) + mark + text.slice(to));
    requestAnimationFrame(() => { input?.focus(); input?.setSelectionRange(from + mark.length, from + mark.length); });
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    start(async () => {
      const answer = await saveNotifyTemplate(value).catch(() => ({ ok: false, message: "没有连上服务器，请重试" }));
      setResult(answer);
      if (answer.ok) setSaved(value);
    });
  }
  const fields = (key: Key, names: string[]) => <div className="segments" role="group" aria-label="插入内容">{names.map(name =>
    <button type="button" key={name} onClick={() => insert(key, name)}>{`{${name}}`}</button>)}</div>;
  return <section className="panel channel" id="template"><div className="channel-head"><h2>标题和正文</h2><span className="badge">{same(saved, defaultTemplate) ? "默认" : "已自定义"}</span></div>
    <p className="muted">用于 Telegram 和邮件的每日汇总。大括号里的内容发送时会换成实际信息，点按钮可插入到光标处。站内通知不受影响。</p>
    <form onSubmit={submit}><div className="template">
      <div>
        <div className="template-field"><label>邮件标题（Telegram 不显示）<input ref={node => { inputs.current.subject = node; }} value={value.subject} maxLength={150} onChange={event => change("subject", event.target.value)}/></label>{fields("subject", summaryFields.slice(0, 2))}</div>
        <div className="template-field"><label>消息内容<textarea ref={node => { inputs.current.body = node; }} rows={5} value={value.body} maxLength={2000} onChange={event => change("body", event.target.value)}/></label>{fields("body", summaryFields)}</div>
        <div className="template-field"><label>每条事项<textarea ref={node => { inputs.current.item = node; }} rows={2} value={value.item} maxLength={300} onChange={event => change("item", event.target.value)}/></label>{fields("item", itemFields)}</div>
      </div>
      <div><p className="muted">预览（示例数据）</p><div className="template-preview"><strong>{preview.subject}</strong><p>{preview.message}</p></div></div></div>
      {problem && <p className="notice error" role="alert">{problem}</p>}
      {result && <p className={result.ok ? "notice" : "notice error"} role={result.ok ? "status" : "alert"}>{result.message}</p>}
      <div className="channel-foot"><button disabled={busy || Boolean(problem) || same(value, saved)}>保存模板</button>
        {!same(value, defaultTemplate) && <button type="button" className="link" disabled={busy} onClick={() => { setResult(null); setValue(defaultTemplate); }}>填回默认内容</button>}
        {!same(value, saved) && <span className="muted">有修改尚未保存</span>}</div>
    </form></section>;
}
