import type { Prisma, RecurringItem, RecurringLog } from "@prisma/client"
import { validDate } from "@/lib/calendar"
import { InvalidRecord } from "@/lib/invalid-record"
import { settleNotices } from "@/lib/notices"
import { followingDue } from "@/lib/recurrence-dates"

type Tx = Prisma.TransactionClient
export const ENDED_STATUSES = ["已取消", "已完成"]
/** Written on a finished occurrence that cost nothing, so nobody is asked for its entry. */
export const NO_COST = "没有支出"

/** Whether an occurrence normally costs something: one with an expected amount does, a mere filing does not. */
export const costs = (item: Pick<RecurringItem, "amount" | "type">) => item.amount !== null ? item.amount > 0n : !["年报", "税务申报"].includes(item.type)

type Finished = Pick<RecurringItem, "amount" | "type"> & { logs: Pick<RecurringLog, "action" | "occurrence" | "reason">[]; payments: { due: string | null }[]; expenses: { occurrenceDate: string | null }[] }
/** The occurrences that were finished without an entry of what was paid, oldest first. */
export function unrecorded(item: Finished) {
  if (!costs(item)) return []
  const paid = new Set([...item.payments.map(p => p.due), ...item.expenses.map(e => e.occurrenceDate)])
  return [...new Set(item.logs.flatMap(l => l.action === "完成" && l.reason !== NO_COST && l.occurrence && !paid.has(l.occurrence) ? [l.occurrence] : []))].sort()
}

/** What to say when the company's profile keeps another day for its agent than the item that was just finished, and so was left alone. */
export async function profileDiffers(tx: Tx, item: Pick<RecurringItem, "complianceKey" | "entityId" | "nextDue">) {
  if (item.complianceKey !== "agent") return ""
  const profile = await tx.companyProfile.findUnique({ where: { entityId: item.entityId }, select: { agentExpiresOn: true } })
  return profile?.agentExpiresOn && profile.agentExpiresOn !== item.nextDue ? `公司档案里的到期日是 ${profile.agentExpiresOn}，与这一期不同，没有改动，请核对` : ""
}

/** The occurrence that was finished last, as long as the item still stands where that left it. */
export function lastFinished(item: Pick<RecurringItem, "nextDue" | "status" | "frequency" | "intervalMonths" | "anchorDay"> & { logs: Pick<RecurringLog, "action" | "occurrence">[] }) {
  const due = item.logs.flatMap(l => l.action === "完成" && l.occurrence ? [l.occurrence] : []).sort().at(-1)
  if (!due) return null
  const next = followingDue(due, item.frequency, item.intervalMonths, item.anchorDay)
  return (next ? item.status !== "已取消" && item.nextDue === next : item.status === "已完成" && item.nextDue === due) ? due : null
}

/** Takes back an occurrence that was finished by mistake. One that was paid is not a mistake. */
export async function undoFinish(tx: Tx, id: string, due: string, today: string) {
  const item = await tx.recurringItem.findUnique({ where: { id }, include: { logs: true, payments: true, expenses: { where: { deleted: false } } } })
  if (!item || lastFinished(item) !== due) throw new InvalidRecord("只能撤销最近完成的一期，请刷新核对")
  if (item.payments.some(p => p.due === due) || item.expenses.some(e => e.occurrenceDate === due)) throw new InvalidRecord("这一期已关联支出，请先取消关联再撤销")
  await tx.recurringItem.update({ where: { id }, data: { nextDue: due, ...(item.status === "已完成" && { status: "有效" }) } })
  await tx.recurringLog.deleteMany({ where: { recurringId: id, action: "完成", occurrence: due } })
  await tx.recurringLog.create({ data: { recurringId: id, action: "恢复", date: today, occurrence: due, reason: "撤销完成" } })
  if (item.complianceKey === "agent") await tx.companyProfile.updateMany({ where: { entityId: item.entityId, agentExpiresOn: item.nextDue }, data: { agentExpiresOn: due } })
}

