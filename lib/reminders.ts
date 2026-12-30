import { coverStart, endedBefore, expectedOf } from "@/lib/terms"
import { filesToEntry } from "@/lib/term-files"
import type { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { accountCurrency } from "@/lib/account-currencies"
import { RELEASE_NOTICE, endUnrenewed } from "@/lib/business"
import { issueBills, PLAN_END_NOTICE, PLAN_NOTICE } from "@/lib/bill-plans"
import { todayLocal } from "@/lib/calendar"
import { siteProblem, WHMCS_NOTICE } from "@/lib/whmcs"
import { OFFSITE_NOTICE, offsiteProblem } from "@/lib/offsite"
import { convertMinor } from "@/lib/money"
import { activeChannels, deliver, WAITING } from "@/lib/notify-channels"
import { Unconfirmed } from "@/lib/notify-send"
import { defaultTemplate, renderItem, renderSummary } from "@/lib/notify-template"
import { readTemplate } from "@/lib/notify-template-store"
import { clockAt, goesOut, latestPeriod, readCheck, readReports, readRules, topicOf } from "@/lib/notify-settings"
import { queueReport } from "@/lib/notify-reports"
import { lookupRate } from "@/lib/rates"
import { dueEvents, type DueEvent } from "@/lib/due-items"
import { followingDue } from "@/lib/recurrence-dates"

export const SUMMARY = "每日汇总"
async function saveReminders(tx: Prisma.TransactionClient, today: string, events: DueEvent[]) {
  if (!events.length) return
  const now = new Date()
  // A daily overdue notice supersedes the earlier ones, so each item counts as one unread notice.
  for (const e of events) if (e.daysBefore < 0) await tx.notification.updateMany({
    where: { itemType: e.kind, itemId: e.id, dueDate: e.date, channel: "站内", read: false, daysBefore: { gt: e.daysBefore } }, data: { read: true } })
  const keyOf = (event: DueEvent) => ({ itemType: event.kind, itemId: event.id, dueDate: event.date, daysBefore: event.daysBefore, channel: "站内" })
  const fresh = new Set<DueEvent>()
  for (const event of events) if (!await tx.notification.count({ where: keyOf(event) })) fresh.add(event)
  const notices = events.map(event => {
    const key = keyOf(event)
    return tx.notification.upsert({ where: { itemType_itemId_dueDate_daysBefore_channel: key },
      create: { ...key, message: renderItem(defaultTemplate.item, event), sentAt: now }, update: {} })
  })
  const channels = await activeChannels(tx), template = await readTemplate(tx), rules = await readRules(tx)
  for (const { id: channel } of channels) {
    // Checked again on the same day, only what has come up since is sent.
    const before = await tx.notification.count({ where: { itemType: SUMMARY, dueDate: today, channel } })
    const list = events.filter(e => goesOut(rules, e.topic, e.daysBefore, channel) && (!before || fresh.has(e)))
    if (!list.length) continue
    // Telegram refuses longer messages.
    const summary = renderSummary(template, list, today, channel === "Telegram" ? 4000 : 100000)
    const key = { itemType: SUMMARY, itemId: before ? `${today} ${before + 1}` : today, dueDate: today, daysBefore: 0, channel }
    notices.push(tx.notification.upsert({ where: { itemType_itemId_dueDate_daysBefore_channel: key },
      create: { ...key, ...summary, sentAt: null }, update: {} }))
  }
  await Promise.all(notices)
}

/** One channel failing does not hold up the other. What was not sent is tried again on the next run; what may have arrived is left to the user. */
async function sendWaiting(now: Date, held: boolean) {
  const problems: string[] = []
  for (const channel of await activeChannels()) {
    if (held && now.getTime() < (retry.get(channel.id) ?? 0)) continue
    const batches = await db.notification.findMany({ where: { channel: channel.id, ...WAITING }, orderBy: [{ dueDate: "asc" }, { itemId: "asc" }] })
    try {
      for (const batch of batches) {
        // Noted beforehand, so that a restart in the middle does not send it again either.
        await db.notification.update({ where: { id: batch.id }, data: { unsureAt: new Date() } })
        try { await deliver(channel, batch.subject || `OneLedger 提醒 · ${batch.dueDate}`, batch.message) } catch (error) {
          if (!(error instanceof Unconfirmed)) {
            await db.notification.update({ where: { id: batch.id }, data: { unsureAt: null } })
            throw error
          }
          throw Error(error.message + "。这条不会自动重发，如果没有收到，请在「通知设置」的发送记录里重发")
        }
        await db.notification.update({ where: { id: batch.id }, data: { sentAt: new Date(), unsureAt: null } })
      }
      retry.delete(channel.id)
    } catch (error) {
      retry.set(channel.id, now.getTime() + PAUSE)
      problems.push(channel.id + "：" + (error instanceof Error ? error.message : "发送失败"))
    }
  }
  if (problems.length) throw Error(problems.join("；"))
}

// The pages and the timer are bundled apart, so what they share is kept globally. The supported deployment has a single app process.
const shared = globalThis as typeof globalThis & { ledgerDaily?: Promise<void>; ledgerSending?: Promise<void>; ledgerRetry?: Map<string, number> }
/** When each channel, and each step of the timer, is tried again after a failure. */
const retry = shared.ledgerRetry ??= new Map<string, number>(), PAUSE = 30 * 60000
/** What the user found out about a message that may not have arrived: it did, or it is to be sent again. */
export async function settleUnsure(id: string, arrived: boolean) {
  const row = await db.notification.findUnique({ where: { id } })
  if (!row?.unsureAt) throw Error("这条消息已经处理过了，请刷新页面")
  if (!arrived && !(await activeChannels()).some(c => c.id === row.channel)) throw Error(`${row.channel}还没有启用，请先完成设置再重发`)
  await db.notification.updateMany({ where: { id, unsureAt: row.unsureAt }, data: arrived ? { sentAt: row.unsureAt, unsureAt: null } : { unsureAt: null } })
  if (!arrived) await deliverBatches()
}

/** One at a time, so that nothing is sent twice. `held` leaves out the channels that failed within the last half an hour. */
export function deliverBatches(now = new Date(), held = false) {
  const run = (shared.ledgerSending ?? Promise.resolve()).then(() => sendWaiting(now, held))
  shared.ledgerSending = run.catch(() => {})
  return run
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
        const made = await tx.expense.upsert({ where: { recurringId_occurrenceDate: { recurringId: item.id, occurrenceDate: current } },
          create: { date: current, recurringId: item.id, occurrenceDate: current, ownerId: item.entityId,
            payerId: item.card?.entityId || item.entityId, cardId: item.cardId, websiteId: item.websiteId || item.account?.websiteId,
            accountId: item.accountId, categoryId: item.type === "订阅" ? "cat-software" : "cat-compliance",
            originalAmount: amount, originalCurrency: currency, bookedAmount: rate ? convertMinor(amount, currency, booked, rate) : 0n,
            bookedCurrency: booked, status: "待确认", notes: rate ? item.title : item.title + " · 缺少汇率，请核对实际入账金额" }, update: {} })
        await filesToEntry(tx, { recurringId: item.id, due: current }, made.id)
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
    for (const bill of issued) events.push({ topic: topicOf(PLAN_NOTICE), kind: PLAN_NOTICE, id: bill.id, date: today, daysBefore: 0, entity: bill.entity, href: "/bills?open=" + bill.id,
      title: `${bill.otherName} · 账单 ${bill.number} 已生成，请发给客户，付款日 ${bill.dueOn}` })
    for (const plan of ended) events.push({ topic: topicOf(PLAN_END_NOTICE), kind: PLAN_END_NOTICE, id: plan.id, date: today, daysBefore: 0, entity: plan.entity, href: "/bills?view=plans&plan=" + plan.id,
      title: `${plan.otherName} · 循环账单到期结束，不再生成新账单。续签时更新合同到期日，会自动继续` })
    for (const lease of released) events.push({ topic: topicOf(RELEASE_NOTICE), kind: RELEASE_NOTICE, id: lease.id, date: today, daysBefore: 0, entity: lease.entity, href: "/leases?open=" + lease.id,
      title: `${lease.title} · 到期未续费，已自动退租` })
    const problem = offsiteProblem(await tx.offsiteBackup.findUnique({ where: { id: 1 } }))
    if (problem) events.push({ topic: topicOf(OFFSITE_NOTICE), kind: OFFSITE_NOTICE, id: "1", date: today, daysBefore: 0, entity: "系统", href: "/settings/offsite", title: problem })
    for (const site of await tx.whmcsSite.findMany({ include: { entity: true } })) {
      const title = siteProblem(site)
      if (title) events.push({ topic: topicOf(WHMCS_NOTICE), kind: WHMCS_NOTICE, id: site.id, date: today, daysBefore: 0, entity: site.entity.name, href: "/whmcs", title })
    }
    await saveReminders(tx, today, events)
    await tx.preference.upsert({ where: { id: 1 }, create: { id: 1, notifyCheckedOn: today }, update: { notifyCheckedOn: today } })
  }, { timeout: 30000 })
  await generateDue(today)
}

