"use client";

import { useState, useTransition } from "react";
import { FIAT_CURRENCIES } from "@/lib/money";
import { changeBaseCurrency, fillHistory } from "./actions";

export function BaseCurrency({ value }: { value: string }) {
  const [message, setMessage] = useState("");
  const [busy, start] = useTransition();
  return <div><label>基准货币<select value={value} disabled={busy} onChange={event => {
    const next = event.target.value;
    start(async () => setMessage(await changeBaseCurrency(next).catch(() => "没有连上服务器，请重试")));
  }}>{FIAT_CURRENCIES.map(currency => <option key={currency}>{currency}</option>)}</select></label>{message && <small role="alert">{message}</small>}</div>;
}

export function FillHistory({ range, note }: { range: string; note: string }) {
  const [message, setMessage] = useState("");
  const [busy, start] = useTransition();
  return <div className="rate-gap"><span className="muted">{note}</span>
    <button type="button" className="secondary" disabled={busy} onClick={() => start(async () => setMessage(await fillHistory(range).catch(() => "没有连上服务器，请重试")))}>{busy ? "正在获取…" : "补齐这段时间的汇率"}</button>
    {message && <span role="alert">{message}</span>}</div>;
}
