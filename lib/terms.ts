import type { BillPlan, Contract, Prisma, RecurringItem } from "@prisma/client";
import { billTotals } from "./bill-terms";
import { setBillStatus } from "./bills";
import { readField } from "./business";
import { addDays, dateInMonth, todayLocal, validDate } from "./calendar";
import { InvalidRecord } from "./invalid-record";
import { formatMoney, isCurrency, toMinor } from "./money";
import { daysBetween, followingDue } from "./recurrence-dates";
import { finishItem } from "./recurring-lifecycle";

type Tx = Prisma.TransactionClient;
export const DEPOSIT = "押金", FEE_KINDS = [DEPOSIT, "安装费", "其他一次性费用"] as const, DIRECTIONS = ["支出", "收入"] as const;
const LINKED_NOTE = "已关联收支明细";

/** When something is paid: the first time, how often, and the day the first payment covers from. */
export type Schedule = { firstDue: string; nextDue: string; frequency: string; intervalMonths: number; anchorDay: number; coversFrom: string | null };
export const itemSchedule = (item: Pick<RecurringItem, "firstDue" | "nextDue" | "frequency" | "intervalMonths" | "anchorDay" | "coversFrom">): Schedule => ({ ...item, firstDue: item.firstDue ?? item.nextDue });
export const planSchedule = (plan: Pick<BillPlan, "firstDue" | "nextDue" | "cycleMonths" | "payDay" | "coversFrom">): Schedule => ({ firstDue: plan.firstDue ?? plan.nextDue, nextDue: plan.nextDue, frequency: "每 N 月", intervalMonths: plan.cycleMonths, anchorDay: plan.payDay, coversFrom: plan.coversFrom });

const monthsOf = (date: string) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7));
/** The day a payment covers from. It lies as many months after the first as the payment does. */
export function coverStart(first: { firstDue: string | null; coversFrom: string | null }, due: string) {
  if (!first.firstDue || !first.coversFrom) return null;
  const [year, month, day] = first.coversFrom.split("-").map(Number);
  return dateInMonth(year, month + monthsOf(due) - monthsOf(first.firstDue), day);
}

export type Period = { due: string; from: string | null; to: string | null };
/**
 * Every payment from the first to the last. The last is the one that still begins within the contract; without an end, a year ahead is shown.
 * `also` are days something is recorded for, which stay listed when the payment day was changed since.
 */
export function periodsOf(schedule: Schedule, last: string | null, today: string, also: string[] = []): Period[] {
  const { firstDue, nextDue, frequency, intervalMonths, anchorDay } = schedule;
  const step = (due: string, day: number) => followingDue(due, frequency, intervalMonths, day);
  // A first payment on the last day of a short month is not a payment day of its own.
  const [year, month, day] = firstDue.split("-").map(Number), firstDay = dateInMonth(year, month, anchorDay) === firstDue ? anchorDay : day, recorded = new Set(also.map(monthsOf));
  const until = addDays(today, 366), inside = (due: string) => last ? (coverStart(schedule, due) ?? due) <= last : due <= until;
  const dues = new Set(also);
  // Before the next payment, days counted from the first; one that the next has taken the place of is left out, and so is one recorded under another day of its month.
  for (let due: string | null = firstDue, n = 0; due && due < nextDue && inside(due) && n < 600; due = step(due, firstDay), n++) {
    const next = step(due, firstDay);
    if (!recorded.has(monthsOf(due)) && (!next || daysBetween(due, nextDue) * 2 >= daysBetween(due, next))) dues.add(due);
  }
  for (let due: string | null = nextDue, n = 0; due && inside(due) && n < 600; due = step(due, anchorDay), n++) dues.add(due);
  return [...dues].sort().map(due => {
    const from = coverStart(schedule, due), next = from && step(due, anchorDay);
    return { due, from, to: next ? addDays(coverStart(schedule, next)!, -1) : null };
  });
}
/** What a period is expected to cost. A price that changes does so from the first period beginning on that day. */
export const expectedOf = (item: Pick<RecurringItem, "amount" | "laterAmount" | "laterFrom">, period: Period) => item.laterAmount !== null && item.laterFrom && (period.from ?? period.due) >= item.laterFrom ? item.laterAmount : item.amount;