/** Concurrent calls share a run. */
const prepareDaily = (today: string) => shared.ledgerDaily ??= processDaily(today).finally(() => { shared.ledgerDaily = undefined })
export async function runDaily(today = todayLocal()) {
  await prepareDaily(today)
  await deliverBatches()
}

/** Queues the reports whose time has come. One missed while the server was off is made up for, the latest only. */
async function queueReports(now: Date) {
  const clock = clockAt(now)
  for (const plan of await readReports()) {
    const period = latestPeriod(plan.kind, plan.day, plan.time, clock)
    if (plan.enabled && period.start > plan.lastPeriod) await queueReport(plan, period, clock.today, "", tx => tx.notifyReport.update({ where: { id: plan.kind }, data: { lastPeriod: period.start } }))
  }
}

/** Runs every minute. What fails waits half an hour, without holding up the rest. */
export async function notifyTick(now = new Date()) {
  const problems: string[] = [], failed = (error: unknown) => problems.push(error instanceof Error ? error.message : "未知错误")
  const step = async (name: string, work: () => Promise<unknown>) => {
    if (now.getTime() < (retry.get(name) ?? 0)) return
    try { await work(); retry.delete(name) } catch (error) { retry.set(name, now.getTime() + PAUSE); failed(error) }
  }
  await step("每天的检查", async () => {
    const { today, time } = clockAt(now), check = await readCheck()
    if (check.checkedOn < today && time >= check.time) await prepareDaily(today)
  })
  await step("定期报告", () => queueReports(now))
  if (await db.notification.count({ where: { channel: { not: "站内" }, ...WAITING } })) await deliverBatches(now, true).catch(failed)
  if (problems.length) throw Error(problems.join("；"))
}
