import type { Prisma } from "@prisma/client";
import { InvalidRecord } from "./invalid-record";
import { fromMinor, MoneyDecimal } from "./money";
import { chargedFee, linePeriod, OPEN_STATES, paidBack, type RenewalInvoice, usedFor } from "./whmcs-terms";

type Tx = Prisma.TransactionClient;
export const invoiceName = (i: { number: string; remoteId: number }) => i.number || "#" + i.remoteId;

/** What a customer paid through WHMCS and can renew with: invoices with a payment that is booked or waits to be, or paid from the credit kept there. Those refunded in full are left out. Null when no WHMCS client stands for the customer. */
export async function leaseInvoices(reader: Tx, customerId: string): Promise<{ invoices: RenewalInvoice[]; unpaid: number } | null> {
  const clients = await reader.whmcsClient.findMany({ where: { customerId } });
  if (!clients.length) return null;
  const found = (await reader.whmcsInvoice.findMany({ where: { gone: false, status: { notIn: ["Draft", "Cancelled"] }, OR: clients.map(c => ({ siteId: c.siteId, clientId: c.remoteId })) },
    include: { site: { select: { feeItem: true } }, renewals: { include: { lease: { include: { entity: true, uses: { where: { releasedOn: null }, include: { resource: true } } } } } } }, orderBy: [{ issuedOn: "desc" }, { remoteId: "desc" }] })).filter(i => !paidBack(i));
  const payments = await reader.whmcsPayment.findMany({ where: { state: { not: "已忽略" }, refundOf: 0, OR: [...new Set(found.map(i => i.siteId))].map(siteId => ({ siteId, invoiceId: { in: found.filter(i => i.siteId === siteId).map(i => i.remoteId) } })) }, include: { expense: { select: { deleted: true } } }, orderBy: { date: "asc" } });
  const invoices = found.flatMap((i): RenewalInvoice[] => {
    const paid = payments.filter(p => p.siteId === i.siteId && p.invoiceId === i.remoteId && Number(p.amountIn) > 0), byCredit = i.status === "Paid" && Number(i.credit) > 0 && !Number(i.received);
    if (!paid.length && !byCredit) return [];
    const total = new MoneyDecimal(i.total).plus(i.credit).toFixed();
    return [{ id: i.id, name: invoiceName(i), currency: i.currency, total, net: new MoneyDecimal(total).minus(chargedFee(i.items, i.site.feeItem, total, total, i.currency)).toFixed(), credit: i.credit, refunded: i.refunded, paidOn: paid.at(-1)?.date ?? i.paidOn ?? i.issuedOn, open: i.status !== "Paid", used: i.renewals.map(r => ({ leaseId: r.leaseId, name: r.lease.uses.map(u => u.resource.name).join("、") || r.lease.entity.name, amount: r.amount === null ? "0" : fromMinor(r.amount, r.currency ?? i.currency), currency: r.currency ?? i.currency })),
      state: !paid.length ? "余额支付" : paid.every(p => p.state === "已入账" && p.expense?.deleted === false) ? "已入账" : "待入账",
      lines: (JSON.parse(i.items || "[]") as { text: string; amount: string }[]).map(l => ({ text: l.text.split("\n")[0], amount: l.amount, ...linePeriod(l.text) })) }];
  });
  return { invoices, unpaid: found.filter(i => OPEN_STATES.includes(i.status) && !Number(i.received)).length };
}

/** The invoice someone chose to renew a lease with, checked again. */
export async function renewalInvoice(tx: Tx, lease: { id: string; customerId: string }, id: string) {
  const invoice = (await leaseInvoices(tx, lease.customerId))?.invoices.find(i => i.id === id);
  if (!invoice) throw new InvalidRecord("所选账单不能用来续费，可能已退款或不再属于这个用户，请刷新核对");
  if (usedFor(invoice, lease.id)) throw new InvalidRecord(`账单 ${invoice.name} 已经给这份租用续过费，请刷新核对`);
  return invoice;
}
