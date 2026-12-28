import type { Prisma } from "@prisma/client"
import { leaseTitle } from "@/lib/business"
import { todayLocal } from "@/lib/calendar"
import { db } from "@/lib/db"
import { dueEvents, type DueEvent } from "@/lib/due-items"
import { formatMoney } from "@/lib/money"
import { activeChannels } from "@/lib/notify-channels"
import { defaultTemplate, renderItem } from "@/lib/notify-template"
import { type Part, type Period, readReports, REPORTS, type ReportKind, type ReportPlan, TOPICS } from "@/lib/notify-settings"
import { readBaseCurrency } from "@/lib/rate-series"
import { getReport, reportOptions } from "@/lib/reports"
import { OPEN_STATES } from "@/lib/whmcs-terms"

const FILINGS = new Set(TOPICS.filter(t => t.types).map(t => t.id))
const line = (event: DueEvent) => renderItem(defaultTemplate.item, event)

/** Writes a report about a period, with what is open and what comes next as of today. */
export async function writeReport(kind: ReportKind, parts: Part[], { start, end }: Period, today = todayLocal()) {
  const { ahead, filings } = REPORTS[kind], has = (part: Part) => parts.includes(part), sections: [string, string[]][] = []
  const money = (range: { currency?: string } = {}) => getReport(reportOptions({ period: "自定义", start, end, split: "1", ...range }))
  type Sum = { currency: string; income: bigint; expense: bigint }
  const sums = (s: Sum) => { const net = s.income - s.expense; return `${s.currency} 收入 ${formatMoney(s.income, s.currency)}，支出 ${formatMoney(s.expense, s.currency)}，净额 ${net < 0n ? "-" : ""}${formatMoney(net < 0n ? -net : net, s.currency)}` }
  const add = (all: Map<string, Sum>, key: string, t: Sum) => { const old = all.get(key); all.set(key, { currency: t.currency, income: (old?.income ?? 0n) + t.income, expense: (old?.expense ?? 0n) + t.expense }) }

  if (has("收支合计") || has("各主体收支")) {
    const { totals } = await money(), byCurrency = new Map<string, Sum>(), bySubject = new Map<string, Sum[]>()
    for (const t of totals) { add(byCurrency, t.currency, t); bySubject.set(t.label, [...bySubject.get(t.label) ?? [], t]) }
    if (has("收支合计")) {
      const lines = [...byCurrency.values()].sort((a, b) => a.currency.localeCompare(b.currency)).map(sums), base = await readBaseCurrency()
      if (byCurrency.size > 1 || (byCurrency.size && !byCurrency.has(base))) {
        const all = await money({ currency: base }), sum = new Map<string, Sum>()
        for (const t of all.totals) add(sum, base, t)
        lines.push(all.missing.length ? `有 ${all.missing.length} 笔缺少汇率，没有折合成 ${base}` : "全部折合 " + sums(sum.get(base) ?? { currency: base, income: 0n, expense: 0n }))
      }
      sections.push(["收支合计", lines.length ? lines : ["没有收支记录"]])
    }
    if (has("各主体收支")) sections.push(["各主体收支", [...bySubject].sort(([a], [b]) => a.localeCompare(b, "zh")).flatMap(([name, list]) => list.length === 1 ? [`${name}：${sums(list[0])}`] : [name + "：", ...list.map(s => "  " + sums(s))])])
  }

  const events = has("逾期未处理") || has("接下来到期") || has("公司合规") ? await dueEvents(today, Math.max(ahead, filings)) : []
  // Filings have a section of their own when it is chosen, and are then left out of the others.
  const filing = events.filter(e => FILINGS.has(e.topic)), rest = has("公司合规") ? events.filter(e => !FILINGS.has(e.topic)) : events
  if (has("逾期未处理")) sections.push(["逾期未处理", rest.filter(e => e.daysBefore < 0).map(line)])
  if (has("接下来到期")) sections.push([`今天起 ${ahead} 天内到期`, rest.filter(e => e.daysBefore >= 0 && e.daysBefore <= ahead).map(line)])
  if (has("公司合规")) {
    const done = await db.recurringLog.findMany({ where: { action: "完成", date: { gte: start, lte: end }, recurring: { type: { in: TOPICS.flatMap(t => t.types ?? []) } } }, include: { recurring: { include: { entity: true } } }, orderBy: { date: "asc" } })
    sections.push(["公司合规", [...done.map(l => `已完成 ${l.date} ${l.recurring.entity.name} · ${l.recurring.title}${l.occurrence ? `（${l.occurrence} 这一期）` : ""}`), ...filing.filter(e => e.daysBefore <= filings).map(line),
      ...(filing.some(e => e.daysBefore <= filings) ? [] : [`今天起 ${filings} 天内没有到期的合规事项`])]])
  }
  if (has("租用变动")) {
    const logs = await db.leaseLog.findMany({ where: { date: { gte: start, lte: end }, action: { in: ["开通", "续费", "退租", "自动退租", "恢复"] } }, include: { lease: { include: { entity: true, customer: true, uses: { include: { resource: true } } } } }, orderBy: [{ date: "asc" }, { createdAt: "asc" }] })
    sections.push(["租用变动", logs.map(({ lease, ...l }) => `${l.date} ${l.action} ${lease.entity.name} · ${leaseTitle({ ...lease, uses: lease.uses.filter(u => lease.status !== "租用中" || !u.releasedOn) })}${l.expiresOn ? `，至 ${l.expiresOn}` : ""}${l.amount !== null && l.currency ? `，${formatMoney(l.amount, l.currency)} ${l.currency}` : ""}`)])
  }
  if (has("待核对")) {
    const [received, unpaid, unsure, rows] = await Promise.all([db.whmcsPayment.count({ where: { state: "待入账" } }), db.whmcsInvoice.count({ where: { gone: false, status: { in: OPEN_STATES } } }), db.expense.count({ where: { deleted: false, status: "待确认" } }), db.bill.count({ where: { status: "未付" } })])
    sections.push(["待核对", ([["WHMCS 待入账的收付款", received, "笔"], ["WHMCS 未付账单", unpaid, "份"], ["未付的客户账单", rows, "份"], ["待确认的收支", unsure, "笔"]] as const).filter(([, n]) => n).map(([name, n, unit]) => `${name} ${n} ${unit}`)])
  }
  const title = `OneLedger ${kind} · ${start === end ? start : `${start} 至 ${end}`}`
  return { subject: title, message: [title, ...sections.map(([name, lines]) => [`【${name}】`, ...(lines.length ? lines : ["没有"])].join("\n"))].join("\n\n") }
}

