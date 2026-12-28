import type { NotifyReport, Prisma } from "@prisma/client"
import { BILL_NOTICE } from "@/lib/bills"
import { PLAN_END_NOTICE, PLAN_NOTICE } from "@/lib/bill-plans"
import { CONTRACT_NOTICE, LEASE_NOTICE, RELEASE_NOTICE } from "@/lib/business"
import { addDays, dateInMonth } from "@/lib/calendar"
import { db } from "@/lib/db"
import { CERTIFICATE_NOTICE, DOMAIN_NOTICE } from "@/lib/domains"
import { ledgerDate } from "@/lib/expense-date"
import { InvalidRecord } from "@/lib/invalid-record"
import { OFFSITE_NOTICE } from "@/lib/offsite"
import { WHMCS_NOTICE } from "@/lib/whmcs"

/** What can be announced, as listed in the settings. `kinds` are the notices and `types` the repeating items each covers. */
export const TOPICS = [
  { id: "年报和年审", group: "公司合规", hint: "年报、周年申报、商业登记证、确认声明等", types: ["年报", "年审"] },
  { id: "税务申报", group: "公司合规", hint: "公司税、联邦申报、季度报税等", types: ["税务申报"] },
  { id: "代理、地址和秘书续费", group: "公司合规", hint: "注册代理、注册地址、公司秘书", types: ["地址续费", "秘书费"] },
  { id: "会员年费", group: "公司合规", hint: "ARIN、APNIC、RIPE NCC 等", types: ["会员年费"] },
  { id: "周期事项", group: "收入和支出", hint: "订阅和按月合同等商业收支", kinds: ["周期事项"] },
  { id: "信用卡还款和年费", group: "收入和支出", hint: "", kinds: ["信用卡还款", "年费"], ends: true },
  { id: "客户账单", group: "收入和支出", hint: "待收款，循环账单生成和结束", kinds: [BILL_NOTICE, PLAN_NOTICE, PLAN_END_NOTICE] },
  { id: "租用服务", group: "客户和合同", hint: "租用到期和自动退租", kinds: [LEASE_NOTICE, RELEASE_NOTICE] },
  { id: "合同到期", group: "客户和合同", hint: "", kinds: [CONTRACT_NOTICE] },
  { id: "文件和证照到期", group: "证件和资产", hint: "", kinds: ["文件到期"] },
  { id: "卡片到期", group: "证件和资产", hint: "", kinds: ["卡片到期"] },
  { id: "域名和证书", group: "证件和资产", hint: "", kinds: [DOMAIN_NOTICE, CERTIFICATE_NOTICE] },
  { id: "系统异常", group: "系统", hint: "WHMCS 同步或异地备份失败", kinds: [WHMCS_NOTICE, OFFSITE_NOTICE], ends: true, undated: true },
] as { id: string; group: string; hint: string; kinds?: string[]; types?: string[]; /** Never overdue. */ ends?: boolean; /** Told on the day itself. */ undated?: boolean }[]
export const topicOf = (kind: string, type = "") => (TOPICS.find(t => t.types?.includes(type)) ?? TOPICS.find(t => t.kinds?.includes(kind)))?.id ?? ""