/** The day a contract ends, which is earlier when it was ended before its time. */
export const contractEnd = (contract: Pick<Contract, "expiresOn" | "status" | "endedOn"> | null | undefined) => !contract ? null : contract.status === "已终止" && contract.endedOn && (!contract.expiresOn || contract.endedOn < contract.expiresOn) ? contract.endedOn : contract.expiresOn;

type Draft = { currency: string; taxRate: string; otherName: string; lines: { quantity: string; unitPrice: string }[] };
const priceOf = (draft: Draft) => billTotals(draft.lines.map(l => ({ ...l, unitPrice: BigInt(l.unitPrice) })), draft.taxRate).total;
type PastPrice = { until: string; amount: string; currency: string };
/** Keeps what a plan asked for until now when its price changes, so that periods before the next payment are still measured by it. */
export function pastPrices(old: Pick<BillPlan, "draft" | "pastPrices">, draft: string, nextDue: string) {
  const before = JSON.parse(old.draft) as Draft, after = JSON.parse(draft) as Draft, amount = priceOf(before);
  const kept = (JSON.parse(old.pastPrices) as PastPrice[]).map(p => ({ ...p, until: p.until < nextDue ? p.until : nextDue }));
  return JSON.stringify(amount === priceOf(after) && before.currency === after.currency ? kept : [...kept, { until: nextDue, amount: String(amount), currency: before.currency }]);
}
/** What a period of a plan asks for: what its bill says, without the one-off fees written on the first, or else the price of that time. */
export function planExpected(plan: Pick<BillPlan, "draft" | "pastPrices" | "firstDue">, due: string, bill: Prisma.BillGetPayload<{ include: { lines: true } }> | null | undefined, fees: { title: string }[]) {
  const draft = JSON.parse(plan.draft) as Draft;
  if (bill && bill.status !== "已作废" && bill.currency === draft.currency) {
    const lines = due === plan.firstDue ? bill.lines.filter(l => !fees.some(f => f.title === l.description)) : bill.lines;
    if (lines.length) return billTotals(lines, bill.taxRate).total;
  }
  const past = (JSON.parse(plan.pastPrices) as PastPrice[]).find(p => due < p.until);
  return !past ? priceOf(draft) : past.currency === draft.currency ? BigInt(past.amount) : null;
}

/** One thing that can be paid: a period of an item or plan, or a fee of a contract. Written as item.ID.DAY, plan.ID.DAY or fee.ID. */
export type Target = { recurringId: string; due: string } | { planId: string; due: string } | { feeId: string };
export function readTarget(text: string): Target | null {
  const [, kind, id, due] = /^(item|plan|fee)\.([\w-]+)(?:\.(\d{4}-\d\d-\d\d))?$/.exec(text) ?? [];
  if (kind === "fee" && !due) return { feeId: id };
  return due && validDate(due) ? kind === "item" ? { recurringId: id, due } : kind === "plan" ? { planId: id, due } : null : null;
}
const paying = { expense: { deleted: false, refundOfId: null, refunds: { none: { deleted: false } } } } satisfies Prisma.TermPaymentWhereInput;
/** Links that still stand. An entry that was removed or refunded pays for nothing. */
export const standing = paying;

/** What is known about the thing to be paid. */
export async function targetFacts(tx: Tx, target: Target) {
  if ("feeId" in target) {
    const fee = await tx.contractFee.findUnique({ where: { id: target.feeId }, include: { contract: true } });
    return fee && { direction: fee.direction, entityId: fee.contract.entityId, contract: fee.contract, title: fee.title, currency: fee.currency, expected: fee.amount as bigint | null, cardId: null as string | null, first: false, plan: null, returnable: fee.kind === DEPOSIT };
  }
  if ("recurringId" in target) {
    const item = await tx.recurringItem.findUnique({ where: { id: target.recurringId }, include: { contract: true, entity: { select: { currency: true } } } });
    if (!item) return null;
    const period = { due: target.due, from: coverStart(item, target.due), to: null };
    return { direction: "支出", entityId: item.entityId, contract: item.contract, title: item.title, currency: item.currency ?? item.entity.currency, expected: expectedOf(item, period), cardId: item.cardId, first: target.due === (item.firstDue ?? item.nextDue), plan: null, returnable: false };
  }
  const plan = await tx.billPlan.findUnique({ where: { id: target.planId }, include: { contract: { include: { fees: true } }, customer: true, bills: { where: { planDue: target.due }, include: { lines: true } } } });
  if (!plan) return null;
  const draft = JSON.parse(plan.draft) as Draft;
  return { direction: "收入", entityId: plan.entityId, contract: plan.contract, title: draft.otherName, currency: draft.currency, expected: planExpected(plan, target.due, plan.bills[0], plan.contract?.fees ?? []), cardId: null as string | null, first: target.due === (plan.firstDue ?? plan.nextDue), plan, returnable: false };
}
const sum = (list: { amount: bigint }[]) => list.reduce((all, x) => all + x.amount, 0n);

