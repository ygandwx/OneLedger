import { MoneyDecimal } from "./money";
import { settledOf, type Charge } from "./stripe-api";

export type Paid = { id: string; remoteId: number; invoiceId: number; refundOf: number; date: string; transid: string; amountIn: string; amountOut: string };
export type Actual = { actualCurrency: string; actualAmount: string; actualFee: string };
/** Stripe counts in the smallest unit of a currency. */
export const plainAmount = (units: number, currency: string) => new MoneyDecimal(units).div(currency === "JPY" ? 1 : 100).toFixed();
const DAY = 864e5;
/** The invoices a charge says it is for. */
const invoicesOf = (c: Charge) => [c.metadata?.invoiceNumber, c.metadata?.id, /invoice\s*#?\s*(\d+)/i.exec(c.description ?? "")?.[1]].filter((n): n is string => Boolean(n));

/** Which charge each payment is, going by its number and otherwise by its card or invoice and the day. What stays unclear is left out. */
export function matchCharges(payments: Paid[], charges: Charge[]): Map<string, Actual> {
  const result = new Map<string, Actual>(), taken = new Set<string>(), found = new Map<Paid, Charge>(), incoming = payments.filter(p => Number(p.amountIn) > 0);
  const byNumber = new Map(charges.flatMap(c => [c.id, c.payment_intent, settledOf(c)!.id].filter(Boolean).map(id => [id!, c] as const)));
  for (const p of incoming) { const c = byNumber.get(p.transid); if (c && !taken.has(c.id)) { found.set(p, c); taken.add(c.id); } }
  for (const p of incoming) {
    if (found.has(p)) continue;
    const near = charges.filter(c => !taken.has(c.id) && Math.abs(c.created * 1000 - Date.parse(p.date)) <= 3 * DAY);
    const named = p.invoiceId > 0 ? near.filter(c => invoicesOf(c).includes(String(p.invoiceId))) : [];
    // A first try that was given back in full does not stand in the way of the one that counted.
    const kept = named.filter(c => (c.refunds?.data ?? []).reduce((sum, r) => sum + (settledOf(r) ? r.amount : 0), 0) < c.amount);
    // A card alone may have paid several invoices: not for a charge that names another one, nor where two payments could claim it.
    const rivals = incoming.some(o => o !== p && o.transid === p.transid && Math.abs(Date.parse(o.date) - Date.parse(p.date)) <= 6 * DAY);
    const byCard = p.transid && !rivals ? near.filter(c => c.payment_method === p.transid && !(p.invoiceId > 0 && invoicesOf(c).length)) : [];
    const choice = named.length > 1 ? kept : named.length ? named : byCard;
    if (choice.length === 1) { found.set(p, choice[0]); taken.add(choice[0].id); }
  }
  for (const [p, charge] of found) {
    const settled = settledOf(charge)!, currency = settled.currency.toUpperCase(), backs = (charge.refunds?.data ?? []).filter(r => settledOf(r) && r.status !== "failed" && r.status !== "canceled");
    const known = payments.filter(r => Number(r.amountOut) > 0 && r.refundOf === p.remoteId), used = new Set<string>();
    const share = (r: Paid) => Number(r.amountOut) / Number(p.amountIn);
    for (const exact of [true, false]) for (const r of known) {
      if (result.has(r.id)) continue;
      const back = backs.find(b => !used.has(b.id) && (exact ? [b.id, settledOf(b)!.id].includes(r.transid) : Math.abs(b.amount / charge.amount - share(r)) <= .02 * share(r)));
      if (!back) continue;
      used.add(back.id);
      const part = settledOf(back)!;
      result.set(r.id, { actualCurrency: currency, actualAmount: plainAmount(Math.abs(part.amount), currency), actualFee: plainAmount(part.fee, currency) });
    }
    // Money given back that WHMCS knows nothing of, such as a surcharge returned at once, never was income.
    const rest = backs.filter(b => !used.has(b.id)).map(b => settledOf(b)!);
    result.set(p.id, { actualCurrency: currency, actualAmount: plainAmount(settled.amount + rest.reduce((sum, b) => sum + b.amount, 0), currency), actualFee: plainAmount(settled.fee + rest.reduce((sum, b) => sum + b.fee, 0), currency) });
  }
  return result;
}
