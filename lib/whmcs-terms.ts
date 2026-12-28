import { periodEnd } from "./business-terms";
import { addDays, validDate } from "./calendar";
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

export const FEE_SOURCES = [["账单", "按账单里的手续费项目"], ["费率", "按平台实际费率"], ["WHMCS", "按 WHMCS 记录的平台扣费"], ["Stripe", "以 Stripe 实收的币种、金额和扣费为准"]] as const;
const places = (currency: string) => currency === "JPY" ? 0 : 2;
/** What the client paid for the way of paying, as far as this payment covers the invoice. */
export function chargedFee(items: string, feeItem: string, paid: string, total: string, currency: string) {
  let lines: { text: string; amount: string }[]; try { lines = JSON.parse(items || "[]"); } catch { return "0"; }
  const sum = lines.filter(l => l.text.toLowerCase().includes(feeItem.toLowerCase())).reduce((all, l) => all.plus(l.amount), new MoneyDecimal(0));
  return (new MoneyDecimal(total).gt(paid) ? sum.mul(paid).div(total).toDecimalPlaces(places(currency)) : sum).toFixed();
}
/** What the platform keeps at its own price. */
export const ratedFee = (g: { feeRate: string; feeFixed: string }, paid: string, currency: string) => new MoneyDecimal(paid).mul(g.feeRate || 0).div(100).plus(g.feeFixed || 0).toDecimalPlaces(places(currency)).toFixed();
/** More than a tenth, beyond a small fixed part. */
export const oddFee = (fee: string, amount: string) => new MoneyDecimal(fee).gt(new MoneyDecimal(amount).div(10).plus(1));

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

export type InvoiceLine = { text: string; amount: string; from?: string; to?: string };
/** An invoice a lease can be renewed with. `total` includes the credit used on it, `net` leaves out the fee for the way of paying and what was refunded, and `used` holds the renewals it already paid for. */
export type RenewalInvoice = { id: string; name: string; currency: string; total: string; credit: string; refunded: string; paidOn: string; state: "已入账" | "待入账" | "余额支付"; open: boolean; net: string; used: { leaseId: string; name: string; amount: string; currency: string }[]; lines: InvoiceLine[] };
type Outcome = { status: string; gone: boolean; currency: string; credit: string; received: string; refunded: string };
export const paidBack = (i: Pick<Outcome, "status" | "received" | "refunded">) => i.status === "Refunded" || (Number(i.refunded) > 0 && new MoneyDecimal(i.refunded).gte(i.received));
/** What became of an invoice after a lease was renewed with it, when that calls the renewal into question. */
export function invoiceTrouble(i: Outcome) {
  if (paidBack(i)) return "已全额退款";
  if (i.gone) return "已在 WHMCS 删除";
  if (i.status === "Cancelled") return "已在 WHMCS 取消";
  if (i.status !== "Paid" && !Number(i.received) && !Number(i.credit)) return "已变回未付";
  return Number(i.refunded) > 0 ? "已退款 " + showAmount(i.refunded, i.currency) : "";
}
/** The days a line covers, written by WHMCS as (08/01/2027 - 07/02/2027) in the order of day, month and year chosen there. Nothing when that order cannot be told. */
export function linePeriod(text: string): { from: string; to: string } | null {
  const day = String.raw`(\d{1,4})[-/.](\d{1,2})[-/.](\d{1,4})`, found = new RegExp(String.raw`\(${day} - ${day}\)`).exec(text)?.slice(1);
  if (!found) return null;
  const read = (parts: string[], order: number[]) => { const [y, m, d] = order.map(i => parts[i]); return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`; };
  const all = [[2, 1, 0], [2, 0, 1], [0, 1, 2]].map(order => ({ from: read(found.slice(0, 3), order), to: read(found.slice(3), order) })).filter(p => validDate(p.from) && validDate(p.to) && p.from <= p.to);
  const whole = all.filter(p => Array.from({ length: 36 }, (_, i) => periodEnd(p.from, i + 1)).includes(p.to)), left = whole.length ? whole : all;
  return left.length && left.every(p => p.from === left[0].from && p.to === left[0].to) ? left[0] : null;
}
/** What renewing with an invoice comes to, when one of its lines takes over where the lease ends. A lease may end on the last day paid for or on the day after, and stays that way. */
export function fitInvoice(lease: { expiresOn: string; amount: string; currency: string }, invoice: Pick<RenewalInvoice, "currency" | "lines">) {
  const next = addDays(lease.expiresOn, 1), same = invoice.currency === lease.currency;
  const due = invoice.lines.filter(l => l.from && l.to && l.to > lease.expiresOn && (l.from === next || l.from === lease.expiresOn));
  const exact = due.find(l => same && lease.amount && Number(l.amount) === Number(lease.amount)), line = exact ?? due[0];
  return line ? { expiresOn: line.from === next ? line.to! : addDays(line.to!, 1), amount: same && !exact && due.length === 1 ? line.amount : lease.amount, exact: Boolean(exact) } : null;
}
/** What an invoice leaves for the leases it pays for. */
export function netOf(invoice: { total: string; credit: string; refunded: string; items: string; currency: string }, feeItem: string) {
  const total = new MoneyDecimal(invoice.total).plus(invoice.credit);
  return total.minus(chargedFee(invoice.items, feeItem, total.toFixed(), total.toFixed(), invoice.currency)).minus(invoice.refunded).toFixed();
}
type Priced = { amount: string; currency: string };
export const usedFor = (invoice: Pick<RenewalInvoice, "used">, leaseId: string) => invoice.used.some(u => u.leaseId === leaseId);
/** How the chosen renewals add up against what an invoice has left for them. Nothing when currencies differ or an amount is still being typed. */
export function compareShare(invoice: Pick<RenewalInvoice, "currency" | "net" | "used">, chosen: Priced[]) {
  if ([...invoice.used, ...chosen].some(r => r.currency !== invoice.currency)) return null;
  const add = (rows: Priced[]) => rows.reduce((all, r) => all.plus(amountText(r.amount)), new MoneyDecimal(0));
  try { const taken = add(invoice.used), sum = add(chosen); return { taken: taken.toFixed(), sum: sum.toFixed(), gap: new MoneyDecimal(invoice.net).minus(taken).minus(sum).toFixed() }; } catch { return null; }
}
/** The leases an invoice carries on: all of them when their prices add up to it, else those whose price it names, else every one with the right days. */
export function leasesFor<T extends { id: string; expiresOn: string } & Priced>(invoice: RenewalInvoice, leases: T[]) {
  const fits = leases.flatMap(l => { const fit = usedFor(invoice, l.id) ? null : fitInvoice(l, invoice); return fit ? [{ id: l.id, amount: l.amount, currency: l.currency, exact: fit.exact }] : []; });
  // One priced in another currency cannot be added up, and does not stand in the way of the rest.
  const own = fits.filter(f => f.currency === invoice.currency), pool = own.length ? own : fits, exact = pool.filter(f => f.exact);
  const even = own.length > 0 && Number(compareShare(invoice, own)?.gap ?? 1) === 0;
  return { ids: (even || !exact.length ? pool : exact).map(f => f.id), even };
}
/** Whether everything an invoice covers was over by the time the lease ends. */
export const paidBefore = (expiresOn: string, invoice: Pick<RenewalInvoice, "lines">) => { const ends = invoice.lines.flatMap(l => l.to ?? []); return ends.length > 0 && ends.every(to => to <= expiresOn); };