/** The fees that are paid together with the first period and are still open. Of several plans of a contract, only the first to bill them asks for them. */
export async function firstFees(tx: Tx, contractId: string | null | undefined, direction: string, currency: string, planId?: string) {
  if (!contractId) return [];
  const open = await tx.contractFee.findMany({ where: { contractId, direction, currency, dueOn: null, payments: { none: paying } }, orderBy: { createdAt: "asc" } });
  if (!planId || !open.length) return open;
  const asked = new Set((await tx.billLine.findMany({ where: { bill: { status: { not: "已作废" }, plan: { contractId, id: { not: planId } } } }, select: { description: true } })).map(l => l.description));
  return open.filter(f => !asked.has(f.title));
}
/** What is still to be paid for something or, where the money goes the other way, what is still held of a deposit. */
async function openAmount(tx: Tx, target: Target, facts: { direction: string; currency: string; expected: bigint }, kind: string, except?: string) {
  const links = await tx.termPayment.findMany({ where: { ...target, ...paying, ...(except && { id: { not: except } }) }, include: { expense: { select: { kind: true, bookedCurrency: true } } } });
  const there = links.filter(l => l.expense.kind === facts.direction), back = links.filter(l => l.expense.kind !== facts.direction), same = (l: typeof links[number]) => l.expense.bookedCurrency === facts.currency;
  if (kind === facts.direction) return facts.expected - sum(there.filter(same));
  return (there.length && there.every(same) ? sum(there) : facts.expected) - sum(back.filter(same));
}

/**
 * Says what an entry paid for. Without an amount, spending goes to the period in full, because a bill may be more than was agreed,
 * and income only up to what is asked. A deposit never takes more than what is due or, going back, than what is held: the rest counts. What the first payment brings beyond that settles the deposit and other fees that go with it.
 */
export async function linkPayment(tx: Tx, target: Target, expenseId: string, amountText: string, today = todayLocal()) {
  const [facts, entry] = await Promise.all([targetFacts(tx, target), tx.expense.findFirst({ where: { id: expenseId, deleted: false, refundOfId: null, refunds: { none: { deleted: false } } }, include: { terms: true } })]);
  if (!facts) throw new InvalidRecord("找不到这一期或这项费用，请刷新核对");
  if (!entry) throw new InvalidRecord("找不到这笔收支，它可能已被移除或退款");
  if (!["待确认", "已入账"].includes(entry.status)) throw new InvalidRecord("只能关联待确认或已入账的收支");
  if (entry.kind !== facts.direction && !facts.returnable) throw new InvalidRecord(`这里只能关联${facts.direction}`);
  if (![entry.ownerId, entry.payerId].includes(facts.entityId)) throw new InvalidRecord("这笔收支属于其他主体，不能关联");
  if (entry.terms.some(t => Object.entries(target).every(([key, value]) => t[key as "due"] === value))) throw new InvalidRecord("已经关联过这笔收支");
  const free = entry.bookedAmount - sum(entry.terms), same = entry.bookedCurrency === facts.currency;
  if (free <= 0n) throw new InvalidRecord("这笔收支的金额已全部关联到其他期次或费用");
  const returning = entry.kind !== facts.direction, still = same && facts.expected !== null ? await openAmount(tx, target, { ...facts, expected: facts.expected }, entry.kind) : null;
  if (facts.returnable && still !== null && still <= 0n && (returning || !amountText)) throw new InvalidRecord(returning ? "这项押金已全部退还，请核对" : "这项押金已付清。如需再关联，请填写用于本项的金额");
  let amount = free;
  const fees: { id: string; amount: bigint }[] = [];
  if (amountText) {
    try { amount = toMinor(amountText.replaceAll(",", ""), entry.bookedCurrency); } catch (e) { throw new InvalidRecord(e instanceof Error ? e.message : "请输入有效金额"); }
    if (amount <= 0n || amount > free) throw new InvalidRecord("金额须大于零，且不能超过这笔收支还没有关联的部分");
    if (returning && still !== null && amount > still) throw new InvalidRecord(`金额不能超过还没有退还的押金 ${formatMoney(still, facts.currency)} ${facts.currency}`);
  } else if (still !== null) {
    const income = facts.direction === "收入", asked = still > 0n ? still : 0n, open = facts.first ? await firstFees(tx, facts.contract?.id, facts.direction, facts.currency, facts.plan?.id) : [];
    if ((income || "feeId" in target) && asked > 0n && asked < free) amount = asked;
    let rest = free - (income ? amount : asked);
    if (income) { for (const fee of open) if (fee.amount <= rest) { fees.push(fee); rest -= fee.amount; } }
    else if (open.length && sum(open) <= rest) { fees.push(...open); amount = free - sum(open); }
  }
  await tx.termPayment.create({ data: { ...target, expenseId, amount } });
  for (const fee of fees) await tx.termPayment.create({ data: { feeId: fee.id, expenseId, amount: fee.amount } });
  if ("recurringId" in target && !entry.recurringId) await tx.expense.update({ where: { id: expenseId }, data: { recurringId: target.recurringId } });
  await settleLinked(tx, expenseId, today);
  return { fees: fees.length };
}

