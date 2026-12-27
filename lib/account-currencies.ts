import { CURRENCIES, isCurrency, type Currency } from "./money";

type Account = { type?: string; currency: string; extraCurrencies: string };

/** WeChat and Alipay balances are kept in one currency. */
export const holdsSeveral = (type: string) => type !== "微信" && type !== "支付宝";

export function accountCurrencies(account: Pick<Account, "currency" | "extraCurrencies">): string[] {
  return [...new Set([account.currency, ...account.extraCurrencies.split(",").filter(isCurrency)])];
}

/** Tells the accounts of one bank apart in a list of choices. */
export function currencyNote(account: { type: string; currency: string; extraCurrencies: string }) {
  if (account.type !== "银行账户") return "";
  const held = accountCurrencies(account);
  return held.length > 3 ? `${held[0]} 等 ${held.length} 种币种` : held.join("、");
}

/** Money already in a currency the account holds stays in it; anything else lands in the account's default. */
export function accountCurrency(account: Pick<Account, "currency" | "extraCurrencies">, wanted: string) {
  return accountCurrencies(account).includes(wanted) ? wanted : account.currency;
}

export function storeExtraCurrencies(type: string, currency: string, chosen: string[]) {
  if (chosen.some(value => !isCurrency(value))) throw new Error("请选择有效的币种");
  return holdsSeveral(type) ? CURRENCIES.filter((c: Currency) => c !== currency && chosen.includes(c)).join(",") : "";
}

/** A card is known by its last four digits, or by its whole number when that is wanted in the list. */
export function readCardNumber(input: string) {
  const digits = input.replace(/[\s-]/g, "");
  if (/^\d{4}$/.test(digits)) return { accountNumber: null, last4: digits };
  if (!/^\d{12,19}$/.test(digits)) throw new Error("完整卡号须为 12 至 19 位数字");
  return { accountNumber: digits, last4: digits.slice(-4) };
}
/** Cards in groups of four, as printed on them. Account numbers stay as they were typed. */
export const showNumber = (type: string, number: string) => type === "银行账户" ? number : number.replace(/(\d{4})(?=\d)/g, "$1 ");

/** The last four digits are always derived from a full number, so choices never need to show it. */
export function readAccountNumber(input: string) {
  const accountNumber = input.trim().replace(/\s+/g, " ");
  if (!/^[A-Za-z0-9][A-Za-z0-9 -]{4,39}$/.test(accountNumber)) throw new Error("完整账号须为 5 至 40 位数字或字母，可含空格和短横线");
  const digits = accountNumber.replace(/\D/g, "");
  if (digits.length < 4) throw new Error("完整账号至少包含 4 位数字");
  return { accountNumber, last4: digits.slice(-4) };
}
