import type { Prisma } from "@prisma/client";
import { billTotals } from "./bill-terms";
import { lastDay, readDraft } from "./bill-plans";
import { cycleName } from "./business-terms";
import { convertMinor } from "./money";
import { lookupRate } from "./rates";
import { contractEnd, expectedOf, itemSchedule, periodsOf, planExpected, planSchedule, standing, type Period } from "./terms";

type Tx = Prisma.TransactionClient;
const entryOf = { select: { id: true, date: true, kind: true, status: true, counterparty: true, bookedAmount: true, bookedCurrency: true, website: { select: { name: true } }, _count: { select: { files: { where: { archived: false } } } } } } satisfies { select: Prisma.ExpenseSelect };
export type LinkedEntry = Prisma.ExpenseGetPayload<typeof entryOf>;
/** `id` is empty where the entry was made for the period by the program, which cannot be undone here. */
export type Link = { id: string; amount: bigint; entry: LinkedEntry };
export type TermRow = Period & { target: string; expected: bigint | null; links: Link[]; bill: { id: string; number: string; status: string } | null; state: string; paid: bigint; about: bigint | null };
export type FeeRow = { id: string; target: string; title: string; kind: string; direction: string; amount: bigint; currency: string; due: string | null; withFirst: boolean; notes: string; links: Link[]; state: string };
export type ScheduleView = { kind: "item" | "plan"; id: string; title: string; income: boolean; entity: string; currency: string; amount: bigint | null; cycle: string; status: string; last: string | null; notes: string;
  contract: { id: string; title: string; startsOn: string | null; expiresOn: string | null; otherName: string } | null; rows: TermRow[]; fees: FeeRow[]; totals: { currency: string; amount: bigint }[]; done: number; loose: LinkedEntry[] };

const booked = (links: Link[]) => links.filter(l => l.entry.status === "已入账");
function totalsOf(links: Link[]) {
  const sums = new Map<string, bigint>();
  for (const l of booked(links)) sums.set(l.entry.bookedCurrency, (sums.get(l.entry.bookedCurrency) ?? 0n) + l.amount);
  return [...sums].map(([currency, amount]) => ({ currency, amount }));
}
/** What an amount in several currencies comes to in one, at the rate of each day, or nothing when a rate is missing. */
async function together(links: Link[], currency: string) {
  let all = 0n;
  for (const l of booked(links)) {
    if (l.entry.bookedCurrency === currency) { all += l.amount; continue; }
    const rate = await lookupRate(l.entry.date, l.entry.bookedCurrency, currency);
    if (!rate) return null;
    all += convertMinor(l.amount, l.entry.bookedCurrency, currency, rate);
  }
  return all;
}

export async function feeRows(reader: Tx, contractId: string, firstDue: string | null, today: string): Promise<FeeRow[]> {
  const fees = await reader.contractFee.findMany({ where: { contractId }, include: { payments: { where: standing, include: { expense: entryOf }, orderBy: { createdAt: "asc" } } }, orderBy: [{ dueOn: { sort: "asc", nulls: "first" } }, { createdAt: "asc" }] });
  return Promise.all(fees.map(async fee => {
    const links = fee.payments.map(p => ({ id: p.id, amount: p.amount, entry: p.expense })), income = fee.direction === "收入", due = fee.dueOn ?? firstDue;
    const there = links.filter(l => l.entry.kind === fee.direction), back = links.filter(l => l.entry.kind !== fee.direction);
    const paid = await together(there, fee.currency), returned = await together(back, fee.currency);
    const state = booked(back).length ? paid !== null && returned !== null && returned < paid ? "部分退还" : "已退还" : booked(there).length ? paid !== null && paid < fee.amount && there.every(l => l.entry.bookedCurrency === fee.currency) ? income ? "部分收款" : "部分付款" : income ? "已收款" : "已付款"
      : links.length ? "待确认" : due && due < today ? "未登记" : "未到期";
    return { id: fee.id, target: "fee." + fee.id, title: fee.title, kind: fee.kind, direction: fee.direction, amount: fee.amount, currency: fee.currency, due, withFirst: !fee.dueOn, notes: fee.notes, links, state };
  }));
}