/** Brings what depends on a link up to date: the bill counts as paid once enough has arrived, and an item goes on to the next period without an entry. */
export async function settleLinked(tx: Tx, expenseId: string, today = todayLocal()) {
  const entry = await tx.expense.findUnique({ where: { id: expenseId }, include: { terms: { include: { fee: true } } } });
  if (!entry) return;
  for (const term of entry.terms) {
    if (term.recurringId && term.due) for (let due: string | undefined = term.due; due;) {
      if (!await tx.termPayment.count({ where: { recurringId: term.recurringId, due, ...paying } }) || !await finishItem(tx, term.recurringId, due, today)) break;
      due = (await tx.recurringItem.findUnique({ where: { id: term.recurringId } }))?.nextDue;
    }
    if (term.planId && term.due) await settleBill(tx, term.planId, term.due, today);
    if (term.fee) for (const plan of await tx.billPlan.findMany({ where: { contractId: term.fee.contractId, firstDue: { not: null } } })) await settleBill(tx, plan.id, plan.firstDue!, today);
  }
}
async function settleBill(tx: Tx, planId: string, due: string, today: string) {
  const bill = await tx.bill.findUnique({ where: { planId_planDue: { planId, planDue: due } }, include: { lines: true, plan: true } });
  if (!bill || bill.status === "已作废" || (bill.status === "已付" && bill.closeNote !== LINKED_NOTE)) return;
  // Fees count towards the first bill where they are written on it.
  const first = bill.plan?.firstDue === due && bill.plan.contractId ? [{ fee: { contractId: bill.plan.contractId, title: { in: bill.lines.map(l => l.description) }, dueOn: null, direction: "收入" } }] : [];
  const links = await tx.termPayment.findMany({ where: { OR: [{ planId, due }, ...first], expense: { ...paying.expense, kind: "收入", status: "已入账", bookedCurrency: bill.currency } }, include: { expense: { select: { date: true } } } });
  const covered = links.length > 0 && sum(links) >= billTotals(bill.lines, bill.taxRate).total, on = links.map(l => l.expense.date).sort().at(-1);
  if (covered && bill.status === "未付") await setBillStatus(tx, bill.id, "已付", on! > today ? today : on!, LINKED_NOTE, today);
  if (!covered && bill.status === "已付") await setBillStatus(tx, bill.id, "未付", "", "", today);
}

