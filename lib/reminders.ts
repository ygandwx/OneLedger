import { coverStart, endedBefore, expectedOf } from "@/lib/terms"
import type { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { accountCurrency } from "@/lib/account-currencies"
import { RELEASE_NOTICE, endUnrenewed } from "@/lib/business"
import { issueBills, PLAN_END_NOTICE, PLAN_NOTICE } from "@/lib/bill-plans"
import { todayLocal } from "@/lib/calendar"
import { siteProblem, WHMCS_NOTICE } from "@/lib/whmcs"
import { OFFSITE_NOTICE, offsiteProblem } from "@/lib/offsite"
import { convertMinor } from "@/lib/money"
import { activeChannels, deliver } from "@/lib/notify-channels"
import { defaultTemplate, renderItem, renderSummary } from "@/lib/notify-template"
import { readTemplate } from "@/lib/notify-template-store"
import { lookupRate } from "@/lib/rates"
import { dueEvents, type DueEvent } from "@/lib/due-items"
import { followingDue } from "@/lib/recurrence-dates"

async function saveReminders(tx: Prisma.TransactionClient, today: string, events: DueEvent[]) {
  if (!events.length) return
  const now = new Date()
  // A daily overdue notice supersedes the earlier ones, so each item counts as one unread notice.
  for (const e of events) if (e.daysBefore < 0) await tx.notification.updateMany({
    where: { itemType: e.kind, itemId: e.id, dueDate: e.date, channel: "站内", read: false, daysBefore: { gt: e.daysBefore } }, data: { read: true } })
  const notices = events.map(event => {
    const key = { itemType: event.kind, itemId: event.id, dueDate: event.date, daysBefore: event.daysBefore, channel: "站内" }
    return tx.notification.upsert({ where: { itemType_itemId_dueDate_daysBefore_channel: key },
      create: { ...key, message: renderItem(defaultTemplate.item, event), sentAt: now }, update: {} })
  })
  const channels = await activeChannels(tx)
  const template = await readTemplate(tx)
  for (const { id: channel } of channels) {
    // Telegram refuses longer messages.
    const summary = renderSummary(template, events, today, channel === "Telegram" ? 4000 : 100000)
    const key = { itemType: "每日汇总", itemId: today, dueDate: today, daysBefore: 0, channel }
    notices.push(tx.notification.upsert({ where: { itemType_itemId_dueDate_daysBefore_channel: key },
      create: { ...key, ...summary, sentAt: null }, update: {} }))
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
        await deliver(channel, batch.subject || `OneLedger 提醒 · ${batch.dueDate}`, batch.message)
        await db.notification.update({ where: { id: batch.id }, data: { sentAt: new Date() } })
      }
    } catch (error) { problems.push(channel.id + "：" + (error instanceof Error ? error.message : "发送失败")) }
  }
  if (problems.length) throw Error(problems.join("；"))
}

async function generateDue(today: string) {
  const items = await db.recurringItem.findMany({ where: { autoGenerate: true, status: "有效", nextDue: { lte: today } },
    include: { entity: true, card: true, account: true, contract: true } })
  for (const item of items) {
    let due: string | null = item.nextDue
    while (due && due <= today && !endedBefore(item, due)) {
      const current: string = due
      const next: string | null = followingDue(current, item.frequency, item.intervalMonths, item.anchorDay)
      const currency = item.currency || item.entity.currency
      const booked = item.card ? accountCurrency(item.card, currency) : item.entity.currency
      const amount = expectedOf(item, { due: current, from: coverStart(item, current), to: null }) ?? 0n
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
    const released = await endUnrenewed(tx, today)
    // First, so that a new bill is already among what is due.
    const { issued, ended } = await issueBills(tx, today)
    const events = await dueEvents(today, 365, true, tx)
    for (const bill of issued) events.push({ kind: PLAN_NOTICE, id: bill.id, date: today, daysBefore: 0, entity: bill.entity, href: "/bills?open=" + bill.id,
      title: `${bill.otherName} · 账单 ${bill.number} 已生成，请发给客户，付款日 ${bill.dueOn}` })
    for (const plan of ended) events.push({ kind: PLAN_END_NOTICE, id: plan.id, date: today, daysBefore: 0, entity: plan.entity, href: "/bills?view=plans&plan=" + plan.id,
      title: `${plan.otherName} · 循环账单到期结束，不再生成新账单。续签时更新合同到期日，会自动继续` })
    for (const lease of released) events.push({ kind: RELEASE_NOTICE, id: lease.id, date: today, daysBefore: 0, entity: lease.entity, href: "/leases?open=" + lease.id,
      title: `${lease.title} · 到期未续费，已自动退租` })
    const problem = offsiteProblem(await tx.offsiteBackup.findUnique({ where: { id: 1 } }))
    if (problem) events.push({ kind: OFFSITE_NOTICE, id: "1", date: today, daysBefore: 0, entity: "系统", href: "/settings#offsite", title: problem })
    for (const site of await tx.whmcsSite.findMany({ include: { entity: true } })) {
      const title = siteProblem(site)
      if (title) events.push({ kind: WHMCS_NOTICE, id: site.id, date: today, daysBefore: 0, entity: site.entity.name, href: "/whmcs", title })
    }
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
