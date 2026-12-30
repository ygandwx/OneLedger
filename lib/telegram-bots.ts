import type { Prisma, TelegramBot } from "@prisma/client"
import { db } from "@/lib/db"
import { describeTelegram, sendTelegram } from "@/lib/notify-send"

export type Bot = Omit<TelegramBot, "botId" | "createdAt">
const ENV_BOT = "env"

/** The connected bots, oldest first, and the one that gets the reminders. The bot in .env counts only while no other is connected. */
export async function readTelegram(reader: Prisma.TransactionClient = db) {
  const [row, saved] = await Promise.all([
    reader.notifyChannel.findUnique({ where: { id: "Telegram" } }),
    reader.telegramBot.findMany({ orderBy: [{ createdAt: "asc" }, { id: "asc" }] }),
  ])
  const token = process.env.TELEGRAM_BOT_TOKEN, chatId = process.env.TELEGRAM_CHAT_ID
  const fromEnv = !saved.length && Boolean(token && chatId)
  const bots: Bot[] = fromEnv ? [{ id: ENV_BOT, secret: token!, chatId: chatId!, name: "", username: "", chat: "", lastSentAt: null, lastError: "", lastErrorAt: null }] : saved
  const chosen: string | undefined = row && JSON.parse(row.config).defaultBot
  return { bots, fromEnv, enabled: row?.enabled ?? true, defaultId: (bots.find(bot => bot.id === chosen) ?? bots[0])?.id ?? "" }
}

/** Looks up the names of bots saved without them. Not reaching Telegram leaves them blank. */
export async function nameBots(bots: Bot[]) {
  return Promise.all(bots.map(async bot => {
    if (bot.name) return bot
    try {
      const names = await describeTelegram(bot.secret, bot.chatId)
      if (bot.id !== ENV_BOT) await db.telegramBot.updateMany({ where: { id: bot.id }, data: names })
      return { ...bot, ...names }
    } catch { return bot }
  }))
}

/** Connects a bot once Telegram confirms both it and the chat. The same bot and chat again only renews the token. */
export async function addBot(token: string, chatId: string) {
  if (!/^\d{5,20}:[\w-]{20,200}$/.test(token)) throw Error("机器人令牌格式不对，应类似 123456789:AAE…")
  if (!/^(-?\d{1,20}|@\w{5,64})$/.test(chatId)) throw Error("会话 ID 须为数字，或以 @ 开头的频道名")
  const botId = token.split(":")[0], data = { secret: token, ...await describeTelegram(token, chatId), lastError: "", lastErrorAt: null }
  const key = { botId, chatId }
  return db.$transaction(async tx => {
    const known = await tx.telegramBot.findUnique({ where: { botId_chatId: key } })
    const first = !await tx.telegramBot.count()
    const bot = await tx.telegramBot.upsert({ where: { botId_chatId: key }, create: { ...key, ...data }, update: data })
    // The first bot starts receiving the reminders right away.
    if (first) await choose(tx, bot.id, true)
    return { bot, renewed: Boolean(known) }
  })
}

async function choose(tx: Prisma.TransactionClient, id: string, enabled?: boolean) {
  const config = JSON.stringify({ defaultBot: id })
  await tx.notifyChannel.upsert({ where: { id: "Telegram" }, create: { id: "Telegram", enabled: enabled ?? true, config }, update: { config, enabled } })
}

export async function setDefaultBot(id: string) {
  await db.$transaction(async tx => {
    if (!await tx.telegramBot.findUnique({ where: { id } })) throw Error("这个机器人已被删除，请刷新页面")
    await choose(tx, id)
  })
}

/** Without a default the oldest remaining bot takes over; without any bot nothing is left to send. */
export async function removeBot(id: string) {
  await db.$transaction(async tx => {
    const before = await readTelegram(tx)
    await tx.telegramBot.deleteMany({ where: { id } })
    const next = before.bots.find(bot => bot.id !== id)
    if (!next) await tx.notification.deleteMany({ where: { channel: "Telegram", sentAt: null, unsureAt: null } })
    if (before.defaultId === id) await choose(tx, next?.id ?? "")
  })
}

export async function enableTelegram(enabled: boolean) {
  await db.$transaction(async tx => {
    const { defaultId } = await readTelegram(tx)
    await choose(tx, defaultId, enabled)
    if (!enabled) await tx.notification.deleteMany({ where: { channel: "Telegram", sentAt: null, unsureAt: null } })
  })
}

/** Sends a text and records how it went. */
export async function sendByBot(bot: Bot, text: string) {
  let problem = "", failure: unknown
  try { await sendTelegram(bot.secret, bot.chatId, text) } catch (error) { failure = error; problem = error instanceof Error ? error.message : "发送失败" }
  await db.telegramBot.updateMany({ where: { id: bot.id }, data: problem ? { lastError: problem, lastErrorAt: new Date() } : { lastSentAt: new Date(), lastError: "", lastErrorAt: null } })
  if (problem) throw failure
}
