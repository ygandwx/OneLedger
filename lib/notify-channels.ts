import type { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { sendMail, type MailConfig } from "@/lib/notify-send"
import { readTelegram, sendByBot, type Bot } from "@/lib/telegram-bots"

/** Still to be sent. What may have arrived already is not among it. */
export const WAITING = { sentAt: null, unsureAt: null }
type Details = { id: "Telegram"; bot: Bot } | { id: "邮件"; config: MailConfig; secret: string }
export type MailChannel = { enabled: boolean; secret: string; config: Partial<MailConfig>; lastSentAt: Date | null; lastError: string; lastErrorAt: Date | null }

export async function readMail(reader: Prisma.TransactionClient = db): Promise<MailChannel> {
  const row = await reader.notifyChannel.findUnique({ where: { id: "邮件" } })
  return row ? { ...row, config: JSON.parse(row.config) } : { enabled: false, secret: "", config: {}, lastSentAt: null, lastError: "", lastErrorAt: null }
}

/** Where the daily summary goes: the default Telegram bot and the mailbox, each only when turned on. */
export async function activeChannels(reader: Prisma.TransactionClient = db): Promise<Details[]> {
  const [telegram, mail] = await Promise.all([readTelegram(reader), readMail(reader)])
  const bot = telegram.bots.find(bot => bot.id === telegram.defaultId)
  return [
    ...telegram.enabled && bot ? [{ id: "Telegram" as const, bot }] : [],
    ...mail.enabled && mail.secret ? [{ id: "邮件" as const, config: mail.config as MailConfig, secret: mail.secret }] : [],
  ]
}

const address = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/
/** Reads the form. An empty secret keeps the saved one, unless it would then be sent to another server or account. */
export function readMailForm(form: FormData, current: MailChannel): Pick<MailChannel, "enabled" | "secret" | "config"> {
  const field = (name: string) => String(form.get(name) ?? "").trim()
  const enabled = form.get("enabled") === "on", typed = field("secret")
  if (typed.length > 500) throw Error("密码过长，请核对")
  const host = field("host").toLowerCase(), port = Number(field("port")), security = field("security"), username = field("username")
  if (!/^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/.test(host)) throw Error("请填写有效的邮件服务器地址，例如 smtp.qq.com")
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error("端口须为 1 至 65535")
  if (security !== "ssl" && security !== "starttls") throw Error("请选择加密方式")
  if (!username || username.length > 200) throw Error("请填写邮箱用户名")
  const from = field("from") || username
  if (!address.test(from)) throw Error("请填写有效的发件地址")
  const to = [...new Set(field("to").split(/[\s,，;；]+/).filter(Boolean))]
  if (!to.length || to.length > 10 || !to.every(value => address.test(value))) throw Error("请填写 1 至 10 个有效的收件地址，用逗号分隔")
  const moved = current.config.host !== host || current.config.username !== username
  if (!typed && current.secret && moved) throw Error("更换了服务器或用户名，请重新填写密码")
  const secret = typed || current.secret
  if (!secret) throw Error("请填写邮箱密码或授权码")
  return { enabled, secret, config: { host, port, security, username, from, to } }
}

/** Summaries that were not sent in time are dropped once mail is turned off. The ledger's own notices stay. */
export async function saveMail(data: Pick<MailChannel, "enabled" | "secret" | "config">) {
  const row = { enabled: data.enabled, secret: data.secret, config: JSON.stringify(data.config), lastError: "", lastErrorAt: null }
  await db.$transaction(async tx => {
    await tx.notifyChannel.upsert({ where: { id: "邮件" }, create: { id: "邮件", ...row }, update: row })
    if (!data.enabled) await tx.notification.deleteMany({ where: { channel: "邮件", ...WAITING } })
  })
}

/** Sends a mail and records how it went. */
export async function deliverMail({ secret, config }: Pick<MailChannel, "secret" | "config">, subject: string, text: string) {
  let problem = "", failure: unknown
  try { await sendMail(secret, config as MailConfig, subject, text) } catch (error) { failure = error; problem = error instanceof Error ? error.message : "发送失败" }
  await db.notifyChannel.updateMany({ where: { id: "邮件" }, data: problem ? { lastError: problem, lastErrorAt: new Date() } : { lastSentAt: new Date(), lastError: "", lastErrorAt: null } })
  if (problem) throw failure
}

export function deliver(channel: Details, subject: string, text: string) {
  return channel.id === "Telegram" ? sendByBot(channel.bot, text) : deliverMail(channel, subject, text)
}
