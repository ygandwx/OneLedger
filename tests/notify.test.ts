import { after, before, beforeEach, test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { AddressInfo } from "node:net"
import { SMTPServer } from "smtp-server"
import type { PrismaClient } from "@prisma/client"
import { defaultTemplate, renderSummary, sampleEvents, templateProblem } from "../lib/notify-template"

const dir = mkdtempSync(join(tmpdir(), "ledger-notify-"))
process.env.DATABASE_URL = "file:" + join(dir, "ledger.db") + "?connection_limit=1"
delete process.env.TELEGRAM_BOT_TOKEN
delete process.env.TELEGRAM_CHAT_ID
let db: PrismaClient
let channels: typeof import("../lib/notify-channels")
let send: typeof import("../lib/notify-send")
let bots: typeof import("../lib/telegram-bots")
let store: typeof import("../lib/notify-template-store")
let runDaily: typeof import("../lib/reminders").runDaily
const token = "123456789:" + "A".repeat(35)
const realFetch = globalThis.fetch
let calls: { url: string; body: Record<string, unknown> }[] = []
let reply: () => Response
const form = (values: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(values)) f.set(k, v); return f }
const mail = { enabled: "on", host: "smtp.example.com", port: "465", security: "ssl", username: "me@example.com", secret: "code", from: "", to: "a@example.com，b@example.com" }

before(async () => {
  ;({ db } = await import("../lib/db"))
  channels = await import("../lib/notify-channels")
  send = await import("../lib/notify-send")
  bots = await import("../lib/telegram-bots")
  store = await import("../lib/notify-template-store")
  ;({ runDaily } = await import("../lib/reminders"))
  const root = join(__dirname, "../prisma/migrations")
  for (const name of readdirSync(root).filter(n => /^\d/.test(n)).sort())
    for (const sql of readFileSync(join(root, name, "migration.sql"), "utf8").split(/;\s*\n/).map(s => s.trim()).filter(Boolean))
      await db.$executeRawUnsafe(sql)
  await db.entity.create({ data: { id: "hk", name: "香港公司", type: "公司", currency: "HKD" } })
  await db.recurringItem.create({ data: { id: "audit", title: "年审", entityId: "hk", type: "年审", frequency: "每年", anchorDay: 20, nextDue: "2026-12-20" } })
  globalThis.fetch = async (url, init) => { calls.push({ url: String(url), body: JSON.parse(String(init?.body)) }); return reply() }
})
beforeEach(async () => {
  calls = []; reply = () => Response.json({ ok: true, result: {} })
  await db.notifyChannel.deleteMany(); await db.telegramBot.deleteMany(); await db.notifyTemplate.deleteMany(); await db.notification.deleteMany()
})
after(async () => { globalThis.fetch = realFetch; await db.$disconnect(); rmSync(dir, { recursive: true, force: true }) })

const names = (chat = "Jean") => () => Response.json({ ok: true, result: calls.at(-1)?.url.endsWith("getMe") ? { first_name: "提醒", username: "demo_bot" } : { id: 42, type: "private", first_name: chat } })
const other = "987654321:" + "B".repeat(35)

test("没有绑定机器人时使用 .env；绑定后以页面为准", async () => {
  assert.deepEqual((await bots.readTelegram()).bots, [])
  process.env.TELEGRAM_BOT_TOKEN = token; process.env.TELEGRAM_CHAT_ID = "42"
  try {
    const env = await bots.readTelegram()
    assert.deepEqual([env.fromEnv, env.enabled, env.bots.map(b => b.chatId), (await channels.activeChannels()).length], [true, true, ["42"], 1])
    reply = names()
    await bots.addBot(other, "7")
    const saved = await bots.readTelegram()
    assert.deepEqual([saved.fromEnv, saved.bots.map(b => b.chatId)], [false, ["7"]])
  } finally { delete process.env.TELEGRAM_BOT_TOKEN; delete process.env.TELEGRAM_CHAT_ID }
})

test("多个机器人只由默认的发送；删除默认后由最早绑定的接替；同一会话重新绑定只更新令牌", async () => {
  reply = names()
  const first = (await bots.addBot(token, "42")).bot, second = (await bots.addBot(other, "42")).bot, third = (await bots.addBot(token, "-100")).bot
  assert.deepEqual([first.name, first.username, first.chat], ["提醒", "demo_bot", "Jean（私聊）"])
  assert.equal((await bots.readTelegram()).defaultId, first.id)
  await bots.setDefaultBot(second.id)
  calls = []
  await runDaily("2026-12-20")
  assert.deepEqual(calls.map(c => c.url.includes(other)), [true])
  assert.ok((await db.telegramBot.findUniqueOrThrow({ where: { id: second.id } })).lastSentAt)
  await bots.removeBot(second.id)
  assert.equal((await bots.readTelegram()).defaultId, first.id)
  await bots.removeBot(third.id)
  assert.equal((await bots.readTelegram()).defaultId, first.id)
  const renewed = await bots.addBot("123456789:" + "C".repeat(35), "42")
  assert.deepEqual([renewed.renewed, renewed.bot.id, await db.telegramBot.count()], [true, first.id, 1])
  await assert.rejects(bots.setDefaultBot("gone"), /已被删除/)
})

