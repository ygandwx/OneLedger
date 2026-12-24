"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { CURRENCIES } from "@/lib/money";
import { TRANSFER_TYPES, type TransferDraft } from "@/lib/transfer";
import { removeTransfer, saveTransfer } from "./actions";

type Account = { id: string; name: string; currency: string };

export function TransferEditor({ id, initial, accounts }: { id: string | null; initial: TransferDraft; accounts: Account[] }) {
  const [draft, setDraft] = useState(initial);
  const [error, save, pending] = useActionState(saveTransfer.bind(null, id), "");
  const set = (changes: Partial<TransferDraft>) => setDraft(current => ({ ...current, ...changes }));
  const currencyOf = (id: string) => accounts.find(a => a.id === id)?.currency;
  const sameCurrency = draft.fromCurrency === draft.toCurrency;
  const options = accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>);
  const currencies = CURRENCIES.map(c => <option key={c}>{c}</option>);
  return <form action={save} className="panel"><h2>{id ? "编辑转账" : "记一笔转账"}</h2>
    <p className="muted">用于充值、提现、还信用卡、买卖虚拟货币等自己账户之间的往来。本金不计入收支，手续费计入支出。</p>
    <div className="grid">
      <label>日期<input type="date" name="date" required value={draft.date} onChange={e => set({ date: e.target.value })} /></label>
      <label>类型<select name="type" required value={draft.type} onChange={e => set({ type: e.target.value })}><option value="">请选择</option>{TRANSFER_TYPES.map(t => <option key={t}>{t}</option>)}</select></label>
      <label>转出账户<select name="fromCardId" required value={draft.fromCardId}
        onChange={e => set({ fromCardId: e.target.value, ...(!draft.fromAmount && { fromCurrency: currencyOf(e.target.value) ?? draft.fromCurrency }) })}><option value="">请选择</option>{options}</select></label>
      <label>转入账户<select name="toCardId" required value={draft.toCardId}
        onChange={e => set({ toCardId: e.target.value, ...(!draft.toAmount && { toCurrency: currencyOf(e.target.value) ?? draft.toCurrency }) })}><option value="">请选择</option>{options}</select></label>
      <label>转出币种<select name="fromCurrency" value={draft.fromCurrency} onChange={e => set({ fromCurrency: e.target.value })}>{currencies}</select></label>
      <label>转出金额（{draft.fromCurrency}，不含手续费）<input name="fromAmount" inputMode="decimal" required value={draft.fromAmount} onChange={e => set({ fromAmount: e.target.value })} /></label>
      <label>到账币种<select name="toCurrency" value={draft.toCurrency} onChange={e => set({ toCurrency: e.target.value })}>{currencies}</select></label>
      {sameCurrency ? <p className="muted">同币种转账的到账金额与转出金额相同，差额请填入手续费。</p>
        : <label>到账金额（{draft.toCurrency}）<input name="toAmount" inputMode="decimal" required value={draft.toAmount} onChange={e => set({ toAmount: e.target.value })} /></label>}
      <label>手续费（{draft.fromCurrency}）<input name="fee" inputMode="decimal" value={draft.fee} onChange={e => set({ fee: e.target.value })} /></label>
      <label>交易流水号 / 链上哈希<input name="reference" value={draft.reference} onChange={e => set({ reference: e.target.value })} /></label>
      <label>备注<textarea name="notes" value={draft.notes} onChange={e => set({ notes: e.target.value })} /></label>
    </div>
    {error && <p role="alert" className="notice">{error}</p>}
    <div className="actions"><button disabled={pending}>{pending ? "保存中…" : "保存转账"}</button><Link className="secondary btn" href="/transfers">取消</Link></div>
  </form>;
}

export function RemoveTransfer({ id }: { id: string }) {
  return <form action={removeTransfer.bind(null, id)} onSubmit={e => {
    if (!window.confirm("从转账记录移除这笔，并从报表去掉它的手续费？")) e.preventDefault();
  }}><button className="secondary">移除</button></form>;
}
