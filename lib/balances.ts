import type { Prisma } from "@prisma/client";
import { db } from "./db";
import { entryNet } from "./expense-form";
import { isLedgerDate, ledgerDate } from "./expense-date";
import { InvalidRecord } from "./invalid-record";
import { isCurrency, toMinor } from "./money";
import { includedInReport } from "./report-totals";

type Tx = Prisma.TransactionClient;
/** Money coming into an account (above zero) or leaving it. */
export type Move = { id: string; cardId: string; currency: string; date: string; amount: bigint; what: string; href: string; createdAt: Date };
export type Check = { id: string; cardId: string; currency: string; date: string; amount: bigint; notes: string; createdAt: Date };
/** A credit card is asked for what is still to be paid, which is kept as a balance below zero. */
export const owes = (type: string) => type === "信用卡";

/** Whether what is booked on a card moves the balance of a bank account instead of one of its own. */
export const drawsOnAccount = (card: { type: string; drawsOnId: string | null }) => card.type === "借记卡" && Boolean(card.drawsOnId);

/** Everything booked on these accounts, and on the debit cards that draw on them, up to a day. An entry waiting for confirmation is told apart, for it may not have happened as written. */
export async function movesOf(cardIds: string[], until: string, reader: Tx = db) {
  const debit = await reader.card.findMany({ where: { drawsOnId: { not: null }, OR: [{ drawsOnId: { in: cardIds } }, { id: { in: cardIds } }], type: "借记卡" }, select: { id: true, name: true, drawsOnId: true } }), named = new Map(debit.map(c => [c.id, c.name]));
  const account = new Map([...cardIds.map(id => [id, id] as const), ...debit.map(c => [c.id, c.drawsOnId!] as const)]), sources = [...account.keys()], by = (id: string) => named.has(id) ? ` · ${named.get(id)}` : "";
  const [entries, transfers] = await Promise.all([
    reader.expense.findMany({ where: { cardId: { in: sources }, deleted: false, date: { lte: until } }, select: { id: true, cardId: true, kind: true, date: true, status: true, deleted: true, bookedAmount: true, bookedCurrency: true, fee: true, createdAt: true, counterparty: true, website: { select: { name: true } }, category: { select: { name: true } } } }),
    reader.transfer.findMany({ where: { OR: [{ fromCardId: { in: sources } }, { toCardId: { in: sources } }], deleted: false, date: { lte: until } }, include: { fromCard: { select: { name: true } }, toCard: { select: { name: true } } } }),
  ]);
  const moves: Move[] = [], waiting: Move[] = [];
  for (const e of entries) {
    const net = entryNet(e), counted = includedInReport(e);
    if (counted || e.status === "待确认") (counted ? moves : waiting).push({ id: e.id, cardId: account.get(e.cardId!)!, currency: e.bookedCurrency, date: e.date, amount: e.kind === "收入" ? net : -net, what: [e.bookedAmount < 0n ? "退款" : e.kind, e.website?.name || e.counterparty || e.category.name].join(" · ") + by(e.cardId!), href: "/expenses/" + e.id, createdAt: e.createdAt });
  }
  for (const t of transfers) {
    const from = account.get(t.fromCardId), to = account.get(t.toCardId);
    if (from) moves.push({ id: t.id + "-out", cardId: from, currency: t.fromCurrency, date: t.date, amount: -t.fromAmount - t.fee, what: `${t.type} · 转到 ${t.toCard.name}` + by(t.fromCardId), href: "/transfers", createdAt: t.createdAt });
    if (to) moves.push({ id: t.id + "-in", cardId: to, currency: t.toCurrency, date: t.date, amount: t.toAmount, what: `${t.type} · 来自 ${t.fromCard.name}` + by(t.toCardId), href: "/transfers", createdAt: t.createdAt });
  }
  return { moves: moves.sort((a, b) => a.date.localeCompare(b.date)), waiting };
}

const sum = (list: { amount: bigint }[]) => list.reduce((all, m) => all + m.amount, 0n);
/**
 * What an account holds in one currency: the last balance someone checked and all that moved after that day.
 * What is left out of it because of the check is told: entries still waiting, and those noted down later on the very day.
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
  const counted = (list: Move[]) => ({ count: list.length, amount: sum(list) }), open = waiting.filter(m => !last || m.date > last.date);
  const late = last && ledgerDate(last.createdAt) === last.date ? moves.filter(m => m.date === last.date && m.createdAt > last.createdAt) : [];
  return { amount, last, history, since, waiting: counted(open), earlier: counted(waiting.filter(m => !open.includes(m))), late: counted(late) };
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
  if (drawsOnAccount(card)) throw new InvalidRecord("这张借记卡的收支计入银行账户，请在那个账户上核对余额");
  if (!isCurrency(currency)) throw new InvalidRecord("请选择币种");
  if (!isLedgerDate(date) || date > today) throw new InvalidRecord("请填写有效的日期，不能晚于今天");
  if (notes.length > 300) throw new InvalidRecord("备注最多 300 个字符");
  let amount: bigint;
  try { amount = toMinor(field("amount").replaceAll(",", ""), currency); } catch (e) { throw new InvalidRecord(e instanceof Error ? e.message : "请输入有效金额"); }
  if (owes(card.type)) amount = -amount;
  const key = { cardId: card.id, currency, date };
  await tx.balanceCheck.upsert({ where: { cardId_currency_date: key }, create: { ...key, amount, notes }, update: { amount, notes, createdAt: new Date() } });
  return card;
}