test("令牌或会话无效时不绑定；停用后不发送并丢弃未发的汇总", async () => {
  await assert.rejects(bots.addBot("abc", "42"), /格式/)
  await assert.rejects(bots.addBot(token, "a b"), /会话 ID/)
  reply = () => Response.json({ ok: false }, { status: 401 })
  await assert.rejects(bots.addBot(token, "42"), /令牌/)
  assert.equal(await db.telegramBot.count(), 0)
  reply = names(); await bots.addBot(token, "42")
  reply = () => Response.json({ ok: false }, { status: 500 })
  await assert.rejects(runDaily("2026-12-20"), /Telegram/)
  const waiting = () => db.notification.count({ where: { channel: "Telegram", sentAt: null } })
  assert.equal(await waiting(), 1)
  assert.match((await bots.readTelegram()).bots[0].lastError, /500/)
  await bots.enableTelegram(false)
  assert.equal(await waiting(), 0)
  await runDaily("2026-12-20")
  await bots.enableTelegram(true)
  assert.equal((await channels.activeChannels()).length, 1)
})

test("升级时已配置的机器人转入列表并设为默认，发送状态保留", async () => {
  const sql = readFileSync(join(__dirname, "../prisma/migrations/20261226050000_telegram_bots/migration.sql"), "utf8").split(/;\s*\n/).filter(part => /^\s*(INSERT|UPDATE)/.test(part))
  assert.equal(sql.length, 2)
  const at = new Date("2026-12-26T03:32:00Z")
  await db.notifyChannel.create({ data: { id: "Telegram", enabled: true, secret: token, lastSentAt: at, config: JSON.stringify({ chatId: "42", bot: { name: "提醒", username: "demo_bot" }, chat: "Jean（私聊）" }) } })
  for (const part of sql) await db.$executeRawUnsafe(part)
  const { bots: [bot], defaultId, enabled } = await bots.readTelegram()
  assert.deepEqual([bot.secret, bot.chatId, bot.name, bot.username, bot.chat, bot.lastSentAt, enabled], [token, "42", "提醒", "demo_bot", "Jean（私聊）", at, true])
  assert.equal(defaultId, bot.id)
  assert.equal((await db.notifyChannel.findUniqueOrThrow({ where: { id: "Telegram" } })).secret, "")
  reply = names(); await bots.addBot(other, "7")
  assert.equal((await bots.readTelegram()).bots[0].id, bot.id, "原有机器人排在前面")
})

test("邮件设置校验；换服务器须重填密码", async () => {
  const empty = await channels.readMail()
  const data = channels.readMailForm(form(mail), empty)
  assert.deepEqual(data.config, { host: "smtp.example.com", port: 465, security: "ssl", username: "me@example.com", from: "me@example.com", to: ["a@example.com", "b@example.com"] })
  for (const [change, message] of [[{ secret: "" }, /密码/], [{ to: "nobody" }, /收件/], [{ port: "0" }, /端口/], [{ security: "none" }, /加密/], [{ host: "a b" }, /服务器/], [{ to: "a@example.com\r\nBcc:x" }, /收件/]] as const)
    assert.throws(() => channels.readMailForm(form({ ...mail, ...change }), empty), message)
  await channels.saveMail(data)
  const saved = await channels.readMail()
  assert.equal(channels.readMailForm(form({ ...mail, secret: "", port: "587", security: "starttls" }), saved).secret, "code")
  assert.throws(() => channels.readMailForm(form({ ...mail, secret: "", host: "smtp.other.com" }), saved), /重新填写密码/)
})

test("一种方式失败不影响另一种，失败原因留存，下次重试", async () => {
  await channels.saveMail({ enabled: true, secret: "x", config: { host: "127.0.0.1", port: 1, security: "ssl", username: "u", from: "a@example.com", to: ["b@example.com"] } })
  reply = names(); await bots.addBot(token, "42"); calls = []
  await assert.rejects(runDaily("2026-12-20"), /^Error: 邮件：连不上邮件服务器/)
  assert.equal(calls.length, 1)
  assert.match(String(calls[0].body.text), /年审/)
  const waiting = () => db.notification.findMany({ where: { channel: { not: "站内" }, sentAt: null } })
  assert.deepEqual((await waiting()).map(n => n.channel), ["邮件"])
  assert.match((await channels.readMail()).lastError, /连不上/)
  assert.ok((await bots.readTelegram()).bots[0].lastSentAt)
  await assert.rejects(runDaily("2026-12-20"))
  assert.equal(calls.length, 1, "已送达的汇总不重复发送")
  await channels.saveMail({ ...await channels.readMail(), enabled: false })
  assert.equal((await waiting()).length, 0)
  await runDaily("2026-12-20")
})