/** Notes that a finished occurrence cost nothing. */
export async function markNoCost(tx: Tx, id: string, due: string) {
  if (!(await tx.recurringLog.updateMany({ where: { recurringId: id, action: "完成", occurrence: due }, data: { reason: NO_COST } })).count) throw new InvalidRecord("这一期还没有完成，请刷新核对")
}

/** Moves on to the next occurrence. Returns false when that occurrence was already dealt with, for example by a second click. */
export async function finishItem(tx: Tx, id: string, due: string, today: string) {
  const item = await tx.recurringItem.findUnique({ where: { id } })
  if (item?.status !== "有效" || item.nextDue !== due) return false
  const nextDue = followingDue(due, item.frequency, item.intervalMonths, item.anchorDay)
  const moved = await tx.recurringItem.updateMany({ where: { id, status: "有效", nextDue: due }, data: nextDue ? { nextDue } : { status: "已完成" } })
  if (!moved.count) return false
  await tx.recurringLog.create({ data: { recurringId: id, action: "完成", date: today, occurrence: due } })
  // The company's profile shows the same day.
  if (nextDue && item.complianceKey === "agent") await tx.companyProfile.updateMany({ where: { entityId: item.entityId, agentExpiresOn: due }, data: { agentExpiresOn: nextDue } })
  await settleNotices(tx, "周期事项", id, due)
  return true
}

export async function pauseItem(tx: Tx, id: string, reason: string, today: string) {
  if (!(await tx.recurringItem.updateMany({ where: { id, status: "有效" }, data: { status: "暂停" } })).count) throw new InvalidRecord("只有进行中的事项可以暂停，请刷新核对")
  await tx.recurringLog.create({ data: { recurringId: id, action: "暂停", date: today, reason } })
  await settleNotices(tx, "周期事项", id)
}

/** The first occurrence that is not in the past, so nothing is made up for the time in between. */
export function resumeDue(item: Pick<RecurringItem, "nextDue" | "frequency" | "intervalMonths" | "anchorDay">, today: string) {
  let due = item.nextDue
  while (due < today) {
    const next = followingDue(due, item.frequency, item.intervalMonths, item.anchorDay)
    if (!next) return today
    due = next
  }
  return due
}

export async function resumeItem(tx: Tx, id: string, nextDue: string, today: string) {
  const item = await tx.recurringItem.findUnique({ where: { id } })
  if (!item || item.status === "有效") throw new InvalidRecord("这个事项已在进行中，请刷新核对")
  if (!validDate(nextDue) || nextDue < today) throw new InvalidRecord("下次到期日不能早于今天")
  await tx.recurringItem.update({ where: { id }, data: { status: "有效", nextDue, anchorDay: nextDue === resumeDue(item, today) && item.frequency !== "一次性" ? item.anchorDay : Number(nextDue.slice(8)) } })
  await tx.recurringLog.create({ data: { recurringId: id, action: "恢复", date: today, occurrence: nextDue } })
}

/** Returns how many charges it already generated are still waiting to be confirmed. */
export async function cancelItem(tx: Tx, id: string, cancel: { on: string; reason: string; serviceUntil: string }, today: string) {
  if (!validDate(cancel.on) || cancel.on > today) throw new InvalidRecord("取消日期无效，且不能晚于今天")
  if (cancel.serviceUntil && !validDate(cancel.serviceUntil)) throw new InvalidRecord("服务可用日期无效")
  if (!(await tx.recurringItem.updateMany({ where: { id, status: { in: ["有效", "暂停"] } }, data: { status: "已取消" } })).count) throw new InvalidRecord("这个事项已经结束，请刷新核对")
  await tx.recurringLog.create({ data: { recurringId: id, action: "取消", date: cancel.on, reason: cancel.reason, serviceUntil: cancel.serviceUntil || null } })
  await settleNotices(tx, "周期事项", id)
  return tx.expense.count({ where: { recurringId: id, status: "待确认", deleted: false } })
}
