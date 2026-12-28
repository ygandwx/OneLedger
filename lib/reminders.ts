import type { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { accountCurrency } from "@/lib/account-currencies"
import { todayLocal } from "@/lib/calendar"
import { convertMinor } from "@/lib/money"
import { activeChannels, deliver } from "@/lib/notify-channels"
import { lookupRate } from "@/lib/rates"
import { dueEvents, type DueEvent } from "@/lib/due-items"
import { dueLabel, followingDue } from "@/lib/recurrence-dates"

function describe(event: DueEvent) {
  return `${event.date}（${dueLabel(event.daysBefore)}）${event.entity} · ${event.title}`
}

async function saveReminders(tx: Prisma.TransactionClient, today: string, events: DueEvent[]) {
  if (!events.length) return
  const now = new Date()
  // A daily overdue notice supersedes the earlier ones, so each item counts as one unread notice.
  for (const e of events) if (e.daysBefore < 0) await tx.notification.updateMany({
    where: { itemType: e.kind, itemId: e.id, dueDate: e.date, channel: "站内", read: false, daysBefore: { gt: e.daysBefore } }, data: { read: true } })
  const notices = events.map(event => {
    const key = { itemType: event.kind, itemId: event.id, dueDate: event.date, daysBefore: event.daysBefore, channel: "站内" }
    return tx.notification.upsert({ where: { itemType_itemId_dueDate_daysBefore_channel: key },
      create: { ...key, message: describe(event), sentAt: now }, update: {} })
  })
  const heading = `OneLedger · ${today}\n共 ${events.length} 项提醒\n`
  for (const { id: channel } of await activeChannels(tx)) {
    // Telegram refuses longer messages.
    const limit = channel === "Telegram" ? 4000 : 100000
    let message = heading
    for (const e of events) {
      const line = describe(e) + "\n"
      if (message.length + line.length > limit) {
        message += "完整列表请查看站内通知。"
        break
      }
      message += line
    }
    const key = { itemType: "每日汇总", itemId: today, dueDate: today, daysBefore: 0, channel }
    notices.push(tx.notification.upsert({ where: { itemType_itemId_dueDate_daysBefore_channel: key },
      create: { ...key, message, sentAt: null }, update: {} }))
  }
  await Promise.all(notices)
}

/** One channel failing does not hold up the other. What was not sent is tried again on the next run. */
async function deliverBatches() {
  const problems: string[] = []
  for (const channel of await activeChannels()) {
    const batches = await db.notification.findMany({ where: { channel: channel.id, sentAt: null }, orderBy: { dueDate: "asc" } })
    try {
      for (const batch of batches) {
        await deliver(channel, `OneLedger 提醒 · ${batch.dueDate}`, batch.message)
        await db.notification.update({ where: { id: batch.id }, data: { sentAt: new Date() } })
      }
    } catch (error) { problems.push(channel.id + "：" + (error instanceof Error ? error.message : "发送失败")) }
  }
  if (problems.length) throw Error(problems.join("；"))
}

async function generateDue(today: string) {
  const items = await db.recurringItem.findMany({ where: { autoGenerate: true, status: "有效", nextDue: { lte: today } },
    include: { entity: true, card: true, account: true } })
  for (const item of items) {
    let due: string | null = item.nextDue
    while (due && due <= today) {
      const current: string = due
      const next: string | null = followingDue(current, item.frequency, item.intervalMonths, item.anchorDay)
      const currency = item.currency || item.entity.currency
      const booked = item.card ? accountCurrency(item.card, currency) : item.entity.currency
      const amount = item.amount ?? 0n
      const rate = booked === currency ? "1" : await lookupRate(current, currency, booked)
      const updated = await db.$transaction(async tx => {
        const moved = await tx.recurringItem.updateMany({ where: { id: item.id, nextDue: current, autoGenerate: true, status: "有效" },
          data: next ? { nextDue: next } : { status: "已完成" } })
        if (!moved.count) return false
        await tx.expense.upsert({ where: { recurringId_occurrenceDate: { recurringId: item.id, occurrenceDate: current } },
          create: { date: current, recurringId: item.id, occurrenceDate: current, ownerId: item.entityId,
            payerId: item.card?.entityId || item.entityId, cardId: item.cardId, websiteId: item.websiteId || item.account?.websiteId,
            accountId: item.accountId, categoryId: item.type === "订阅" ? "cat-software" : "cat-compliance",
            originalAmount: amount, originalCurrency: currency, bookedAmount: rate ? convertMinor(amount, currency, booked, rate) : 0n,
            bookedCurrency: booked, status: "待确认", notes: rate ? item.title : item.title + " · 缺少汇率，请核对实际入账金额" }, update: {} })
        return true
      })
      if (!updated) break
      due = next
    }
  }
}

async function processDaily(today: string) {
  // Read and persist events together so deleting a tool cannot orphan its first reminder.
  await db.$transaction(async tx => {
    const events = await dueEvents(today, 365, true, tx)
    await saveReminders(tx, today, events)
  }, { timeout: 30000 })
  await generateDue(today)
  await deliverBatches()
}

// The supported deployment has a single app process; concurrent scheduler calls share a run.
let running: Promise<void> | undefined
export function runDaily(today = todayLocal()) {
  if (!running) running = processDaily(today).finally(() => { running = undefined })
  return running
}
