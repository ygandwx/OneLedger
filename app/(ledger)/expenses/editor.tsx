"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { CURRENCIES } from "@/lib/money";
import { type ExpenseDraft, type ExpenseOptions, type Option, type EntryKind, ENTRY_STATUSES, ENTRY_INVOICE_STATUSES } from "@/lib/expense-form";
import { canFundWallet, isWallet } from "@/lib/payment";
import { saveExpense } from "./actions";

type EditorProps = {
  kind: EntryKind;
  id: string | null; initial: ExpenseDraft; options: ExpenseOptions;
  generated: boolean; preserveCurrencies: boolean;
};

function hasFee(value: string) {
  return value.trim() !== "" && !/^0+(\.0*)?$/.test(value.trim());
}

export function ExpenseEditor({ kind, id, initial, options, generated, preserveCurrencies }: EditorProps) {
  const income = kind === "收入";
  const [draft, setDraft] = useState(initial);
  const [fixedCurrencies, setFixedCurrencies] = useState({
    original: preserveCurrencies, booked: preserveCurrencies,
  });
  const [currencyNotice, setCurrencyNotice] = useState("");
  const [error, save, pending] = useActionState(saveExpense.bind(null, id), "");
  const set = (changes: Partial<ExpenseDraft>) => setDraft(current => ({ ...current, ...changes }));
  function setContext(changes: Partial<ExpenseDraft>) {
    setDraft(current => {
      const next = { ...current, ...changes };
      // A typed amount or rate already has units. Defaults only fill untouched sides.
      if (!fixedCurrencies.original && !next.originalAmount.trim() && !next.rateOverride.trim()) {
        next.originalCurrency = options.entities.find(e => e.id === next.ownerId)?.currency ?? "CNY";
      }
      if (!fixedCurrencies.booked && !next.bookedAmount.trim() && !hasFee(next.fee) && !next.rateOverride.trim()) {
        next.bookedCurrency = options.cards.find(c => c.id === (next.cardId || next.walletId))?.currency
          ?? options.entities.find(e => e.id === next.payerId)?.currency ?? "CNY";
      }
      return next;
    });
  }

  function chooseOriginalCurrency(currency: string) {
    setFixedCurrencies(current => ({ ...current, original: true }));
    setCurrencyNotice(draft.originalAmount.trim() ? `原币金额现以 ${currency} 计价，请核对已填数字。` : "");
    set({ originalCurrency: currency, rateOverride: "" });
  }

  function chooseBookedCurrency(currency: string) {
    setFixedCurrencies(current => ({ ...current, booked: true }));
    setCurrencyNotice(draft.bookedAmount.trim() || hasFee(draft.fee)
      ? `入账金额和手续费现以 ${currency} 计价，请核对已填数字。` : "");
    set({ bookedCurrency: currency, rateOverride: "" });
  }

  const findCard = (id: string) => options.cards.find(c => c.id === id);
  const tool = findCard(draft.walletId || draft.cardId);
  const wallet = !income && isWallet(tool?.type) ? tool : undefined;
  const keepsUnspecified = Boolean(id && !initial.walletId && wallet && wallet.id === initial.cardId);
  const fundingCards = options.cards.filter(c => canFundWallet(c.type));

  function paymentTool(id: string) {
    const card = findCard(id);
    return { ...(!income && isWallet(card?.type) ? { walletId: id, cardId: "" } : { walletId: "", cardId: card?.id ?? "" }), payerId: card?.entityId ?? "" };
  }
  function selectSource(value: string) {
    if (!wallet) return;
    if (value === "unspecified") return setContext({ walletId: "", cardId: wallet.id, payerId: wallet.entityId });
    setContext({ walletId: wallet.id, cardId: value, payerId: findCard(value)?.entityId ?? wallet.entityId });
  }

  function selectAccount(id: string) {
    const account = options.accounts.find(a => a.id === id);
    if (!account) return set({ accountId: "" });
    setContext({ accountId: id, websiteId: account.websiteId, ownerId: account.entityId,
      // The bound card pays for the account; it says nothing about where income arrives.
      ...(income ? {} : paymentTool(account.cardId)), categoryId: account.lastCategoryId || (income ? "cat-in-other" : "cat-other") });
  }
  const items = (rows: Option[]) => rows.map(o => <option key={o.id} value={o.id}>{o.name}</option>);
  const currencies = CURRENCIES.map(c => <option key={c}>{c}</option>);
  return <form action={save}><input type="hidden" name="kind" value={kind} />
    <section className="panel"><h2>交易信息</h2>
      <div className="grid">
        <label>账号<select name="accountId" value={draft.accountId} onChange={e => selectAccount(e.target.value)}><option value="">无账号</option>{items(options.accounts)}</select></label>
        <label>交易日期<input type="date" name="date" required value={draft.date} onChange={e => set({ date: e.target.value })} /></label>
        <label>{income ? "来源网站（可留空）" : "网站"}<select name="websiteId" required={!income && !generated} value={draft.websiteId} onChange={e => set({ websiteId: e.target.value, accountId: "" })}><option value="">{income ? "未指定" : "请选择"}</option>{items(options.websites)}</select></label>
        <label>{income ? "收款账户" : "支付工具"}<select required={!generated} value={tool?.id ?? ""} onChange={e => setContext(paymentTool(e.target.value))}><option value="">请选择</option>{items(options.cards)}</select></label>
        {wallet && <label>资金来源<select required value={draft.walletId ? draft.cardId : "unspecified"} onChange={e => selectSource(e.target.value)}>
          <option value="">请选择余额或绑定的卡</option>{keepsUnspecified && <option value="unspecified">未区分（原记录）</option>}
          <option value={wallet.id}>余额</option>{items(fundingCards)}</select></label>}
        <input type="hidden" name="cardId" value={draft.cardId} /><input type="hidden" name="walletId" value={draft.walletId} />
        {income && <label>付款方（客户或平台）<input name="counterparty" maxLength={200} value={draft.counterparty} onChange={e => set({ counterparty: e.target.value })} /></label>}
        <label>{income ? "收款主体" : "付款主体"}<select name="payerId" required value={draft.payerId} onChange={e => setContext({ payerId: e.target.value })}><option value="">请选择</option>{items(options.entities)}</select></label>
        <label>归属主体<select name="ownerId" required value={draft.ownerId} onChange={e => setContext({ ownerId: e.target.value })}><option value="">请选择</option>{items(options.entities)}</select></label>
      </div>
    </section>
    <section className="panel"><h2>金额与分类</h2><p className="muted">原币和入账币种可分别选择。填写实际入账金额后，按该金额记账。留空时按汇率折算。{income && "报表按入账金额减去手续费后的到账金额计入收入。"}</p>
      {currencyNotice && <p role="status">{currencyNotice}</p>}<div className="grid">
      <label>原币金额（{draft.originalCurrency}）<input inputMode="decimal" name="originalAmount" required value={draft.originalAmount} onChange={e => set({ originalAmount: e.target.value })} /></label>
      <label>原币币种<select name="originalCurrency" value={draft.originalCurrency} onChange={e => chooseOriginalCurrency(e.target.value)}>{currencies}</select></label>
      <label>{income ? `入账金额（${draft.bookedCurrency}，扣手续费前）` : `实际入账金额（${draft.bookedCurrency}，不含手续费）`}<input inputMode="decimal" name="bookedAmount" placeholder="留空按汇率折算" value={draft.bookedAmount} onChange={e => set({ bookedAmount: e.target.value })} /></label>
      <label>入账币种<select name="bookedCurrency" value={draft.bookedCurrency} onChange={e => chooseBookedCurrency(e.target.value)}>{currencies}</select></label>
      <label>{income ? "平台或收款手续费" : "手续费"}（{draft.bookedCurrency}）<input inputMode="decimal" name="fee" value={draft.fee} onChange={e => set({ fee: e.target.value })} /></label>
      <label>覆盖汇率（{draft.originalCurrency} → {draft.bookedCurrency}）<input inputMode="decimal" name="rateOverride" placeholder="留空使用交易日汇率" value={draft.rateOverride} onChange={e => set({ rateOverride: e.target.value })} /></label>
      <label>分类<select name="categoryId" required value={draft.categoryId} onChange={e => set({ categoryId: e.target.value })}>{items(options.categories)}</select></label>
      <label>状态<select name="status" value={draft.status} onChange={e => set({ status: e.target.value })}>{ENTRY_STATUSES[kind].map(v => <option key={v}>{v}</option>)}</select></label>
    </div></section>
    <section className="panel"><h2>凭证与备注</h2><div className="grid">
      <label>交易流水号 / 订单号 / 链上哈希<input name="orderNumber" value={draft.orderNumber} onChange={e => set({ orderNumber: e.target.value })} /></label>
      <label>{income ? "开票状态" : "发票状态"}<select name="invoiceStatus" value={draft.invoiceStatus} onChange={e => set({ invoiceStatus: e.target.value })}>{ENTRY_INVOICE_STATUSES[kind].map(v => <option key={v}>{v}</option>)}</select></label>
      {!income && <label>关联周期事项<select name="recurringId" value={draft.recurringId} onChange={e => set({ recurringId: e.target.value })}><option value="">无</option>{items(options.recurring)}</select></label>}
      <label>{income ? "代收已转交" : "垫付结清"}<input type="checkbox" name="settled" checked={draft.settled} onChange={e => set({ settled: e.target.checked })} /></label>
      <label>备注<textarea name="notes" value={draft.notes} onChange={e => set({ notes: e.target.value })} /></label>
    </div></section>
    {error && <p role="alert" className="notice">{error}</p>}
    <div className="actions"><button disabled={pending}>{pending ? "保存中…" : "保存" + kind}</button><button className="secondary" name="afterSave" value="attach" disabled={pending}>保存并添加附件</button><Link className="secondary btn" href="/expenses">取消</Link></div>
  </form>;
}
