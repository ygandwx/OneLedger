import { createTransport } from "nodemailer"

/** bot and chat are what Telegram calls them, kept to show what is connected. */
export type TelegramConfig = { chatId: string; bot?: { name: string; username: string }; chat?: string }
export type MailConfig = { host: string; port: number; security: "ssl" | "starttls"; username: string; from: string; to: string[] }

// Errors never carry the address of the request, because Telegram authenticates through its path.
async function callTelegram(token: string, method: string, body: object, timeout = 12000) {
  let response: Response
  try {
    response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store", body: JSON.stringify(body), signal: AbortSignal.timeout(timeout),
    })
  } catch { throw Error("连不上 Telegram，无法确认消息是否送达，请检查服务器网络") }
  const answer = await response.json().catch(() => null) as { ok?: boolean; result?: unknown } | null
  if (response.ok && answer?.ok) return answer.result
  throw Error(response.status === 401 || response.status === 404 ? "Telegram 不认识这个机器人令牌，请核对"
    : response.status === 400 ? "Telegram 找不到这个会话，请核对会话 ID，并先给机器人发一条消息"
    : response.status === 403 ? "机器人无权给这个会话发消息，请先在 Telegram 里启用它"
    : `Telegram 拒绝了请求（${response.status}），请稍后重试`)
}

export async function sendTelegram(token: string, { chatId }: TelegramConfig, text: string) {
  await callTelegram(token, "sendMessage", { chat_id: chatId, text })
}

type Chat = { id: number; type?: string; title?: string; first_name?: string; last_name?: string; username?: string }
const chatName = (chat: Chat) => chat.title || [chat.first_name, chat.last_name].filter(Boolean).join(" ") || chat.username || "未命名会话"

/** Who the token belongs to and which chat it writes to. The chat stays empty when the bot cannot see it. */
export async function describeTelegram(token: string, chatId: string): Promise<Pick<TelegramConfig, "bot" | "chat">> {
  const [me, chat] = await Promise.all([
    callTelegram(token, "getMe", {}, 4000) as Promise<{ first_name?: string; username?: string }>,
    (callTelegram(token, "getChat", { chat_id: chatId }, 4000) as Promise<Chat>).catch(() => null),
  ])
  const kind = chat && ({ private: "私聊", group: "群组", supergroup: "群组", channel: "频道" }[chat.type ?? ""])
  return { bot: { name: me.first_name || "未命名机器人", username: me.username ?? "" }, chat: chat ? chatName(chat) + (kind ? `（${kind}）` : "") : "" }
}
/** The chats that recently wrote to the bot, newest first, so the user can pick theirs. */
export async function recentChats(token: string) {
  const updates = await callTelegram(token, "getUpdates", { limit: 100 }) as Record<string, { chat?: Chat }>[]
  const chats = new Map<number, string>()
  for (const update of [...updates].reverse()) for (const part of Object.values(update)) {
    const chat = part?.chat
    if (chat && !chats.has(chat.id)) chats.set(chat.id, chatName(chat))
  }
  return [...chats].map(([id, name]) => ({ id: String(id), name }))
}

const mailProblems: Record<string, string> = {
  EAUTH: "邮箱拒绝登录，请核对用户名和密码。多数邮箱要用授权码或应用专用密码，而不是登录密码",
  EENVELOPE: "邮箱拒绝了发件或收件地址，请核对。发件地址通常须与登录账号一致",
  EDNS: "找不到这台邮件服务器，请核对服务器地址",
  ETLS: "无法建立加密连接，请核对端口和加密方式",
  ECONNECTION: "连不上邮件服务器，请核对地址、端口和加密方式", ETIMEDOUT: "连接邮件服务器超时，请核对地址、端口和加密方式",
  ESOCKET: "连不上邮件服务器或证书无效，请核对地址、端口和加密方式",
}
/** Always encrypted, and the server's certificate has to match its name. */
export async function sendMail(password: string, config: MailConfig, subject: string, text: string) {
  const transport = createTransport({ host: config.host, port: config.port, secure: config.security === "ssl", requireTLS: config.security === "starttls",
    auth: { user: config.username, pass: password }, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000, disableFileAccess: true, disableUrlAccess: true })
  try {
    await transport.sendMail({ from: { name: "OneLedger", address: config.from }, to: config.to, subject, text })
  } catch (error) {
    throw Error(mailProblems[(error as { code?: string }).code ?? ""] ?? "邮件服务器没有接受这封邮件，请核对各项设置后重试")
  } finally { transport.close() }
}