export async function unlinkPayment(tx: Tx, id: string, today = todayLocal()) {
  const term = await tx.termPayment.delete({ where: { id }, include: { expense: true, fee: true } });
  if (term.recurringId && term.expense.recurringId === term.recurringId && !term.expense.occurrenceDate && !await tx.termPayment.count({ where: { expenseId: term.expenseId, recurringId: term.recurringId } }))
    await tx.expense.update({ where: { id: term.expenseId }, data: { recurringId: null } });
  if (term.planId && term.due) await settleBill(tx, term.planId, term.due, today);
  if (term.fee) for (const plan of await tx.billPlan.findMany({ where: { contractId: term.fee.contractId, firstDue: { not: null } } })) await settleBill(tx, plan.id, plan.firstDue!, today);
}
/** Entries were taken out of the ledger: what they paid for is open again, and what they refunded counts again. */
export async function releaseEntries(tx: Tx, ids: string[], today = todayLocal()) {
  for (const entry of await tx.expense.findMany({ where: { id: { in: ids }, OR: [{ refundOfId: { not: null } }, { terms: { some: {} } }] }, include: { terms: true } })) {
    if (entry.refundOfId) await settleLinked(tx, entry.refundOfId, today);
    for (const term of entry.terms) await unlinkPayment(tx, term.id, today);
  }
}
/** An entry was changed: a single link follows its amount, several have to fit in it. */
export async function refitLinks(tx: Tx, expenseId: string, before: { bookedAmount: bigint; bookedCurrency: string }) {
  const entry = await tx.expense.findUniqueOrThrow({ where: { id: expenseId }, include: { terms: { include: { fee: true } } } });
  if (!entry.terms.length) return;
  if (entry.bookedCurrency !== before.bookedCurrency && entry.terms.length > 1) throw new InvalidRecord("这笔收支已分到几个期次或费用，请先在「周期事项」取消关联，再修改币种");
  const [only] = entry.terms;
  if (entry.terms.length === 1 && (only.amount === before.bookedAmount || entry.bookedCurrency !== before.bookedCurrency)) {
    const { fee } = only, still = fee?.kind === DEPOSIT && fee.currency === entry.bookedCurrency ? await openAmount(tx, { feeId: fee.id }, { ...fee, expected: fee.amount }, entry.kind, only.id) : null;
    await tx.termPayment.update({ where: { id: only.id }, data: { amount: still !== null && still > 0n && still < entry.bookedAmount ? still : entry.bookedAmount } });
  }
  else if (sum(entry.terms) > entry.bookedAmount) throw new InvalidRecord("入账金额少于已关联到期次和费用的部分，请先在「周期事项」取消关联");
  await settleLinked(tx, expenseId);
}

export async function saveFee(tx: Tx, id: string, form: FormData) {
  const contract = await tx.contract.findUnique({ where: { id: readField(form, "contractId") } });
  if (!contract) throw new InvalidRecord("找不到合同，请刷新核对");
  const kind = readField(form, "feeKind"), direction = readField(form, "direction"), currency = readField(form, "currency"), dueOn = readField(form, "dueOn") || null;
  if (!FEE_KINDS.some(k => k === kind) || !DIRECTIONS.some(d => d === direction)) throw new InvalidRecord("请选择费用类型和收支方向");
  if (!isCurrency(currency)) throw new InvalidRecord("请选择币种");
  if (dueOn && !validDate(dueOn)) throw new InvalidRecord("付款日期无效");
  let amount: bigint;
  try { amount = toMinor(readField(form, "amount").replaceAll(",", ""), currency); } catch (e) { throw new InvalidRecord(e instanceof Error ? e.message : "请输入有效金额"); }
  if (amount <= 0n) throw new InvalidRecord("金额须大于零");
  const data = { contractId: contract.id, kind, direction, currency, dueOn, amount, title: readField(form, "title", 200) || kind, notes: readField(form, "notes", 1000) };
  if (!id) return tx.contractFee.create({ data });
  const old = await tx.contractFee.findFirstOrThrow({ where: { id, contractId: contract.id }, include: { payments: true } });
  if (old.payments.length && (old.direction !== direction || old.kind !== kind)) throw new InvalidRecord("这项费用已关联收支，请先取消关联，再改类型或方向");
  return tx.contractFee.update({ where: { id }, data });
}
export async function deleteFee(tx: Tx, id: string) {
  if (await tx.termPayment.count({ where: { feeId: id } })) throw new InvalidRecord("这项费用已关联收支，请先取消关联");
  return tx.contractFee.delete({ where: { id } });
}

/**
 * How much of an entry is a deposit, which is neither income nor spending: it is owed back. Refunding such an entry takes back the same part.
 */
export async function depositShares(reader: Tx) {
  const held = new Map<string, bigint>();
  for (const t of await reader.termPayment.findMany({ where: { fee: { kind: DEPOSIT } }, select: { expenseId: true, amount: true } })) held.set(t.expenseId, (held.get(t.expenseId) ?? 0n) + t.amount);
  return (entry: { id: string; refundOfId: string | null }) => held.get(entry.id) ?? (entry.refundOfId ? -(held.get(entry.refundOfId) ?? 0n) : 0n);
}

export type LinkedContract = Pick<Contract, "id" | "title" | "number" | "startsOn" | "expiresOn" | "status">;
