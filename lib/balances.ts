import type { Prisma } from "@prisma/client";
import { db } from "./db";
import { entryNet } from "./expense-form";
import { isLedgerDate } from "./expense-date";
import { InvalidRecord } from "./invalid-record";
import { isCurrency, toMinor } from "./money";
import { includedInReport } from "./report-totals";

type Tx = Prisma.TransactionClient;
/** Money coming into an account (above zero) or leaving it. */
export type Move = { id: string; cardId: string; currency: string; date: string; amount: bigint; what: string; href: string };
export type Check = { id: string; cardId: string; currency: string; date: string; amount: bigint; notes: string };
/** A credit card is asked for what is still to be paid, which is kept as a balance below zero. */
export const owes = (type: string) => type === "信用卡";

/** Everything booked on these accounts up to a day. An entry waiting for confirmation is told apart, for it may not have happened as written. */
export async function movesOf(cardIds: string[], until: string, reader: Tx = db) {
  const [entries, transfers] = await Promise.all([
    reader.expense.findMany({ where: { cardId: { in: cardIds }, deleted: false, date: { lte: until } }, select: { id: true, cardId: true, kind: true, date: true, status: true, deleted: true, bookedAmount: true, bookedCurrency: true, fee: true, counterparty: true, website: { select: { name: true } }, category: { select: { name: true } } } }),
    reader.transfer.findMany({ where: { OR: [{ fromCardId: { in: cardIds } }, { toCardId: { in: cardIds } }], deleted: false, date: { lte: until } }, include: { fromCard: { select: { name: true } }, toCard: { select: { name: true } } } }),
  ]);
  const moves: Move[] = [], waiting: Move[] = [];
  for (const e of entries) {
    const net = entryNet(e), counted = includedInReport(e);
    if (counted || e.status === "待确认") (counted ? moves : waiting).push({ id: e.id, cardId: e.cardId!, currency: e.bookedCurrency, date: e.date, amount: e.kind === "收入" ? net : -net, what: [e.bookedAmount < 0n ? "退款" : e.kind, e.website?.name || e.counterparty || e.category.name].join(" · "), href: "/expenses/" + e.id });
  }
  for (const t of transfers) {
    if (cardIds.includes(t.fromCardId)) moves.push({ id: t.id + "-out", cardId: t.fromCardId, currency: t.fromCurrency, date: t.date, amount: -t.fromAmount - t.fee, what: `${t.type} · 转到 ${t.toCard.name}`, href: "/transfers" });
    if (cardIds.includes(t.toCardId)) moves.push({ id: t.id + "-in", cardId: t.toCardId, currency: t.toCurrency, date: t.date, amount: t.toAmount, what: `${t.type} · 来自 ${t.fromCard.name}`, href: "/transfers" });
  }
  return { moves: moves.sort((a, b) => a.date.localeCompare(b.date)), waiting };
}

const sum = (list: { amount: bigint }[]) => list.reduce((all, m) => all + m.amount, 0n);
/**
 * What an account holds in one currency: the last balance someone checked and all that moved after that day.
 * Without a check it starts from nothing. Each check also says how far the records were from it.
 */
export function balanceOf(moves: Move[], checks: Check[], waiting: Move[] = []) {
  const ordered = [...checks].sort((a, b) => a.date.localeCompare(b.date)), last = ordered.at(-1) ?? null;
  const history = ordered.map((check, i) => {
    const before = ordered[i - 1], recorded = (before?.amount ?? 0n) + sum(moves.filter(m => (!before || m.date > before.date) && m.date <= check.date));
    return { ...check, recorded, difference: check.amount - recorded, first: !before };
  }).reverse();
  let amount = last?.amount ?? 0n;
  const since = moves.filter(m => !last || m.date > last.date).map(m => ({ ...m, balance: amount += m.amount })).reverse();
  const open = waiting.filter(m => !last || m.date > last.date);
  return { amount, last, history, since, waiting: { count: open.length, amount: sum(open) } };
}
export type Held = ReturnType<typeof balanceOf> & { currency: string };

/** The balances of each account, in the currencies where there is something to tell. */
export async function balancesOf(cardIds: string[], today: string, reader: Tx = db): Promise<Map<string, Held[]>> {
  const [{ moves, waiting }, checks] = await Promise.all([movesOf(cardIds, today, reader), reader.balanceCheck.findMany({ where: { cardId: { in: cardIds }, date: { lte: today } } })]);
  return new Map(cardIds.map(id => {
    const of = <T extends { cardId: string }>(list: T[]) => list.filter(x => x.cardId === id), [m, w, c] = [of(moves), of(waiting), of(checks)];
    const currencies = [...new Set([...m, ...w, ...c].map(x => x.currency))].sort();
    return [id, currencies.map(currency => { const only = <T extends { currency: string }>(list: T[]) => list.filter(x => x.currency === currency); return { currency, ...balanceOf(only(m), only(c), only(w)) }; })];
  }));
}

/** A second balance for the same day takes the place of the first. */
export async function saveCheck(tx: Tx, form: FormData, today: string) {
  const field = (name: string) => String(form.get(name) ?? "").trim(), currency = field("currency"), date = field("date"), notes = field("notes");
  const card = await tx.card.findUnique({ where: { id: field("id") } });
  if (!card) throw new InvalidRecord("这个账户已不存在");
  if (!isCurrency(currency)) throw new InvalidRecord("请选择币种");
  if (!isLedgerDate(date) || date > today) throw new InvalidRecord("请填写有效的日期，不能晚于今天");
  if (notes.length > 300) throw new InvalidRecord("备注最多 300 个字符");
  let amount: bigint;
  try { amount = toMinor(field("amount").replaceAll(",", ""), currency); } catch (e) { throw new InvalidRecord(e instanceof Error ? e.message : "请输入有效金额"); }
  if (owes(card.type)) amount = -amount;
  const key = { cardId: card.id, currency, date };
  await tx.balanceCheck.upsert({ where: { cardId_currency_date: key }, create: { ...key, amount, notes }, update: { amount, notes } });
  return card;
}
