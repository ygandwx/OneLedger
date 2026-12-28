import type { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { addDays, dateInMonth } from "@/lib/calendar"
import { CONTRACT_NOTICE, LEASE_NOTICE, leaseTitle } from "@/lib/business"
import { BILL_NOTICE } from "@/lib/bills"
import { CERTIFICATE_NOTICE, DOMAIN_NOTICE } from "@/lib/domains"
import { accountName } from "@/lib/payment"
import { costs } from "@/lib/recurring-lifecycle"
import { closedCardStatuses } from "@/lib/records"
import { readRules, topicOf } from "@/lib/notify-settings"
import { endedBefore } from "@/lib/terms"
import { daysBetween, followingDue, isCompanyItem, itemPage, repaymentDates } from "@/lib/recurrence-dates"

export type DueEvent = { topic: string; kind: string; id: string; date: string; title: string; entity: string; entityId?: string; daysBefore: number; href: string; awaitingFinish?: { next: string | null; costs: boolean }; handle?: boolean; label?: string }
/** What is due. For reminders, only what is to be told today: on the due day, and once for every number of days ahead. One that was missed, because the record is new or the server was off, is made up for. */
export async function dueEvents(today: string, horizon: number, forReminder = false, reader: Prisma.TransactionClient = db): Promise<DueEvent[]> {
  const end = addDays(today, horizon)
  const [items, cards, files, leases, contracts, domains, certificates, bills] = await Promise.all([
    reader.recurringItem.findMany({ where: { status: "有效", nextDue: { lte: end } }, include: { entity: true, contract: true } }),
    reader.card.findMany({ where: { OR: [{ archived: false, status: { notIn: closedCardStatuses } }, { finalPaymentDue: { gte: today, lte: end } }] }, include: { entity: true, bank: true } }),
    reader.storedFile.findMany({ where: { archived: false, status: "有效", renewalOfId: null, expiresOn: { lte: end } }, include: { entity: true } }),
    reader.lease.findMany({ where: { status: "租用中", expiresOn: { lte: end } }, include: { entity: true, customer: true, uses: { where: { releasedOn: null }, include: { resource: true } } } }),
    reader.contract.findMany({ where: { archived: false, status: "有效", expiresOn: { lte: end } }, include: { entity: true } }),
    reader.domain.findMany({ where: { archived: false, expiresOn: { lte: end } }, include: { entity: true } }),
    reader.certificate.findMany({ where: { domain: { archived: false }, expiresOn: { lte: end } }, include: { domain: { include: { entity: true } } } }),
    reader.bill.findMany({ where: { status: "未付", dueOn: { lte: end } }, include: { entity: true } }),
  ])
  const rules = forReminder ? await readRules(reader) : null, told = new Map<string, number>()
  if (forReminder) for (const n of await reader.notification.findMany({ where: { channel: "站内", dueDate: { gt: today } }, select: { itemType: true, itemId: true, dueDate: true, daysBefore: true } })) {
    const key = [n.itemType, n.itemId, n.dueDate].join("/")
    if (n.daysBefore > daysBetween(today, n.dueDate)) told.set(key, Math.min(told.get(key) ?? n.daysBefore, n.daysBefore))
  }
  type Owner = { id: string; name: string }
  const result: DueEvent[] = []
  function push(kind: string, id: string, date: string, title: string, { name: entity, id: entityId }: Owner, href: string, leads = [7, 1], handle = false, more: { label?: string; type?: string } = {}) {
    if (date < today || date > end) return
    const daysBefore = daysBetween(today, date), { type, ...shown } = more, topic = topicOf(kind, type)
    if (rules && daysBefore) {
      const days = rules[topic]?.days ? rules[topic].days.split(",").map(Number) : leads, lead = Math.min(...days.filter(d => d >= daysBefore))
      if (lead === Infinity || (told.get([kind, id, date].join("/")) ?? Infinity) <= lead) return
    }
    result.push({ topic, kind, id, date, title, entity, entityId, href, daysBefore, ...(handle && { handle }), ...shown })
  }
  // Cards and documents stay listed, and are announced daily, until someone says what happened to them.
  function pushExpiry(kind: string, id: string, date: string, title: string, { name: entity, id: entityId }: Owner, href: string, leads?: number[]) {
    if (date < today) result.push({ topic: topicOf(kind), kind, id, date, title, entity, entityId, href, daysBefore: daysBetween(today, date), handle: true })
    else push(kind, id, date, title, { name: entity, id: entityId }, href, leads, true)
  }
  for (const item of items) {
    const leads = item.reminderDays.split(",").map(Number), href = itemPage(item.type) + "?open=" + item.id, label = isCompanyItem(item.type) ? { label: "合规事项" } : {}
    // Only the outstanding next occurrence is actionable until it has been processed.
    let date: string | null = item.nextDue
    // A reminder-only item stays listed, and is announced daily, until its occurrence is finished.
    if (!item.autoGenerate && date <= today && !endedBefore(item, date)) {
      result.push({ topic: topicOf("周期事项", item.type), kind: "周期事项", id: item.id, date, title: item.title, entity: item.entity.name, entityId: item.entityId, href,
        daysBefore: daysBetween(today, date), awaitingFinish: { next: followingDue(date, item.frequency, item.intervalMonths, item.anchorDay), costs: costs(item) }, ...label })
      date = followingDue(date, item.frequency, item.intervalMonths, item.anchorDay)
    }
    // Catch-up for auto-generated items runs separately; project dates inside the displayed horizon.
    while (date && date <= end && !endedBefore(item, date)) {
      push("周期事项", item.id, date, item.title, item.entity, href, leads, false, { ...label, type: item.type })
      date = followingDue(date, item.frequency, item.intervalMonths, item.anchorDay)
    }
  }
  for (const card of cards) {
    if (card.archived || closedCardStatuses.includes(card.status)) {
      if (card.finalPaymentDue) push("信用卡还款", card.id, card.finalPaymentDue, accountName(card) + " · 最后一期还款", card.entity, "/records?tab=cards&edit=" + card.id)
      continue
    }
    if (card.type === "信用卡" && card.paymentDay) {
      for (const date of repaymentDates(today, end, card.statementDay, card.paymentDay)) {
        push("信用卡还款", card.id, date, accountName(card) + " · 还款", card.entity, "/records?tab=cards&edit=" + card.id)
      }
    }
    if (card.type === "信用卡" && card.annualFeeDate) {
      const [firstYear, m, d] = card.annualFeeDate.split("-").map(Number)
      for (let y = Math.max(Number(today.slice(0,4)), firstYear); y <= Number(end.slice(0,4)); y++)
        push("年费", card.id, dateInMonth(y, m, d), accountName(card) + " · 年费", card.entity, "/records?tab=cards&edit=" + card.id)
    }
    if (card.expiresOn) pushExpiry("卡片到期", card.id, card.expiresOn, accountName(card) + " · 到期", card.entity, "/records?tab=cards&handle=" + card.id)
  }
  for (const file of files) if (file.expiresOn)
    pushExpiry("文件到期", file.id, file.expiresOn, file.title + " · 到期", file.entity, "/files?manage=" + file.id, file.reminderDays.split(",").map(Number))
  for (const lease of leases)
    pushExpiry(LEASE_NOTICE, lease.id, lease.expiresOn, leaseTitle(lease) + " · 租用到期", lease.entity, "/leases?open=" + lease.id, lease.reminderDays.split(",").map(Number))
  for (const contract of contracts) if (contract.expiresOn)
    pushExpiry(CONTRACT_NOTICE, contract.id, contract.expiresOn, contract.title + " · 到期", contract.entity, "/contracts?open=" + contract.id, contract.reminderDays.split(",").map(Number))
  for (const domain of domains) if (domain.expiresOn)
    pushExpiry(DOMAIN_NOTICE, domain.id, domain.expiresOn, domain.name + " · 域名到期", domain.entity, "/domains?open=" + domain.id, domain.reminderDays.split(",").map(Number))
  for (const bill of bills) if (bill.dueOn)
    pushExpiry(BILL_NOTICE, bill.id, bill.dueOn, `${bill.otherName} · ${bill.type} ${bill.number} 待收款`, bill.entity, "/bills?open=" + bill.id, bill.reminderDays.split(",").map(Number))
  // Most certificates renew by themselves about a month ahead, so a date this close means that did not happen.
  for (const { id, host, expiresOn, domain } of certificates) if (expiresOn)
    pushExpiry(CERTIFICATE_NOTICE, id, expiresOn, host + " · 证书到期", domain.entity, "/domains?open=" + domain.id, [14, 7, 3, 1])
  return result.sort((a,b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title, "zh"))
}
