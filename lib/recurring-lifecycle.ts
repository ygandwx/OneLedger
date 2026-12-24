import type { Prisma, RecurringItem } from "@prisma/client"
import { validDate } from "@/lib/calendar"
import { InvalidRecord } from "@/lib/invalid-record"
import { settleNotices } from "@/lib/notices"
import { followingDue } from "@/lib/recurrence-dates"

type Tx = Prisma.TransactionClient
export const ENDED_STATUSES = ["已取消", "已完成"]

/** Moves on to the next occurrence. Returns false when that occurrence was already dealt with, for example by a second click. */
export async function finishItem(tx: Tx, id: string, due: string, today: string) {
  const item = await tx.recurringItem.findUnique({ where: { id } })
  if (item?.status !== "有效" || item.nextDue !== due) return false
  const nextDue = followingDue(due, item.frequency, item.intervalMonths, item.anchorDay)
  const moved = await tx.recurringItem.updateMany({ where: { id, status: "有效", nextDue: due }, data: nextDue ? { nextDue } : { status: "已完成" } })
  if (!moved.count) return false
  await tx.recurringLog.create({ data: { recurringId: id, action: "完成", date: today, occurrence: due } })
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