test("Telegram 报错说明原因，且不泄露令牌；可查找会话", async () => {
  for (const [status, message] of [[401, /令牌/], [400, /会话 ID/], [403, /无权/], [500, /500/]] as const) {
    reply = () => Response.json({ ok: false }, { status })
    await assert.rejects(send.sendTelegram(token, "1", "x"), (e: Error) => message.test(e.message) && !e.message.includes(token))
  }
  reply = () => Response.json({ ok: true, result: [{ update_id: 1, message: { chat: { id: 7, first_name: "Jean" } } }, { update_id: 2, my_chat_member: { chat: { id: -100, title: "财务群" } } }, { update_id: 3, message: { chat: { id: 7, first_name: "Jean" } } }] })
  assert.deepEqual(await send.recentChats(token), [{ id: "7", name: "Jean" }, { id: "-100", name: "财务群" }])
})

test("不加密或证书无效的邮件服务器收不到密码", async () => {
  let logins = 0
  for (const options of [{ hideSTARTTLS: true }, {}]) {
    const server = new SMTPServer({ ...options, authOptional: true, allowInsecureAuth: true, onAuth(_a, _s, done) { logins++; done(null, { user: "u" }) } })
    server.on("error", () => {})
    await new Promise<void>(ready => server.listen(0, "127.0.0.1", ready))
    const { port } = server.server.address() as AddressInfo
    await assert.rejects(send.sendMail("code", { host: "127.0.0.1", port, security: "starttls", username: "u", from: "a@example.com", to: ["b@example.com"] }, "s", "t"), /加密|证书/)
    await new Promise<void>(done => server.close(done))
  }
  assert.equal(logins, 0)
})

test("默认模板与原来的写法一致；内容里的大括号不会被替换；超长时截断", () => {
  assert.equal(templateProblem(defaultTemplate), "")
  assert.deepEqual(renderSummary(defaultTemplate, sampleEvents.slice(0, 1), "2026-12-26", 4000), { subject: "OneLedger 提醒 · 2026-12-26",
    message: "OneLedger · 2026-12-26\n共 1 项提醒\n2026-12-24（已逾期 2 天）示例公司 · 示例年审" })
  const odd = { ...sampleEvents[0], title: "{日期}{主体}$&" }
  assert.match(renderSummary(defaultTemplate, [odd], "2026-12-26", 4000).message, / · \{日期\}\{主体\}\$&$/)
  const long = renderSummary({ ...defaultTemplate, body: "头{事项列表}\n尾" }, Array(300).fill(sampleEvents[0]), "2026-12-26", 4000).message
  assert.ok(long.length <= 4000 && long.length > 3800)
  assert.match(long, /完整列表请查看站内通知。\n尾$/)
})

test("模板缺少必要内容或写错名称时说明原因", () => {
  for (const [change, message] of [[{ body: "没有列表" }, /事项列表/], [{ body: "{事项列表}{事项列表}" }, /只有一个/], [{ body: "{金额}{事项列表}" }, /\{金额\}/],
    [{ subject: "{事项列表}" }, /邮件标题/], [{ subject: "a\nb" }, /一行/], [{ item: "{到期日}" }, /名称/], [{ item: " " }, /为空/], [{ body: "长".repeat(2001) }, /2000/]] as const)
    assert.match(templateProblem({ ...defaultTemplate, ...change }), message)
})

test("每日汇总使用保存的模板，站内通知不变", async () => {
  await store.saveTemplate({ subject: "{数量} 项", body: "您好 {日期}\n{事项列表}\n完", item: "[{类型}] {名称}" })
  reply = names(); await bots.addBot(token, "42"); calls = []
  await runDaily("2026-12-20")
  assert.equal(calls[0].body.text, "您好 2026-12-20\n[周期事项] 年审\n完")
  const saved = await db.notification.findMany({ orderBy: { channel: "asc" } })
  assert.deepEqual(saved.map(n => [n.channel, n.subject]).sort(), [["Telegram", "1 项"], ["站内", ""]])
  assert.equal(saved.find(n => n.channel === "站内")?.message, "2026-12-20（今天到期）香港公司 · 年审")
  await store.saveTemplate(null)
  assert.deepEqual(await store.readTemplate(), defaultTemplate)
})

test("缺少名称的机器人补查一次并留存；查询失败时不影响使用", async () => {
  await db.telegramBot.create({ data: { botId: "123456789", secret: token, chatId: "42" } })
  const named = async () => (await bots.nameBots((await bots.readTelegram()).bots)).map(b => b.name)
  reply = () => Response.json({ ok: false }, { status: 500 })
  assert.deepEqual(await named(), [""])
  reply = names()
  assert.deepEqual(await named(), ["提醒"])
  calls = []
  assert.deepEqual(await named(), ["提醒"])
  assert.equal(calls.length, 0)
})
