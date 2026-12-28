"use client";

import { SiteOptions } from "@/components/site-options";
import { NotesField } from "@/components/notes-field";
import { useActionState, useState } from "react";
import Link from "next/link";
import { type ExpenseDraft, type ExpenseOptions, type Option, type EntryKind, ENTRY_STATUSES, ENTRY_INVOICE_STATUSES } from "@/lib/expense-form";
import { CurrencyOptions } from "@/components/currency-options";
import { accountCurrency } from "@/lib/account-currencies";
import { canFundWallet, isWallet } from "@/lib/payment";
import { saveExpense } from "./actions";

type EditorProps = {
  kind: EntryKind;
  id: string | null; initial: ExpenseDraft; options: ExpenseOptions;
  generated: boolean; preserveCurrencies: boolean; term?: string; back?: string;
};

function hasFee(value: string) {
  return value.trim() !== "" && !/^0+(\.0*)?$/.test(value.trim());
}

export function ExpenseEditor({ kind, id, initial, options, generated, preserveCurrencies, term, back }: EditorProps) {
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
        const account = options.cards.find(c => c.id === (next.cardId || next.walletId));
        next.bookedCurrency = account ? accountCurrency(account, next.originalCurrency) : options.entities.find(e => e.id === next.payerId)?.currency ?? "CNY";
      }
      return next;
    });
  }

  const bookedAccount = options.cards.find(c => c.id === (draft.cardId || draft.walletId));
  function chooseOriginalCurrency(currency: string) {
    setFixedCurrencies(current => ({ ...current, original: true }));
    setCurrencyNotice(draft.originalAmount.trim() ? `原币金额现以 ${currency} 计价，请核对已填数字。` : "");
    // An account holding this currency is charged in it, unless the booked side was already filled in.
    const keepsBooked = fixedCurrencies.booked || draft.bookedAmount.trim() || hasFee(draft.fee);
    set({ originalCurrency: currency, rateOverride: "", ...(!keepsBooked && bookedAccount && { bookedCurrency: accountCurrency(bookedAccount, currency) }) });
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
  const owner = options.entities.find(e => e.id === draft.ownerId);
  const converts = draft.originalCurrency !== draft.bookedCurrency || Boolean(draft.bookedAmount.trim() && draft.bookedAmount.trim() !== draft.originalAmount.trim());
  const required = (text: string) => <span className="required">{text}</span>;
  return <form action={save} className="entry-form"><input type="hidden" name="kind" value={kind} />{term && <><input type="hidden" name="term" value={term} /><input type="hidden" name="back" value={back} /></>}
    <section className="panel"><h2>金额</h2><div className="grid">
      <label>{required(`金额（${draft.originalCurrency}）`)}<input inputMode="decimal" name="originalAmount" required placeholder="0.00" value={draft.originalAmount} onChange={e => set({ originalAmount: e.target.value })} /></label>
      <label>币种<select name="originalCurrency" value={draft.originalCurrency} onChange={e => chooseOriginalCurrency(e.target.value)}><CurrencyOptions account={owner} label="归属主体的币种"/></select></label>
      <label>{required("交易日期")}<input type="date" name="date" required value={draft.date} onChange={e => set({ date: e.target.value })} /></label>
      <label>{required("分类")}<select name="categoryId" required value={draft.categoryId} onChange={e => set({ categoryId: e.target.value })}>{items(options.categories)}</select></label>
    </div></section>
    <section className="panel"><h2>{income ? "来源与收款" : "用途与付款"}</h2>
      <div className="grid">
        <label>网站账号<select name="accountId" value={draft.accountId} onChange={e => selectAccount(e.target.value)}><option value="">无账号</option>{items(options.accounts)}</select><small>{income ? "选择后自动填入网站和归属主体。" : "选择后自动填入网站、主体和扣款账户。"}</small></label>
        <label>{income ? "来源网站" : "网站"}<select name="websiteId" required={!income && !generated && !draft.counterparty.trim()} value={draft.websiteId} onChange={e => set({ websiteId: e.target.value, accountId: "" })}><option value="">未指定</option><SiteOptions sites={options.websites}/></select></label>
        <label>{income ? "付款方" : "收款方"}<input name="counterparty" maxLength={200} placeholder={income ? "客户或平台名称" : "例如 餐厅、房东或供应商"} value={draft.counterparty} onChange={e => set({ counterparty: e.target.value })} />{!income && <small>没有对应网站时填写这里。</small>}</label>
        <label>{required("归属主体")}<select name="ownerId" required value={draft.ownerId} onChange={e => setContext({ ownerId: e.target.value })}><option value="">请选择</option>{items(options.entities)}</select><small>{income ? "这笔收入属于谁。" : "这笔支出算在谁的账上。"}</small></label>
      </div>
      <div className="grid form-divider">
        <label>{required(income ? "收款账户" : "支付账户")}<select required={!generated} value={tool?.id ?? ""} onChange={e => setContext(paymentTool(e.target.value))}><option value="">请选择</option>{items(options.cards)}</select></label>
        {wallet && <label>{required("资金来源")}<select required value={draft.walletId ? draft.cardId : "unspecified"} onChange={e => selectSource(e.target.value)}>
          <option value="">请选择余额或绑定的卡</option>{keepsUnspecified && <option value="unspecified">未区分（原记录）</option>}
          <option value={wallet.id}>余额</option>{items(fundingCards)}</select></label>}
        <input type="hidden" name="cardId" value={draft.cardId} /><input type="hidden" name="walletId" value={draft.walletId} />
        <label>{required(income ? "收款主体" : "付款主体")}<select name="payerId" required value={draft.payerId} onChange={e => setContext({ payerId: e.target.value })}><option value="">请选择</option>{items(options.entities)}</select><small>{income ? "与归属主体不同时，记为代收。" : "与归属主体不同时，记为垫付。"}</small></label>
        <label>状态<select name="status" value={draft.status} onChange={e => set({ status: e.target.value })}>{ENTRY_STATUSES[kind].map(v => <option key={v}>{v}</option>)}</select></label>
      </div>
    </section>
    <section className="panel"><h2>入账与手续费</h2><p className="muted">{converts ? `按 ${draft.bookedCurrency} 入账。填写账单上的实际金额最准确，留空则按汇率折算。` : "币种相同且没有手续费时，不用填写。"}{income && "报表按扣除手续费后的到账金额计入收入。"}</p>
      {currencyNotice && <p role="status" className="notice warning">{currencyNotice}</p>}<div className="grid">
      <label>入账币种<select name="bookedCurrency" value={draft.bookedCurrency} onChange={e => chooseBookedCurrency(e.target.value)}><CurrencyOptions account={bookedAccount}/></select></label>
      <label>{income ? "入账金额（扣手续费前）" : "入账金额（不含手续费）"}<input inputMode="decimal" name="bookedAmount" placeholder="留空自动计算" value={draft.bookedAmount} onChange={e => set({ bookedAmount: e.target.value })} /></label>
      <label>手续费（{draft.bookedCurrency}）<input inputMode="decimal" name="fee" value={draft.fee} onChange={e => set({ fee: e.target.value })} /></label>
      <label>指定汇率<input inputMode="decimal" name="rateOverride" placeholder="留空使用当日汇率" value={draft.rateOverride} onChange={e => set({ rateOverride: e.target.value })} /><small>1 {draft.originalCurrency} 兑 {draft.bookedCurrency}</small></label>
    </div></section>
    <section className="panel"><h2>凭证与备注</h2><div className="grid">
      <label>{income ? "开票状态" : "发票状态"}<select name="invoiceStatus" value={draft.invoiceStatus} onChange={e => set({ invoiceStatus: e.target.value })}>{ENTRY_INVOICE_STATUSES[kind].map(v => <option key={v}>{v}</option>)}</select></label>
      <label>订单号或流水号<input name="orderNumber" placeholder="也可填链上哈希" value={draft.orderNumber} onChange={e => set({ orderNumber: e.target.value })} /></label>
      {!income && <label>关联周期事项<select name="recurringId" value={draft.recurringId} onChange={e => set({ recurringId: e.target.value })}><option value="">无</option>{items(options.recurring)}</select></label>}
      <NotesField initial={draft.notes} onChange={notes => set({ notes })} />
      <label className="wide"><input type="checkbox" name="settled" checked={draft.settled} onChange={e => set({ settled: e.target.checked })} />{income ? "代收款已转交归属主体" : "垫付款已结清"}</label>
    </div></section>
    {error && <p role="alert" className="notice">{error}</p>}
    <div className="form-foot"><button disabled={pending}>{pending ? "保存中…" : "保存" + kind}</button><button className="secondary" name="afterSave" value="attach" disabled={pending}>保存并上传发票</button><Link className="secondary btn" href={back || "/expenses"}>取消</Link></div>
  </form>;
}
