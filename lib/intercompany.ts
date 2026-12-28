import type { Prisma } from "@prisma/client";
import { readField, readMoney } from "./business";
import { validDate } from "./calendar";
import { entryNet } from "./expense-form";
import { InvalidRecord } from "./invalid-record";
import { TRANSFER_PURPOSES } from "./transfer";

type Tx = Prisma.TransactionClient;
export const LOAN_TYPES = ["借款", "还款", "垫付", "其他"] as const;

/** One reason why debtorId owes creditorId. A negative amount lowers what is owed. */
export type Movement = { id: string; source: "expense" | "transfer" | "loan"; date: string; creditorId: string; debtorId: string; amount: bigint; currency: string; label: string };
export type Balance = { creditorId: string; debtorId: string; currency: string; amount: bigint };

/**
 * Everything that makes one subject owe another: advances not yet settled, transfers marked as lending or repaying, and entries made by hand.
 * A transfer that settles advances counts for nothing here, because those advances are marked settled instead.
 */
export async function movements(reader: Tx): Promise<{ list: Movement[]; unsorted: Prisma.TransferGetPayload<{ include: { fromCard: { include: { entity: true; bank: true } }; toCard: { include: { entity: true; bank: true } } } }>[] }> {
  const [entries, transfers, loans] = await Promise.all([
    reader.expense.findMany({ where: { deleted: false, settled: false, status: { in: ["已入账", "已退款"] } }, include: { website: true } }),
    reader.transfer.findMany({ where: { deleted: false, purpose: { in: ["", "借还款"] } }, include: { fromCard: { include: { entity: true, bank: true } }, toCard: { include: { entity: true, bank: true } } }, orderBy: { date: "desc" } }),
    reader.entityLoan.findMany(),
  ]);
  const between = transfers.filter(t => t.fromCard.entityId !== t.toCard.entityId);
  const list: Movement[] = [
    // Whoever paid is owed by the owner of the cost. Whoever received income owes it to its owner.
    ...entries.filter(e => e.payerId !== e.ownerId).map((e): Movement => { const income = e.kind === "收入"; return { id: e.id, source: "expense", date: e.date, creditorId: income ? e.ownerId : e.payerId, debtorId: income ? e.payerId : e.ownerId, amount: entryNet(e), currency: e.bookedCurrency, label: `${e.refundOfId ? "退款 · " : ""}${income ? "代收" : "垫付"} · ${e.website?.name || e.counterparty || "明细"}` }; }),
    ...between.filter(t => t.purpose === "借还款").map((t): Movement => ({ id: t.id, source: "transfer", date: t.date, creditorId: t.fromCard.entityId, debtorId: t.toCard.entityId, amount: t.fromAmount, currency: t.fromCurrency, label: "转账" })),
    ...loans.map((l): Movement => ({ id: l.id, source: "loan", date: l.date, creditorId: l.fromId, debtorId: l.toId, amount: l.amount, currency: l.currency, label: l.type })),
  ];
  return { list, unsorted: between.filter(t => !t.purpose) };
}
/** Nets both directions of every pair, one currency at a time. */
export function balances(list: Movement[]): Balance[] {
  const sums = new Map<string, Balance>();
  for (const m of list) {
    const turned = m.creditorId > m.debtorId, [a, b] = turned ? [m.debtorId, m.creditorId] : [m.creditorId, m.debtorId], key = [a, b, m.currency].join(" ");
    const sum = sums.get(key) ?? { creditorId: a, debtorId: b, currency: m.currency, amount: 0n };
    sum.amount += turned ? -m.amount : m.amount; sums.set(key, sum);
  }
  return [...sums.values()].filter(s => s.amount !== 0n).map(s => s.amount > 0n ? s : { ...s, creditorId: s.debtorId, debtorId: s.creditorId, amount: -s.amount });
}

export async function saveLoan(tx: Tx, id: string, form: FormData, today: string) {
  const date = readField(form, "date"), type = readField(form, "type"), fromId = readField(form, "fromId"), toId = readField(form, "toId"), currency = readField(form, "currency"), amount = readMoney(readField(form, "amount"), currency);
  if (!validDate(date) || date > today) throw new InvalidRecord("日期无效，且不能晚于今天");
  if (!LOAN_TYPES.some(t => t === type)) throw new InvalidRecord("请选择类型");
  if (!fromId || fromId === toId || await tx.entity.count({ where: { id: { in: [fromId, toId] } } }) !== 2) throw new InvalidRecord("请选择两个不同的主体");
  if (!amount) throw new InvalidRecord("金额必须大于零");
  const data = { date, type, fromId, toId, currency, amount, notes: readField(form, "notes", 5000) };
  return id ? tx.entityLoan.update({ where: { id }, data }) : tx.entityLoan.create({ data });
}
export async function settleAdvances(tx: Tx, ids: string[]) {
  const rows = await tx.expense.findMany({ where: { id: { in: ids }, deleted: false, settled: false }, select: { id: true, payerId: true, ownerId: true } });
  const { count } = await tx.expense.updateMany({ where: { id: { in: rows.filter(r => r.payerId !== r.ownerId).map(r => r.id) } }, data: { settled: true } });
  if (!count) throw new InvalidRecord("请勾选要结清的垫付或代收");
  return count;
}
export async function sortTransfer(tx: Tx, id: string, purpose: string) {
  if (!purpose || !TRANSFER_PURPOSES.some(([key]) => key === purpose)) throw new InvalidRecord("请选择这笔转账的用途");
  await tx.transfer.update({ where: { id }, data: { purpose } });
}