/** Cuts a text between lines, since Telegram refuses longer messages. */
export function splitText(text: string, limit: number) {
  const parts = [""]
  for (const whole of text.split("\n")) for (let rest = whole, first = true; first || rest; first = false) {
    const piece = rest.slice(0, limit), last = parts.length - 1, joined = parts[last] ? parts[last] + "\n" + piece : piece
    rest = rest.slice(limit)
    if (joined.length <= limit) parts[last] = joined; else parts.push(piece)
  }
  return parts.map(part => part.trim()).filter(Boolean)
}

/** Puts a report among what is to be sent. `mark` tells one sent by hand from the planned one. Returns through how many channels it goes. */
export async function queueReport(plan: ReportPlan, period: Period, today: string, mark = "", done?: (tx: Prisma.TransactionClient) => Promise<unknown>) {
  const channels = (await activeChannels()).filter(c => c.id === "Telegram" ? plan.telegram : plan.mail)
  const text = channels.length ? await writeReport(plan.kind, plan.parts, period, today) : null
  await db.$transaction(async tx => {
    for (const { id: channel } of text ? channels : []) for (const [i, message] of splitText(text!.message, channel === "Telegram" ? 4000 : 100000).entries()) {
      const key = { itemType: plan.kind, itemId: `${period.start}${mark} ${String(i + 1).padStart(3, "0")}`, dueDate: today, daysBefore: 0, channel }
      await tx.notification.upsert({ where: { itemType_itemId_dueDate_daysBefore_channel: key }, create: { ...key, subject: text!.subject, message, sentAt: null }, update: {} })
    }
    await done?.(tx)
  })
  return channels.length
}

export const reportPlan = async (kind: ReportKind) => (await readReports()).find(r => r.kind === kind)!
