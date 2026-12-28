import type { Prisma } from "@prisma/client";
import { InvalidRecord } from "./invalid-record";
import { linePeriod, OPEN_STATES, type RenewalInvoice } from "./whmcs-terms";

type Tx = Prisma.TransactionClient;
export const invoiceName = (i: { number: string; remoteId: number }) => i.number || "#" + i.remoteId;

/** What a customer paid through WHMCS and can renew with: invoices with a payment that is booked or waits to be. Null when no WHMCS client stands for the customer. */
export async function leaseInvoices(reader: Tx, customerId: string): Promise<{ invoices: RenewalInvoice[]; unpaid: number } | null> {
  const clients = await reader.whmcsClient.findMany({ where: { customerId } });
  if (!clients.length) return null;
  const found = await reader.whmcsInvoice.findMany({ where: { gone: false, status: { notIn: ["Draft", "Cancelled", "Refunded"] }, OR: clients.map(c => ({ siteId: c.siteId, clientId: c.remoteId })) },
    include: { renewals: { select: { leaseId: true } } }, orderBy: [{ issuedOn: "desc" }, { remoteId: "desc" }] });
  const payments = await reader.whmcsPayment.findMany({ where: { state: { not: "已忽略" }, refundOf: 0, OR: [...new Set(found.map(i => i.siteId))].map(siteId => ({ siteId, invoiceId: { in: found.filter(i => i.siteId === siteId).map(i => i.remoteId) } })) }, include: { expense: { select: { deleted: true } } }, orderBy: { date: "asc" } });
  const paidBy = (i: typeof found[number]) => payments.filter(p => p.siteId === i.siteId && p.invoiceId === i.remoteId && Number(p.amountIn) > 0);
  return {
    unpaid: found.filter(i => OPEN_STATES.includes(i.status) && !paidBy(i).length).length,
    invoices: found.flatMap(i => {
      const paid = paidBy(i);
      return paid.length ? [{ id: i.id, name: invoiceName(i), currency: i.currency, total: i.total, paidOn: paid.at(-1)!.date, booked: paid.every(p => p.state === "已入账" && p.expense?.deleted === false), open: i.status !== "Paid", usedBy: i.renewals.map(r => r.leaseId),
        lines: (JSON.parse(i.items || "[]") as { text: string; amount: string }[]).map(l => ({ text: l.text.split("\n")[0], amount: l.amount, ...linePeriod(l.text) })) }] : [];
    }),
  };
}

/** The invoice someone chose to renew a lease with, checked again. */
export async function renewalInvoice(tx: Tx, lease: { id: string; customerId: string }, id: string) {
  const invoice = (await leaseInvoices(tx, lease.customerId))?.invoices.find(i => i.id === id);
  if (!invoice) throw new InvalidRecord("所选账单不能用来续费，可能已退款或不再属于这个用户，请刷新核对");
  if (invoice.usedBy.includes(lease.id)) throw new InvalidRecord(`账单 ${invoice.name} 已经给这份租用续过费，请刷新核对`);
  return invoice;
}
