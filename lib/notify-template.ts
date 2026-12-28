import { dueLabel } from "./recurrence-dates"

export type Template = { subject: string; body: string; item: string }
export type TemplateEvent = { kind: string; date: string; title: string; entity: string; daysBefore: number; label?: string }

export const defaultTemplate: Template = {
  subject: "OneLedger 提醒 · {日期}",
  body: "OneLedger · {日期}\n共 {数量} 项提醒\n{事项列表}",
  item: "{到期日}（{状态}）{主体} · {名称}",
}
export const summaryFields = ["日期", "数量", "事项列表"]
export const itemFields = ["到期日", "状态", "主体", "名称", "类型"]
const limits = { subject: 150, body: 2000, item: 300 }

// One pass, so that braces inside a title or a name are left alone.
const fill = (text: string, values: Record<string, string>) => text.replace(/\{([^{}\n]+)\}/g, (whole, name: string) => values[name] ?? whole)

export function renderItem(item: string, event: TemplateEvent) {
  return fill(item, { 到期日: event.date, 状态: dueLabel(event.daysBefore), 主体: event.entity, 名称: event.title, 类型: event.label ?? event.kind })
}

export function renderSummary(template: Template, events: TemplateEvent[], today: string, limit: number) {
  const values = { 日期: today, 数量: String(events.length) }
  const rest = "完整列表请查看站内通知。"
  let room = limit - fill(template.body, { ...values, 事项列表: "" }).length - rest.length
  const lines: string[] = []
  for (const event of events) {
    const line = renderItem(template.item, event)
    room -= line.length + 1
    if (room < 0) { lines.push(rest); break }
    lines.push(line)
  }
  return { subject: fill(template.subject, values).slice(0, 200), message: fill(template.body, { ...values, 事项列表: lines.join("\n") }).trim() }
}

/** The reason a template cannot be used, or an empty string. */
export function templateProblem(template: Template) {
  for (const [key, label, fields] of [["subject", "邮件标题", summaryFields.slice(0, 2)], ["body", "消息内容", summaryFields], ["item", "每条事项", itemFields]] as const) {
    const text = template[key]
    if (!text.trim()) return label + "不能为空"
    if (text.length > limits[key]) return `${label}最多 ${limits[key]} 个字`
    const unknown = [...text.matchAll(/\{([^{}\n]+)\}/g)].find(match => !fields.includes(match[1]))
    if (unknown) return `${label}里不能使用 ${unknown[0]}，可用的有 ${fields.map(name => `{${name}}`).join("")}`
  }
  if (/[\r\n]/.test(template.subject)) return "邮件标题只能写一行"
  if (template.body.split("{事项列表}").length !== 2) return "消息内容里须有且只有一个 {事项列表}，否则看不到到期事项"
  return template.item.includes("{名称}") ? "" : "每条事项里须有 {名称}"
}

export const sampleEvents: TemplateEvent[] = [
  { kind: "周期事项", date: "2026-12-24", title: "示例年审", entity: "示例公司", daysBefore: -2 },
  { kind: "信用卡还款", date: "2026-12-26", title: "示例信用卡 · 还款", entity: "本人", daysBefore: 0 },
  { kind: "文件到期", date: "2027-01-02", title: "示例合同 · 到期", entity: "示例公司", daysBefore: 7 },
]
export const sampleDay = "2026-12-26"