export const OVERDUE = ["每天", "每周", "不再提醒"] as const
export type Rule = { telegram: boolean; mail: boolean; days: string; overdue: string }
export type Rules = Record<string, Rule>
const PLAIN: Rule = { telegram: true, mail: true, days: "", overdue: "每天" }
export async function readRules(reader: Prisma.TransactionClient = db): Promise<Rules> {
  const saved = new Map((await reader.notifyRule.findMany()).map(({ id, ...rule }) => [id, rule]))
  return Object.fromEntries(TOPICS.map(t => [t.id, saved.get(t.id) ?? PLAIN]))
}
/** Whether a reminder goes out through a channel today. Within the ledger everything is always kept. */
export function goesOut(rules: Rules, topic: string, daysBefore: number, channel: "Telegram" | "邮件") {
  const rule = rules[topic] ?? PLAIN
  if (!(channel === "Telegram" ? rule.telegram : rule.mail)) return false
  return daysBefore >= 0 || rule.overdue === "每天" || (rule.overdue === "每周" && (-daysBefore - 1) % 7 === 0)
}

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/
/** Until a time is chosen, the one in .env applies when it is a time of day. */
function envTime() {
  const daily = /^(\d{1,2}) (\d{1,2}) \* \* \*$/.exec((process.env.REMINDER_CRON || "").trim()), time = daily ? `${daily[2].padStart(2, "0")}:${daily[1].padStart(2, "0")}` : ""
  return CLOCK.test(time) ? time : "09:00"
}
export async function readCheck(reader: Prisma.TransactionClient = db) {
  const saved = await reader.preference.findUnique({ where: { id: 1 } })
  return { time: saved?.notifyTime ?? envTime(), checkedOn: saved?.notifyCheckedOn ?? "" }
}
/** The day and the time of day in the ledger's time zone. */
export function clockAt(now: Date) {
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: process.env.TZ || "Asia/Shanghai", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(now)
  return { today: ledgerDate(now), time }
}

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim()
function timeIn(form: FormData, name: string) {
  const time = text(form, name)
  if (!CLOCK.test(time)) throw new InvalidRecord("请填写发送时间")
  return time
}
export async function saveRules(form: FormData) {
  const time = timeIn(form, "time")
  const next = TOPICS.map(t => {
    const days = [...new Set(text(form, "days:" + t.id).split(/[\s,，、]+/).filter(Boolean))], overdue = text(form, "overdue:" + t.id) || PLAIN.overdue
    if (days.length > 12 || days.some(day => !/^\d{1,3}$/.test(day) || Number(day) < 1 || Number(day) > 365)) throw new InvalidRecord(`「${t.id}」的提前天数须为 1 至 365 的整数，用逗号分隔`)
    if (!OVERDUE.some(o => o === overdue)) throw new InvalidRecord("请选择逾期后的提醒方式")
    return { id: t.id, telegram: form.get("telegram:" + t.id) === "on", mail: form.get("mail:" + t.id) === "on", days: days.map(Number).sort((a, b) => b - a).join(","), overdue }
  })
  await db.$transaction(async tx => {
    const old = await readRules(tx)
    await tx.preference.upsert({ where: { id: 1 }, create: { id: 1, notifyTime: time }, update: { notifyTime: time } })
    for (const { id, ...rule } of next) if ((Object.keys(rule) as (keyof Rule)[]).some(key => rule[key] !== old[id][key]))
      await tx.notifyRule.upsert({ where: { id }, create: { id, ...rule }, update: rule })
  })
}

/** What a report can hold, in the order it is written. */
export const PARTS = { 收支合计: "按币种列出收入、支出和净额", 各主体收支: "每家公司和个人分别列出", 逾期未处理: "到今天还没有处理的事项", 接下来到期: "租用、合同、账单、周期事项等", 公司合规: "已完成、逾期和接下来的合规事项", 租用变动: "新租、续费和退租", 待核对: "待入账的收款、未付账单和待确认支出" } as const
export type Part = keyof typeof PARTS
/** `ahead` is how far a report looks for what comes next, and `filings` how far for filings, which take longer to prepare. */
export const REPORTS = {
  日报: { covers: "前一天", ahead: 3, filings: 30, parts: ["收支合计", "逾期未处理", "接下来到期", "公司合规"] },
  周报: { covers: "上一周（周一至周日）", ahead: 7, filings: 60, parts: Object.keys(PARTS) },
  月报: { covers: "上个月", ahead: 31, filings: 90, parts: Object.keys(PARTS) },
  季报: { covers: "上个季度", ahead: 31, filings: 180, parts: ["收支合计", "各主体收支", "公司合规", "待核对"] },
  年报: { covers: "上一年", ahead: 31, filings: 365, parts: ["收支合计", "各主体收支", "公司合规", "待核对"] },
} as const
export type ReportKind = keyof typeof REPORTS
export const REPORT_KINDS = Object.keys(REPORTS) as ReportKind[]
export const isReport = (kind: string): kind is ReportKind => Object.hasOwn(REPORTS, kind)
export type ReportPlan = Omit<NotifyReport, "id" | "parts"> & { kind: ReportKind; parts: Part[] }

