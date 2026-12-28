"use client";

import { NotesField } from "@/components/notes-field";
import { useActionState, useState } from "react";
import Link from "next/link";
import { CurrencyOptions } from "@/components/currency-options";
import { accountCurrencies, accountCurrency } from "@/lib/account-currencies";
import { PETTY_TYPE } from "@/lib/records";
import { FUND_KINDS, TRANSFER_PURPOSES, TRANSFER_TYPES, type TransferDraft } from "@/lib/transfer";
import { removeTransfer, saveTransfer } from "./actions";

type Account = { id: string; type: string; name: string; currency: string; extraCurrencies: string; entityId: string };

export function TransferEditor({ id, initial, accounts }: { id: string | null; initial: TransferDraft; accounts: Account[] }) {
  const [draft, setDraft] = useState(initial);
  const [error, save, pending] = useActionState(saveTransfer.bind(null, id), "");
  const set = (changes: Partial<TransferDraft>) => setDraft(current => ({ ...current, ...changes }));
  const from = accounts.find(a => a.id === draft.fromCardId), to = accounts.find(a => a.id === draft.toCardId);
  /** Fills only the sides without an amount. Within one account the money has to change currency. */
  function choose(changes: Partial<TransferDraft>) {
    const next = { ...draft, ...changes };
    const source = accounts.find(a => a.id === next.fromCardId), target = accounts.find(a => a.id === next.toCardId);
    if (changes.fromCardId && source && !next.fromAmount) next.fromCurrency = source.currency;
    if (target && !next.toAmount) next.toCurrency = target === source
      ? accountCurrencies(target).find(c => c !== next.fromCurrency) ?? next.toCurrency : accountCurrency(target, next.fromCurrency);
    setDraft(next);
  }
  const sameCurrency = draft.fromCurrency === draft.toCurrency;
  const options = accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>);
  return <form action={save}>
    <p className="muted">用于充值、提现、还信用卡、买卖虚拟货币等自己账户之间的往来。本金不计入收支，手续费计入支出。</p>
    <div className="grid">
      <label>日期<input type="date" name="date" required value={draft.date} onChange={e => set({ date: e.target.value })} /></label>
      <label>类型<select name="type" required value={draft.type} onChange={e => set({ type: e.target.value })}><option value="">请选择</option>{TRANSFER_TYPES.map(t => <option key={t}>{t}</option>)}</select></label>
      <label>转出账户<select name="fromCardId" required value={draft.fromCardId}
        onChange={e => choose({ fromCardId: e.target.value })}><option value="">请选择</option>{options}</select></label>
      <label>转入账户<select name="toCardId" required value={draft.toCardId}
        onChange={e => choose({ toCardId: e.target.value })}><option value="">请选择</option>{options}</select></label>
      <label>转出币种<select name="fromCurrency" value={draft.fromCurrency} onChange={e => choose({ fromCurrency: e.target.value })}><CurrencyOptions account={from}/></select></label>
      <label>转出金额（{draft.fromCurrency}）<input name="fromAmount" inputMode="decimal" required value={draft.fromAmount} onChange={e => set({ fromAmount: e.target.value })} /></label>
      <label>到账币种<select name="toCurrency" value={draft.toCurrency} onChange={e => set({ toCurrency: e.target.value })}><CurrencyOptions account={to}/></select></label>
      {sameCurrency ? <p className="muted wide">同币种转账的到账金额与转出金额相同，差额请填入手续费。</p>
        : <label>到账金额（{draft.toCurrency}）<input name="toAmount" inputMode="decimal" required value={draft.toAmount} onChange={e => set({ toAmount: e.target.value })} /></label>}
      <label>手续费（{draft.fromCurrency}）<input name="fee" inputMode="decimal" value={draft.fee} onChange={e => set({ fee: e.target.value })} /></label>
      {from && to && from.entityId !== to.entityId && <label>往来用途<select name="purpose" value={draft.purpose} onChange={e => set({ purpose: e.target.value })}><option value="">待归类</option>{TRANSFER_PURPOSES.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select><small>两个账户属于不同主体，用于计算谁欠谁。</small></label>}
      {[from, to].some(a => a?.type === PETTY_TYPE) && <label>备用金事项<select name="fundKind" value={draft.fundKind || FUND_KINDS[0][0]} onChange={e => set({ fundKind: e.target.value })}>{FUND_KINDS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select><small>用于「备用金与借款」页面。</small></label>}
      <label>流水号或链上哈希<input name="reference" value={draft.reference} onChange={e => set({ reference: e.target.value })} /></label>
      <NotesField initial={draft.notes} onChange={notes => set({ notes })} />
    </div>
    {error && <p role="alert" className="notice">{error}</p>}
    <div className="form-foot"><button disabled={pending}>{pending ? "保存中…" : "保存转账"}</button><Link className="secondary btn" href="/transfers">取消</Link></div>
  </form>;
}

export function RemoveTransfer({ id }: { id: string }) {
  return <form action={removeTransfer.bind(null, id)} onSubmit={e => {
    if (!window.confirm("从转账记录移除这笔，并从报表去掉它的手续费？")) e.preventDefault();
  }}><button className="link danger-link">移除</button></form>;
}
