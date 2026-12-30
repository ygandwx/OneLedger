import { isLedgerDate } from "./expense-date";
import { isCurrency, toMinor } from "./money";

export const TRANSFER_TYPES = ["充值", "提现", "信用卡还款", "买卖虚拟货币", "换汇", "主体间往来", "其他"] as const;

/** Why money moved between two subjects. Only lending and repaying changes what they owe each other. */
export const TRANSFER_PURPOSES = [["借还款", "借款或还款（计入往来）"], ["结清垫付", "结清垫付或代收"], ["不计往来", "其他，例如投资款或分红"]] as const;

/** What a transfer to or from someone holding a company's money was for. One that says nothing counts as petty cash. */
export const FUND_KINDS = [["备用金", "备用金（领用或退回）"], ["借款", "借款（借出或归还）"], ["报销款", "报销款"]] as const;
export const fundKind = (value: string) => FUND_KINDS.find(([key]) => key === value)?.[0] ?? "备用金";

export type TransferDraft = {
  date: string; type: string; fromCardId: string; toCardId: string; fromAmount: string; fromCurrency: string;
  toAmount: string; toCurrency: string; fee: string; reference: string; purpose: string; fundKind: string; notes: string;
};

/** The fee is charged in the outgoing currency on top of fromAmount. */
export function readTransfer(form: FormData) {
  const field = (name: string) => String(form.get(name) ?? "").trim();
  const date = field("date"), type = field("type"), fromCardId = field("fromCardId"), toCardId = field("toCardId");
  const fromCurrency = field("fromCurrency"), toCurrency = field("toCurrency");
  if (!isLedgerDate(date)) throw new Error("请填写有效的日期");
  if (!TRANSFER_TYPES.some(t => t === type)) throw new Error("请选择转账类型");
  if (!fromCardId || !toCardId) throw new Error("请选择转出和转入账户");
  if (!isCurrency(fromCurrency) || !isCurrency(toCurrency)) throw new Error("币种无效");
  if (fromCardId === toCardId && fromCurrency === toCurrency) throw new Error("同一账户内只能在不同币种之间兑换");
  const fromAmount = toMinor(field("fromAmount"), fromCurrency);
  if (!field("toAmount") && fromCurrency !== toCurrency) throw new Error("两边币种不同，请填写到账金额");
  const toAmount = field("toAmount") ? toMinor(field("toAmount"), toCurrency) : fromAmount;
  const fee = toMinor(field("fee") || "0", fromCurrency);
  if (fromAmount <= 0n || toAmount <= 0n) throw new Error("转出和到账金额必须大于零");
  if (fee < 0n) throw new Error("手续费不能为负");
  if (fromCurrency === toCurrency && fromAmount !== toAmount) throw new Error("同币种转账两边金额应一致，差额请填入手续费");
  return { date, type, fromCardId, toCardId, fromAmount, fromCurrency, toAmount, toCurrency, fee, reference: field("reference"), notes: field("notes") };
}
