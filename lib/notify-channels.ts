import type { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { describeTelegram, sendMail, sendTelegram, type MailConfig, type TelegramConfig } from "@/lib/notify-send"

export const CHANNELS = ["Telegram", "邮件"] as const
export type ChannelId = typeof CHANNELS[number]
type Details = { id: "Telegram"; config: Partial<TelegramConfig> } | { id: "邮件"; config: Partial<MailConfig> }
export type Channel = Details & { enabled: boolean; secret: string; lastSentAt: Date | null; lastError: string; lastErrorAt: Date | null; fromEnv: boolean }

/** Settings saved in the ledger win. Telegram set up in .env keeps working until then. */
export async function readChannel(id: ChannelId, reader: Prisma.TransactionClient = db): Promise<Channel> {
  const row = await reader.notifyChannel.findUnique({ where: { id } })
  if (row) return { ...row, id, config: JSON.parse(row.config), fromEnv: false } as Channel
  const token = process.env.TELEGRAM_BOT_TOKEN, chatId = process.env.TELEGRAM_CHAT_ID
  const fromEnv = id === "Telegram" && Boolean(token && chatId)
  return { id, enabled: fromEnv, config: fromEnv ? { chatId } : {}, secret: fromEnv ? token : "", lastSentAt: null, lastError: "", lastErrorAt: null, fromEnv } as Channel
}

export async function activeChannels(reader: Prisma.TransactionClient = db) {
  return (await Promise.all(CHANNELS.map(id => readChannel(id, reader)))).filter(channel => channel.enabled && channel.secret)
}

const address = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/
/** Reads the form. An empty secret keeps the saved one, unless it would then be sent to another server or account. */
export function readChannelForm(form: FormData, current: Channel): Pick<Channel, "enabled" | "secret" | "config"> {
  const field = (name: string) => String(form.get(name) ?? "").trim()
  const enabled = form.get("enabled") === "on", typed = field("secret")
  if (typed.length > 500) throw Error("密码或令牌过长，请核对")
  if (current.id === "Telegram") {
    const secret = typed || current.secret, chatId = field("chatId")
    if (!secret) throw Error("请填写机器人令牌")
    if (!/^\d{5,20}:[\w-]{20,}$/.test(secret)) throw Error("机器人令牌格式不对，应类似 123456789:AAE…")
    if (!/^(-?\d{1,20}|@\w{5,64})$/.test(chatId)) throw Error("会话 ID 须为数字，或以 @ 开头的频道名")
    return { enabled, secret, config: { chatId } }
  }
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

/** Adds the names of the bot and the chat. Being unable to look them up does not stand in the way of saving. */
export async function nameTelegram(config: Partial<TelegramConfig>, secret: string): Promise<Partial<TelegramConfig>> {
  if (!secret || !config.chatId) return config
  try { return { ...config, ...await describeTelegram(secret, config.chatId) } } catch { return config }
}

/** The connected bot, looked up once for settings saved before its name was kept. */
export async function connectedBot(channel: Channel): Promise<Partial<TelegramConfig>> {
  if (channel.id !== "Telegram" || channel.config.bot) return channel.config as Partial<TelegramConfig>
  const config = await nameTelegram(channel.config, channel.secret)
  // Only if the settings are still the ones that were looked up.
  if (config.bot && !channel.fromEnv) await db.notifyChannel.updateMany({ where: { id: channel.id, secret: channel.secret, config: JSON.stringify(channel.config) }, data: { config: JSON.stringify(config) } })
  return config
}

/** Summaries that a channel did not send in time are dropped once it is turned off. The ledger's own notices stay. */
export async function saveChannel(id: ChannelId, data: Pick<Channel, "enabled" | "secret" | "config">) {
  const row = { enabled: data.enabled, secret: data.secret, config: JSON.stringify(data.config), lastError: "", lastErrorAt: null }
  await db.$transaction(async tx => {
    await tx.notifyChannel.upsert({ where: { id }, create: { id, ...row }, update: row })
    if (!data.enabled) await tx.notification.deleteMany({ where: { channel: id, sentAt: null } })
  })
}

/** Sends a text over one channel and records how it went. */
export async function deliver(channel: Channel, subject: string, text: string) {
  let problem = ""
  try {
    if (channel.id === "Telegram") await sendTelegram(channel.secret, channel.config as TelegramConfig, text)
    else await sendMail(channel.secret, channel.config as MailConfig, subject, text)
  } catch (error) { problem = error instanceof Error ? error.message : "发送失败" }
  // Settings kept in .env have no row to note this on.
  await db.notifyChannel.updateMany({ where: { id: channel.id }, data: problem ? { lastError: problem, lastErrorAt: new Date() } : { lastSentAt: new Date(), lastError: "", lastErrorAt: null } })
  if (problem) throw Error(problem)
}
