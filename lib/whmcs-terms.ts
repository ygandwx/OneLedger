import { InvalidRecord } from "./invalid-record";
import { groupDigits, MoneyDecimal } from "./money";

export const INVOICE_STATES: Record<string, string> = { Draft: "草稿", Unpaid: "未付", "Payment Pending": "付款处理中", Collections: "催收中", Paid: "已付", Refunded: "已退款", Cancelled: "已取消" };
/** WHMCS calls an invoice overdue only by its date. */
export const OPEN_STATES = ["Unpaid", "Payment Pending", "Collections"];
export const invoiceState = (i: { status: string; dueOn: string | null }, today: string) => i.status === "Unpaid" && i.dueOn && i.dueOn < today ? "已逾期" : INVOICE_STATES[i.status] ?? i.status;
/** One line of a site's log. */
export type LogEntry = { at: string; what: string; ok: boolean; text: string };
export function readLog(text: string): LogEntry[] { try { const list = JSON.parse(text); return Array.isArray(list) ? list : []; } catch { return []; } }

export const INTERVALS = [[0, "不自动同步"], [1, "每小时"], [6, "每 6 小时"], [24, "每天"]] as const;

type Money = { total: string; received: string };
export const left = (i: Money) => { const rest = new MoneyDecimal(i.total).minus(i.received); return rest.isNegative() ? "0" : rest.toFixed(); };
/** Marked as paid in WHMCS without a payment that says how. Nothing would be booked for the missing part. */
export const unexplained = (i: Money & { status: string }) => i.status === "Paid" && new MoneyDecimal(left(i)).gt(0);
export function showAmount(amount: string, currency: string) {
  const value = new MoneyDecimal(amount), places = currency === "JPY" ? value.decimalPlaces() : Math.max(2, value.decimalPlaces());
  return groupDigits(value.toFixed(places)) + (currency && " " + currency);
}
export function sumAmounts(rows: { amount: string; currency: string }[]) {
  const sums = new Map<string, InstanceType<typeof MoneyDecimal>>();
  for (const { amount, currency } of rows) sums.set(currency, (sums.get(currency) ?? new MoneyDecimal(0)).plus(amount));
  return [...sums].filter(([, sum]) => !sum.isZero()).map(([currency, sum]) => showAmount(sum.toFixed(), currency));
}
/** Any text to a plain amount; WHMCS sends "0.00" but also numbers and empty texts. */
export function amountText(value: unknown) {
  const text = String(value ?? "").trim().replace(/,(?=\d{3}(\D|$))/g, "") || "0";
  if (!/^-?\d{1,18}(\.\d{1,12})?$/.test(text)) throw new InvalidRecord(`WHMCS 返回了无法识别的金额「${text.slice(0, 40)}」`);
  return new MoneyDecimal(text).toFixed();
}
