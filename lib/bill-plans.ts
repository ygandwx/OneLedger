import type { BillPlan, Contract, Prisma } from "@prisma/client";
import type { BILL_TYPES } from "./bill-terms";
import { nextNumber, readBill } from "./bills";
import { readField } from "./business";
import { addDays, dateInMonth, validDate } from "./calendar";
import { InvalidRecord } from "./invalid-record";
import { contractEnd, coverStart, firstFees, pastPrices } from "./terms";

type Tx = Prisma.TransactionClient;
export const PLAN_NOTICE = "循环账单已生成", PLAN_END_NOTICE = "循环账单已结束", RUNNING = "进行中", STOPPED = "已停止", ENDED = "已结束";
/** What every bill of a plan says. Prices are in the smallest unit, as text. */
export type PlanDraft = { type: typeof BILL_TYPES[number]; language: string; currency: string; taxRate: string; taxName: string; ourName: string; ourNumber: string; ourAddress: string; ourContact: string; otherName: string; otherNumber: string; otherAddress: string; otherContact: string; payTo: string; notes: string; reminderDays: string; lines: { description: string; quantity: string; unitPrice: string }[] };
export const readDraft = (plan: { draft: string }) => JSON.parse(plan.draft) as PlanDraft;
/** Counted from the agreed day each time, so that the 31st comes back after a shorter month. */
const following = (due: string, plan: { cycleMonths: number; payDay: number }) => { const [year, month] = due.split("-").map(Number); return dateInMonth(year, month + plan.cycleMonths, plan.payDay); };

/** {年月} is the month of the payment, {上月} the one before, for what is paid afterwards, and {下月} the one after, for what is paid ahead. */
export function fillMonths(text: string, due: string, language: string) {
  const name = (date: string) => { const [year, month] = date.split("-").map(Number); return language === "en" ? new Date(Date.UTC(year, month - 1)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }) : `${year}年${month}月`; };
  return text.replaceAll("{年月}", name(due)).replaceAll("{上月}", name(addDays(due.slice(0, 8) + "01", -1))).replaceAll("{下月}", name(addDays(due.slice(0, 8) + "01", 31)));
}

export async function savePlan(tx: Tx, id: string, form: FormData, today: string) {
  const old = id ? await tx.billPlan.findUniqueOrThrow({ where: { id } }) : null;
  const payDay = Number(readField(form, "payDay")), cycleMonths = Number(readField(form, "cycleMonths")), leadDays = Number(readField(form, "leadDays")), month = readField(form, "month"), endDate = readField(form, "endDate") || null, contractId = readField(form, "contractId") || null;
  if (!Number.isInteger(payDay) || payDay < 1 || payDay > 31) throw new InvalidRecord("付款日须为 1 至 31");
  if (!Number.isInteger(cycleMonths) || cycleMonths < 1 || cycleMonths > 60) throw new InvalidRecord("周期须为 1 至 60 个月");
  if (!Number.isInteger(leadDays) || leadDays < 0 || leadDays > 60) throw new InvalidRecord("提前生成的天数须为 0 至 60");
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new InvalidRecord("请选择下次付款的月份，例如 2027-01");
  const nextDue = dateInMonth(Number(month.slice(0, 4)), Number(month.slice(5)), payDay);
  if (!validDate(nextDue)) throw new InvalidRecord("请选择有效的月份");
  if (nextDue < today && (nextDue !== old?.nextDue || old.status !== RUNNING)) throw new InvalidRecord(`${nextDue} 已经过去，请选择之后的月份`);
  if (endDate && (!validDate(endDate) || endDate < nextDue)) throw new InvalidRecord("结束日期不能早于下次付款日");
  const firstDue = readField(form, "firstDue") || old?.firstDue || nextDue, coversFrom = readField(form, "coversFrom") || null;
  if (!validDate(firstDue) || firstDue > nextDue) throw new InvalidRecord("首期付款日不能晚于下次付款日");
  if (coversFrom && !validDate(coversFrom)) throw new InvalidRecord("首期的起算日期无效");
  const { entityId, customerId, lines, ...said } = await readBill(tx, form, old);
  if (contractId && !await tx.contract.count({ where: { id: contractId, entityId, OR: [{ customerId }, { customerId: null }] } })) throw new InvalidRecord("合同的主体和用户须与账单一致");
  const draft = JSON.stringify({ ...said, lines: lines.map(l => ({ ...l, unitPrice: String(l.unitPrice) })) } satisfies Omit<PlanDraft, "type"> & { type: string });
  const data = { entityId, customerId, contractId, payDay, cycleMonths, nextDue, firstDue, coversFrom, leadDays, endDate, draft, ...(old?.status === ENDED && { status: RUNNING }), ...(old && { pastPrices: pastPrices(old, draft, nextDue) }) };
  const plan = old ? await tx.billPlan.update({ where: { id }, data }) : await tx.billPlan.create({ data });
  return { plan, issued: (await issueBills(tx, today, { id: plan.id })).issued };
}