/** Every period of an item or a repeating bill, what was paid for it, and the fees of its contract. */
export async function scheduleView(reader: Tx, kind: "item" | "plan", id: string, today: string): Promise<ScheduleView | null> {
  const include = { contract: { include: { fees: true } }, entity: true, payments: { where: standing, include: { expense: entryOf }, orderBy: { createdAt: "asc" } } } as const;
  const item = kind === "item" ? await reader.recurringItem.findUnique({ where: { id }, include: { ...include, logs: { where: { action: "完成" } }, expenses: { where: { deleted: false, refundOfId: null, refunds: { none: { deleted: false } } }, select: { ...entryOf.select, occurrenceDate: true, terms: { select: { id: true } } } } } }) : null;
  const plan = kind === "plan" ? await reader.billPlan.findUnique({ where: { id }, include: { ...include, bills: { include: { lines: true } } } }) : null;
  const source = item ?? plan;
  if (!source) return null;
  const income = kind === "plan", draft = plan && readDraft(plan), currency = item ? item.currency ?? item.entity.currency : draft!.currency;
  const schedule = item ? itemSchedule(item) : planSchedule(plan!), last = item ? contractEnd(item.contract) : lastDay(plan!);
  const made = item?.expenses.filter(e => e.occurrenceDate && !e.terms.length) ?? [], logged = new Set(item?.logs.map(l => l.occurrence));
  const also = [...source.payments.map(p => p.due!), ...made.map(e => e.occurrenceDate!), ...(item?.logs.flatMap(l => l.occurrence ?? []) ?? []), ...(plan?.bills.flatMap(b => b.planDue ?? []) ?? [])];
  // One that has ended has nothing ahead of it.
  const over = item ? ["已取消", "已完成"].includes(item.status) : plan!.status === "已停止", periods = periodsOf(schedule, last, today, also).filter(p => !over || p.due <= today || also.includes(p.due));
  const usual = plan ? billTotals(draft!.lines.map(l => ({ ...l, unitPrice: BigInt(l.unitPrice) })), draft!.taxRate).total : item!.amount;
  const rows: TermRow[] = [];
  for (const period of periods) {
    const links: Link[] = [...source.payments.filter(p => p.due === period.due).map(p => ({ id: p.id, amount: p.amount, entry: p.expense })), ...made.filter(e => e.occurrenceDate === period.due).map(e => ({ id: "", amount: e.bookedAmount, entry: e }))];
    const bill = plan?.bills.find(b => b.planDue === period.due) ?? null, expected = item ? expectedOf(item, period) : planExpected(plan!, period.due, bill, source.contract?.fees ?? []);
    const about = links.some(l => l.entry.bookedCurrency !== currency) ? await together(links, currency) : null, paid = booked(links).filter(l => l.entry.bookedCurrency === currency).reduce((all, l) => all + l.amount, 0n);
    const single = links.every(l => l.entry.bookedCurrency === currency);
    const state = booked(links).length ? income && single && expected !== null && paid < expected ? "部分收款" : income ? "已收款" : "已付款" : links.some(l => l.entry.status === "待确认") ? "待确认"
      : bill?.status === "已付" || logged.has(period.due) ? "已完成，未登记收支" : bill?.status === "已作废" ? "账单已作废" : period.due < today ? income ? "未收款" : "未登记" : period.due === today ? "今天到期" : "未到期";
    rows.push({ ...period, target: `${kind}.${id}.${period.due}`, expected, links, bill: bill && { id: bill.id, number: bill.number, status: bill.status }, state, paid, about });
  }
  const contract = source.contract, all = rows.flatMap(r => r.links);
  return { kind, id, title: item?.title ?? draft!.otherName, income, entity: source.entity.name, currency, amount: usual, cycle: item ? item.frequency === "每 N 月" ? `每 ${item.intervalMonths} 月` : item.frequency : cycleName(plan!.cycleMonths), status: source.status, last, notes: item?.notes ?? "",
    contract: contract && { id: contract.id, title: contract.title, startsOn: contract.startsOn, expiresOn: contractEnd(contract), otherName: contract.otherName }, rows, fees: contract ? await feeRows(reader, contract.id, schedule.firstDue, today) : [],
    totals: totalsOf(all), done: rows.filter(r => booked(r.links).length || r.state.startsWith("已完成")).length, loose: item?.expenses.filter(e => !e.occurrenceDate && !e.terms.length) ?? [] };
}

/** Entries that can still be linked, the likeliest first: those of the same party, then those nearest to the day. */
export async function linkable(reader: Tx, view: { entityId: string; kinds: string[]; party: string; near: string; itemId?: string }) {
  const found = await reader.expense.findMany({ where: { kind: { in: view.kinds }, deleted: false, refundOfId: null, refunds: { none: { deleted: false } }, status: { in: ["待确认", "已入账"] }, OR: [{ ownerId: view.entityId }, { payerId: view.entityId }] }, select: { ...entryOf.select, recurringId: true, occurrenceDate: true, notes: true, terms: { select: { amount: true } } }, orderBy: { date: "desc" }, take: 2000 });
  const words = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 2), party = new Set(words(view.party));
  const rank = (e: typeof found[number]) => (view.itemId && e.recurringId === view.itemId) || words(e.counterparty).some(w => party.has(w)) ? 0 : 1, far = (date: string) => Math.abs(Date.parse(date) - Date.parse(view.near));
  return found.map(e => ({ ...e, free: e.bookedAmount - e.terms.reduce((all, t) => all + t.amount, 0n) })).filter(e => e.free > 0n && !e.occurrenceDate).sort((a, b) => rank(a) - rank(b) || far(a.date) - far(b.date)).slice(0, 200);
}