export async function readReports(reader: Prisma.TransactionClient = db): Promise<ReportPlan[]> {
  const saved = new Map((await reader.notifyReport.findMany()).map(r => [r.id, r]))
  return REPORT_KINDS.map(kind => {
    const { id: _, parts, ...plan } = saved.get(kind) ?? { id: kind, enabled: false, day: 1, time: "09:00", telegram: true, mail: true, parts: REPORTS[kind].parts.join(","), lastPeriod: "" }
    return { kind, ...plan, parts: (Object.keys(PARTS) as Part[]).filter(p => parts.split(",").includes(p)) }
  })
}

export type Period = { start: string; end: string }
const weekday = (date: string) => new Date(date + "T00:00:00Z").getUTCDay() || 7
/** The last whole period a report was due for by now. `day` is a weekday, or a day in the first month after the period. */
export function latestPeriod(kind: ReportKind, day: number, time: string, now: { today: string; time: string }): Period {
  const passed = (due: string) => due < now.today || (due === now.today && now.time >= time)
  if (kind === "日报") { const date = addDays(now.today, passed(now.today) ? -1 : -2); return { start: date, end: date } }
  if (kind === "周报") {
    let due = addDays(now.today, -((weekday(now.today) - day + 7) % 7))
    if (!passed(due)) due = addDays(due, -7)
    const monday = addDays(due, 1 - weekday(due))
    return { start: addDays(monday, -7), end: addDays(monday, -1) }
  }
  const [year, month] = now.today.split("-").map(Number), months = kind === "月报" ? 1 : kind === "季报" ? 3 : 12
  let first = Math.floor((month - 1) / months) * months + 1
  if (!passed(dateInMonth(year, first, day))) first -= months
  return { start: dateInMonth(year, first - months, 1), end: dateInMonth(year, first - 1, 31) }
}

export async function saveReports(form: FormData, now = new Date()) {
  const next = REPORT_KINDS.map(kind => {
    const day = kind === "日报" ? 1 : Number(text(form, "day:" + kind)), parts = Object.keys(PARTS).filter(p => form.getAll("parts:" + kind).includes(p)), enabled = form.get("on:" + kind) === "on"
    const telegram = form.get("telegram:" + kind) === "on", mail = form.get("mail:" + kind) === "on"
    if (!Number.isInteger(day) || day < 1 || day > (kind === "周报" ? 7 : 28)) throw new InvalidRecord(`请选择${kind}的发送日`)
    if (enabled && !parts.length) throw new InvalidRecord(`请至少选择一项${kind}内容`)
    if (enabled && !telegram && !mail) throw new InvalidRecord(`请选择${kind}发到哪里`)
    return { kind, enabled, day, time: timeIn(form, "time:" + kind), telegram, mail, parts: parts.join(",") }
  })
  await db.$transaction(async tx => {
    const old = await readReports(tx)
    for (const { kind, ...plan } of next) {
      const before = old.find(o => o.kind === kind)!, moved = plan.enabled && (!before.enabled || before.day !== plan.day || before.time !== plan.time)
      if (!moved && plan.enabled === before.enabled && plan.day === before.day && plan.time === before.time && plan.telegram === before.telegram && plan.mail === before.mail && plan.parts === before.parts.join(",")) continue
      // A report starts with the next time it is due, not with one that has already gone by.
      const start = moved ? latestPeriod(kind, plan.day, plan.time, clockAt(now)).start : "", lastPeriod = start > before.lastPeriod ? start : before.lastPeriod
      await tx.notifyReport.upsert({ where: { id: kind }, create: { id: kind, ...plan, lastPeriod }, update: { ...plan, lastPeriod } })
    }
  })
}
