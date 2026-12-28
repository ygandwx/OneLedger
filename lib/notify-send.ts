import { Readable } from "node:stream"
import { createTransport } from "nodemailer"

export type MailConfig = { host: string; port: number; security: "ssl" | "starttls"; username: string; from: string; to: string[] }

/** The message was handed over, but whether it arrived is not known. Sending it again by itself could deliver it twice. */
export class Unconfirmed extends Error {}

/** Whether a request failed before there was a connection, so that nothing can have arrived. */
function neverConnected(error: unknown) {
  const cause = (error as { cause?: { code?: string; syscall?: string; errors?: unknown[] } }).cause
  return Boolean(cause && (cause.errors || cause.syscall === "connect" || cause.syscall === "getaddrinfo" || cause.code === "UND_ERR_CONNECT_TIMEOUT"))
}

const noAnswer = (method: string) => method === "sendMessage" ? new Unconfirmed("Telegram 没有回应，无法确认消息是否送达，请先到 Telegram 里查看") : Error("Telegram 没有回应，请稍后重试")

// Errors never carry the address of the request, because Telegram authenticates through its path.
async function callTelegram(token: string, method: string, body: object, timeout = 12000) {
  let response: Response | undefined
  for (let attempt = 1; !response; attempt++) try {
    response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store", body: JSON.stringify(body), signal: AbortSignal.timeout(timeout),
    })
  } catch (error) {
    if (!neverConnected(error)) throw noAnswer(method)
    if (attempt === 3) throw Error("连不上 Telegram，消息没有发出，请检查服务器网络")
    await new Promise(done => setTimeout(done, attempt * 500))
  }
  const answer = await response.json().catch(() => null) as { ok?: boolean; result?: unknown } | null
  if (response.ok && answer?.ok) return answer.result
  // Without Telegram's own words, an answer cut short or one from a gateway in between does not tell either.
  if (typeof answer?.ok !== "boolean" && (response.ok || response.status >= 500)) throw noAnswer(method)
  throw Error(response.status === 401 || response.status === 404 ? "Telegram 不认识这个机器人令牌，请核对"
    : response.status === 400 ? "Telegram 找不到这个会话，请核对会话 ID，并先给机器人发一条消息"
    : response.status === 403 ? "机器人无权给这个会话发消息，请先在 Telegram 里启用它"
    : `Telegram 拒绝了请求（${response.status}），请稍后重试`)
}

export async function sendTelegram(token: string, chatId: string, text: string) {
  await callTelegram(token, "sendMessage", { chat_id: chatId, text }, 20000)
}

type Chat = { id: number; type?: string; title?: string; first_name?: string; last_name?: string; username?: string }
const chatName = (chat: Chat) => chat.title || [chat.first_name, chat.last_name].filter(Boolean).join(" ") || chat.username || "未命名会话"

/** Who the token belongs to and which chat it writes to. Fails when the bot cannot see the chat. */
export async function describeTelegram(token: string, chatId: string) {
  const [me, chat] = await Promise.all([
    callTelegram(token, "getMe", {}, 6000) as Promise<{ first_name?: string; username?: string }>,
    callTelegram(token, "getChat", { chat_id: chatId }, 6000) as Promise<Chat>,
  ])
  const kind = { private: "私聊", group: "群组", supergroup: "群组", channel: "频道" }[chat.type ?? ""]
  return { name: me.first_name || "未命名机器人", username: me.username ?? "", chat: chatName(chat) + (kind ? `（${kind}）` : "") }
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
  let handedOver = false
  // Nothing is read before the server asks for the text. Once it was read to the end the server may have accepted it, even when its answer never comes.
  async function* watched(text: AsyncIterable<Buffer>) { yield* text; handedOver = true }
  transport.use("stream", (mail, done) => {
    mail.message.processFunc(text => Readable.from(watched(text), { objectMode: false }))
    done()
  })
  try {
    await transport.sendMail({ from: { name: "OneLedger", address: config.from }, to: config.to, subject, text })
  } catch (error) {
    if (handedOver && !(error as { responseCode?: number }).responseCode) throw new Unconfirmed("邮件服务器没有回应，无法确认邮件是否送达，请先到邮箱里查看")
    throw Error(mailProblems[(error as { code?: string }).code ?? ""] ?? "邮件服务器没有接受这封邮件，请核对各项设置后重试")
  } finally { transport.close() }
}
