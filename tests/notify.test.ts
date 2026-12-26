import { after, before, beforeEach, test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { AddressInfo } from "node:net"
import { SMTPServer } from "smtp-server"
import type { PrismaClient } from "@prisma/client"

const dir = mkdtempSync(join(tmpdir(), "ledger-notify-"))
process.env.DATABASE_URL = "file:" + join(dir, "ledger.db") + "?connection_limit=1"
delete process.env.TELEGRAM_BOT_TOKEN
delete process.env.TELEGRAM_CHAT_ID
let db: PrismaClient
let channels: typeof import("../lib/notify-channels")
let send: typeof import("../lib/notify-send")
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
  await db.notifyChannel.deleteMany(); await db.notification.deleteMany()
})
after(async () => { globalThis.fetch = realFetch; await db.$disconnect(); rmSync(dir, { recursive: true, force: true }) })

test("设置页保存后优先于 .env；令牌留空保留原值", async () => {
  assert.equal((await channels.readChannel("Telegram")).enabled, false)
  process.env.TELEGRAM_BOT_TOKEN = token; process.env.TELEGRAM_CHAT_ID = "42"
  try {
    const env = await channels.readChannel("Telegram")
    assert.deepEqual([env.fromEnv, env.enabled, env.config], [true, true, { chatId: "42" }])
    await channels.saveChannel("Telegram", channels.readChannelForm(form({ chatId: "-1001" }), env))
    const saved = await channels.readChannel("Telegram")
    assert.deepEqual([saved.fromEnv, saved.enabled, saved.secret, saved.config], [false, false, token, { chatId: "-1001" }])
    assert.equal((await channels.activeChannels()).length, 0)
  } finally { delete process.env.TELEGRAM_BOT_TOKEN; delete process.env.TELEGRAM_CHAT_ID }
})

test("邮件设置校验；换服务器须重填密码", async () => {
  const empty = await channels.readChannel("邮件")
  const data = channels.readChannelForm(form(mail), empty)
  assert.deepEqual(data.config, { host: "smtp.example.com", port: 465, security: "ssl", username: "me@example.com", from: "me@example.com", to: ["a@example.com", "b@example.com"] })
  for (const [change, message] of [[{ secret: "" }, /密码/], [{ to: "nobody" }, /收件/], [{ port: "0" }, /端口/], [{ security: "none" }, /加密/], [{ host: "a b" }, /服务器/], [{ to: "a@example.com\r\nBcc:x" }, /收件/]] as const)
    assert.throws(() => channels.readChannelForm(form({ ...mail, ...change }), empty), message)
  await channels.saveChannel("邮件", data)
  const saved = await channels.readChannel("邮件")
  assert.equal(channels.readChannelForm(form({ ...mail, secret: "", port: "587", security: "starttls" }), saved).secret, "code")
  assert.throws(() => channels.readChannelForm(form({ ...mail, secret: "", host: "smtp.other.com" }), saved), /重新填写密码/)
})

test("一种方式失败不影响另一种，失败原因留存，下次重试", async () => {
  await channels.saveChannel("邮件", { enabled: true, secret: "x", config: { host: "127.0.0.1", port: 1, security: "ssl", username: "u", from: "a@example.com", to: ["b@example.com"] } })
  await channels.saveChannel("Telegram", { enabled: true, secret: token, config: { chatId: "42" } })
  await assert.rejects(runDaily("2026-12-20"), /^Error: 邮件：连不上邮件服务器/)
  assert.equal(calls.length, 1)
  assert.match(String(calls[0].body.text), /年审/)
  const waiting = () => db.notification.findMany({ where: { channel: { not: "站内" }, sentAt: null } })
  assert.deepEqual((await waiting()).map(n => n.channel), ["邮件"])
  assert.match((await channels.readChannel("邮件")).lastError, /连不上/)
  assert.ok((await channels.readChannel("Telegram")).lastSentAt)
  await assert.rejects(runDaily("2026-12-20"))
  assert.equal(calls.length, 1, "已送达的汇总不重复发送")
  await channels.saveChannel("邮件", { ...await channels.readChannel("邮件"), enabled: false })
  assert.equal((await waiting()).length, 0)
  await runDaily("2026-12-20")
})

test("Telegram 报错说明原因，且不泄露令牌；可查找会话", async () => {
  for (const [status, message] of [[401, /令牌/], [400, /会话 ID/], [403, /无权/], [500, /500/]] as const) {
    reply = () => Response.json({ ok: false }, { status })
    await assert.rejects(send.sendTelegram(token, { chatId: "1" }, "x"), (e: Error) => message.test(e.message) && !e.message.includes(token))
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