type Running = BillPlan & { contract: Contract | null; customer: { archived: boolean }; entity: { archived: boolean } };
/** The last day a payment may fall on, or, where the day it covers from is known, on which what it pays for may begin. Without one of its own, a plan goes as far as its contract. */
export const lastDay = (plan: { endDate: string | null; contract: Pick<Contract, "expiresOn" | "status" | "endedOn"> | null }) => { const end = contractEnd(plan.contract); return plan.endDate && end && plan.contract!.status === "已终止" ? (end < plan.endDate ? end : plan.endDate) : plan.endDate ?? end; };
const halted = (plan: Running) => plan.customer.archived || plan.entity.archived || (plan.contract !== null && plan.contract.status !== "有效");
const over = (plan: Running, due: string) => { const last = lastDay(plan); return halted(plan) || Boolean(last && (coverStart(plan, due) ?? due) > last); };

/**
 * Writes the bills whose time has come, those missed while the program was off included. Never touches income.
 * A plan that has ended goes on by itself once its contract runs longer.
 */
export async function issueBills(tx: Tx, today: string, only: Prisma.BillPlanWhereInput = {}) {
  const plans = await tx.billPlan.findMany({ where: { AND: [{ status: { in: [RUNNING, ENDED] } }, only] }, include: { contract: true, customer: { select: { archived: true } }, entity: { select: { archived: true, name: true } } }, orderBy: { nextDue: "asc" } });
  const issued: { id: string; number: string; dueOn: string; otherName: string; entity: string }[] = [], ended: { id: string; otherName: string; entity: string }[] = [];
  for (const plan of plans) {
    const { lines, ...said } = readDraft(plan);
    let due = plan.nextDue;
    // What falls due while the contract or customer is out of use is not billed later either.
    if (halted(plan)) while (due < today) due = following(due, plan);
    while (!over(plan, due) && addDays(due, -plan.leadDays) <= today) {
      if (!await tx.bill.count({ where: { planId: plan.id, planDue: due } })) {
        const issuedOn = due < today ? due : today, year = issuedOn.slice(0, 4), fill = (text: string) => fillMonths(text, due, said.language);
        const number = nextNumber((await tx.bill.findMany({ where: { entityId: plan.entityId, number: { startsWith: `INV-${year}-` } }, select: { number: true } })).map(b => b.number), year);
        // The deposit and other fees agreed for the start are asked for with the first period. A bill with tax is left as written, for a deposit is not taxed.
        const fees = due === plan.firstDue && Number(said.taxRate) === 0 ? await firstFees(tx, plan.contractId, "收入", said.currency, plan.id) : [];
        const bill = await tx.bill.create({ data: { ...said, notes: fill(said.notes), number, issuedOn, dueOn: due, entityId: plan.entityId, customerId: plan.customerId, planId: plan.id, planDue: due,
          lines: { create: [...lines.map(l => ({ ...l, description: fill(l.description), unitPrice: BigInt(l.unitPrice) })), ...fees.map(f => ({ description: f.title, quantity: "1", unitPrice: f.amount }))].map((l, position) => ({ ...l, position })) } } });
        issued.push({ id: bill.id, number, dueOn: due, otherName: bill.otherName, entity: plan.entity.name });
      }
      due = following(due, plan);
    }
    const status = over(plan, due) ? ENDED : RUNNING;
    if (status === ENDED && plan.status === RUNNING) ended.push({ id: plan.id, otherName: said.otherName, entity: plan.entity.name });
    if (due !== plan.nextDue || status !== plan.status) await tx.billPlan.update({ where: { id: plan.id }, data: { nextDue: due, status } });
  }
  return { issued, ended };
}

export async function stopPlan(tx: Tx, id: string) {
  const { count } = await tx.billPlan.updateMany({ where: { id, status: RUNNING }, data: { status: STOPPED } });
  if (!count) throw new InvalidRecord("循环账单已停止，请刷新核对");
}
/** Goes on with the next payment still ahead. What fell due while it stood still is not billed. */
export async function resumePlan(tx: Tx, id: string, today: string) {
  const plan = await tx.billPlan.findFirst({ where: { id, status: { not: RUNNING } }, include: { contract: true, customer: true, entity: true } });
  if (!plan) throw new InvalidRecord("循环账单已在进行，请刷新核对");
  let nextDue = plan.nextDue;
  while (nextDue < today) nextDue = following(nextDue, plan);
  if (over(plan, nextDue)) throw new InvalidRecord("已过结束日期，或合同、用户、主体已停用。请先修改结束日期或关联的合同");
  await tx.billPlan.update({ where: { id }, data: { nextDue, status: RUNNING } });
  return (await issueBills(tx, today, { id })).issued;
}
