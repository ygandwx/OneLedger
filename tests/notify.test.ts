import { after, before, beforeEach, test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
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
  await db.notifyRule.deleteMany(); await db.notifyReport.deleteMany(); await db.preference.deleteMany(); await db.notifyChannel.deleteMany(); await db.telegramBot.deleteMany(); await db.notifyTemplate.deleteMany(); await db.notification.deleteMany()
})
after(async () => { globalThis.fetch = realFetch; await db.$disconnect(); rmSync(dir, { recursive: true, force: true }) })

const names = (chat = "小明") => () => Response.json({ ok: true, result: calls.at(-1)?.url.endsWith("getMe") ? { first_name: "提醒", username: "demo_bot" } : { id: 42, type: "private", first_name: chat } })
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
  assert.deepEqual([first.name, first.username, first.chat], ["提醒", "demo_bot", "小明（私聊）"])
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
  await db.notifyChannel.create({ data: { id: "Telegram", enabled: true, secret: token, lastSentAt: at, config: JSON.stringify({ chatId: "42", bot: { name: "提醒", username: "demo_bot" }, chat: "小明（私聊）" }) } })
  for (const part of sql) await db.$executeRawUnsafe(part)
  const { bots: [bot], defaultId, enabled } = await bots.readTelegram()
  assert.deepEqual([bot.secret, bot.chatId, bot.name, bot.username, bot.chat, bot.lastSentAt, enabled], [token, "42", "提醒", "demo_bot", "小明（私聊）", at, true])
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
  reply = () => Response.json({ ok: true, result: [{ update_id: 1, message: { chat: { id: 7, first_name: "小明" } } }, { update_id: 2, my_chat_member: { chat: { id: -100, title: "财务群" } } }, { update_id: 3, message: { chat: { id: 7, first_name: "小明" } } }] })
  assert.deepEqual(await send.recentChats(token), [{ id: "7", name: "小明" }, { id: "-100", name: "财务群" }])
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
  assert.equal(calls[0].body.text, "您好 2026-12-20\n[合规事项] 年审\n完")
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

const settings = () => import("../lib/notify-settings")
const every = async (changes: Record<string, string> = {}) => { const { TOPICS } = await settings(); return form({ time: "09:00", ...Object.fromEntries(TOPICS.flatMap(t => [["telegram:" + t.id, "on"], ["mail:" + t.id, "on"]])), ...changes }) }
const texts = () => calls.map(c => String(c.body.text))

test("错过的提前提醒补一次，之后不重复；同一天再检查只发新增的", async () => {
  reply = names(); await bots.addBot(token, "42"); calls = []
  const item = { entityId: "hk", type: "税务申报", frequency: "每年", anchorDay: 31, nextDue: "2026-12-31", reminderDays: "30,7,1" }
  await runDaily("2026-12-10")
  assert.equal(calls.length, 0)
  // Added 20 days ahead, after the 30th day before had gone by.
  await db.recurringItem.create({ data: { ...item, id: "late", title: "补发事项" } })
  await runDaily("2026-12-11"); await runDaily("2026-12-12"); await runDaily("2026-12-12")
  assert.equal(calls.length, 1); assert.match(texts()[0], /还有 20 天）香港公司 · 补发事项/)
  await runDaily("2026-12-24")
  assert.equal(texts().filter(t => /还有 7 天.*补发事项/.test(t)).length, 1)
  calls = []
  await db.recurringItem.create({ data: { ...item, id: "later", title: "当天新增" } })
  await runDaily("2026-12-24")
  assert.equal(calls.length, 1); assert.match(texts()[0], /当天新增/); assert.doesNotMatch(texts()[0], /补发事项|年审/)
  await db.recurringItem.deleteMany({ where: { id: { in: ["late", "later"] } } })
})

test("按类别选择发送方式、提前天数和逾期频率，站内通知照常保留", async () => {
  const { goesOut, readRules, saveRules, topicOf, TOPICS } = await settings(), { ITEM_TYPES } = await import("../lib/recurrence-dates")
  assert.deepEqual([...ITEM_TYPES].map(t => topicOf("周期事项", t)).filter(t => t === "周期事项").length, 2)
  assert.ok([...TOPICS.flatMap(t => t.kinds ?? [])].every(kind => topicOf(kind)))
  reply = names(); await bots.addBot(token, "42"); calls = []
  const off = await every({ "days:年报和年审": "3，15" }); off.delete("telegram:年报和年审")
  await saveRules(off)
  assert.equal((await readRules())["年报和年审"].days, "15,3")
  assert.equal(await db.notifyRule.count(), 1)
  await runDaily("2026-12-05")
  assert.equal(calls.length, 0); assert.equal(await db.notification.count({ where: { channel: "站内", itemId: "audit", daysBefore: 15 } }), 1)
  await saveRules(await every({ "overdue:年报和年审": "每周" }))
  const rules = await readRules(), days = (kind: "Telegram" | "邮件") => [3, 0, -1, -2, -7, -8, -15].filter(d => goesOut(rules, "年报和年审", d, kind))
  assert.deepEqual([days("Telegram"), days("邮件")], [[3, 0, -1, -8, -15], [3, 0, -1, -8, -15]])
  for (const [bad, message] of [[{ "days:税务申报": "abc" }, /税务申报/], [{ "days:税务申报": "400" }, /365/], [{ time: "25:00" }, /时间/]] as const) await assert.rejects(async () => saveRules(await every(bad)), message)
})

test("报告涵盖上一个完整的周期，错过的时间补发最近一期", async () => {
  const { latestPeriod } = await settings(), at = (today: string, time = "10:00") => ({ today, time })
  const p = (...args: Parameters<typeof latestPeriod>) => Object.values(latestPeriod(...args)).join(" ")
  // 2026-12-28 is a Monday.
  assert.deepEqual([p("日报", 1, "09:00", at("2027-01-01")), p("日报", 1, "11:00", at("2027-01-01")), p("周报", 1, "09:00", at("2026-12-28")), p("周报", 1, "11:00", at("2026-12-28")), p("周报", 7, "09:00", at("2026-12-28"))],
    ["2026-12-31 2026-12-31", "2026-12-30 2026-12-30", "2026-12-21 2026-12-27", "2026-12-14 2026-12-20", "2026-12-14 2026-12-20"])
  assert.deepEqual([p("月报", 1, "09:00", at("2027-01-01")), p("月报", 5, "09:00", at("2027-01-04")), p("季报", 1, "09:00", at("2027-02-10")), p("季报", 3, "09:00", at("2027-01-02")), p("年报", 1, "09:00", at("2027-06-01")), p("年报", 9, "09:00", at("2027-01-08"))],
    ["2026-12-01 2026-12-31", "2026-11-01 2026-11-30", "2026-10-01 2026-12-31", "2026-07-01 2026-09-30", "2026-01-01 2026-12-31", "2025-01-01 2025-12-31"])
})

test("到点检查并发送报告，每期一次；失败后半小时再试", async () => {
  const { notifyTick } = await import("../lib/reminders"), { saveReports, REPORT_KINDS } = await settings(), { writeReport, splitText } = await import("../lib/notify-reports")
  const zone = process.env.TZ; process.env.TZ = "Asia/Shanghai"
  try {
    reply = names(); await bots.addBot(token, "42"); calls = []
    const at = (text: string) => new Date(text + ":00+08:00")
    const plan = (changes: Record<string, string>) => form({ ...Object.fromEntries(REPORT_KINDS.flatMap(k => [["time:" + k, "09:30"], ["day:" + k, "1"], ["telegram:" + k, "on"], ["parts:" + k, "公司合规"]])), ...changes })
    await saveReports(plan({ "on:周报": "on" }), at("2026-12-14T12:00"))
    // Turned on after this week's time, so it starts next week.
    await notifyTick(at("2026-12-19T08:59")); assert.equal(calls.length, 0)
    await notifyTick(at("2026-12-20T09:00")); assert.equal(calls.length, 1); assert.match(texts()[0], /今天到期.*年审/)
    await notifyTick(at("2026-12-20T09:01")); assert.equal(calls.length, 1)
    reply = () => Response.json({ ok: false }, { status: 500 })
    await assert.rejects(notifyTick(at("2026-12-21T09:30")), /500/)
    reply = names(); calls = []
    await notifyTick(at("2026-12-21T09:45")); assert.equal(calls.length, 0)
    await notifyTick(at("2026-12-21T10:00")); await notifyTick(at("2026-12-21T10:01"))
    assert.deepEqual(texts().map(t => t.split("\n")[0]).sort(), ["OneLedger 周报 · 2026-12-14 至 2026-12-20", "OneLedger · 2026-12-21"].sort())
    assert.match(texts().join("\n"), /【公司合规】\n2026-12-20（已逾期 1 天）香港公司 · 年审/)
  } finally { process.env.TZ = zone; if (zone === undefined) delete process.env.TZ }
  await assert.rejects(saveReports(form({ "time:日报": "09:00", "on:日报": "on", "telegram:日报": "on" })), /内容/)
  const cat = await db.category.findFirstOrThrow(), entry = { ownerId: "hk", payerId: "hk", categoryId: cat.id, date: "2026-11-05", status: "已入账", originalCurrency: "HKD", bookedCurrency: "HKD" }
  await db.expense.createMany({ data: [{ ...entry, kind: "收入", originalAmount: 50000n, bookedAmount: 50000n }, { ...entry, kind: "支出", originalAmount: 62000n, bookedAmount: 62000n }, { ...entry, kind: "支出", date: "2026-12-01", originalAmount: 1n, bookedAmount: 1n }] })
  const { subject, message } = await writeReport("月报", ["收支合计", "各主体收支", "租用变动"], { start: "2026-11-01", end: "2026-11-30" }, "2026-12-01")
  assert.equal(subject, "OneLedger 月报 · 2026-11-01 至 2026-11-30")
  assert.match(message, /【收支合计】\nHKD 收入 500.00，支出 620.00，净额 -120.00/); assert.match(message, /香港公司：HKD 收入 500.00/); assert.match(message, /【租用变动】\n没有$/)
  assert.deepEqual([splitText("aa\nbb\ncc", 5), splitText("abcdef", 4)], [["aa\nbb", "cc"], ["abcd", "ef"]])
})

test("还没连上 Telegram 就失败时马上重试；可能已送达的不重复发送", async () => {
  const fail = (cause: object) => { throw Object.assign(new TypeError("fetch failed"), { cause }) }
  reply = () => calls.length < 3 ? fail({ code: "ETIMEDOUT", errors: [] }) : Response.json({ ok: true, result: {} })
  await send.sendTelegram(token, "1", "x"); assert.equal(calls.length, 3)
  calls = []; reply = () => fail({ code: "ENOTFOUND", syscall: "getaddrinfo" })
  await assert.rejects(send.sendTelegram(token, "1", "x"), /没有发出/); assert.equal(calls.length, 3)
  calls = []; reply = () => fail({ code: "ECONNRESET", syscall: "read" })
  await assert.rejects(send.sendTelegram(token, "1", "x"), /无法确认/); assert.equal(calls.length, 1)
})

test("无法确认是否送达的消息不自动重发，由用户标为已收到或重发", async () => {
  const { notifyTick, settleUnsure } = await import("../lib/reminders"), zone = process.env.TZ; process.env.TZ = "Asia/Shanghai"
  try {
    const at = (time: string) => new Date(`2026-12-22T${time}:00+08:00`), rows = () => db.notification.findMany({ where: { channel: "Telegram" }, orderBy: { itemId: "asc" } })
    const silent = () => { throw Object.assign(new Error("timeout"), { name: "TimeoutError" }) }
    reply = names(); await bots.addBot(token, "42"); calls = []
    reply = silent
    await assert.rejects(notifyTick(at("09:00")), /无法确认.*不会自动重发/)
    for (const time of ["09:31", "10:02", "11:00", "23:00"]) await notifyTick(at(time))
    assert.equal(calls.length, 1)
    const [row] = await rows(); assert.ok(row.unsureAt && !row.sentAt)
    // Neither turning the channel off nor on again loses or sends it.
    await bots.enableTelegram(false); await assert.rejects(settleUnsure(row.id, false), /还没有启用/); await bots.enableTelegram(true)
    await notifyTick(at("23:31")); assert.equal(calls.length, 1)
    await assert.rejects(settleUnsure(row.id, false), /无法确认/); assert.equal(calls.length, 2)
    reply = names(); await settleUnsure(row.id, false); assert.equal(calls.length, 3)
    assert.ok((await rows())[0].sentAt && !(await rows())[0].unsureAt)
    await assert.rejects(settleUnsure(row.id, true), /已经处理/)
    // A gateway's page or an answer cut short does not tell either, while Telegram's own refusal does.
    const { sendTelegram, Unconfirmed } = send, kind = async () => sendTelegram(token, "1", "x").then(() => "", e => e instanceof Unconfirmed)
    reply = () => new Response("<html>", { status: 502 }); assert.equal(await kind(), true)
    reply = () => new Response("{", { status: 200 }); assert.equal(await kind(), true)
    reply = () => Response.json({ ok: false }, { status: 429 }); assert.equal(await kind(), false)
    // What waits behind it is still sent, once.
    await db.notification.createMany({ data: ["a", "b"].map(itemId => ({ itemType: "周报", itemId, dueDate: "2026-12-21", daysBefore: 0, channel: "Telegram", message: itemId })) })
    calls = []; reply = () => calls.length === 1 ? silent() : names()()
    const { deliverBatches } = await import("../lib/reminders")
    await assert.rejects(deliverBatches(), /无法确认/); await deliverBatches(); await deliverBatches()
    assert.deepEqual(texts(), ["a", "b"])
    const unsure = (await rows()).find(n => n.unsureAt)!; assert.equal(unsure.message, "a")
    await settleUnsure(unsure.id, true); await deliverBatches(); assert.equal(calls.length, 2)
  } finally { process.env.TZ = zone; if (zone === undefined) delete process.env.TZ }
})

test("邮件交出内容后没有回应时无法确认；交出之前断开或被拒绝时没有发出", async () => {
  const tls = await import("node:tls"), before = tls.getCACertificates("default"), keyFile = join(dir, "key.pem"), certFile = join(dir, "cert.pem")
  execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "2", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost", "-keyout", keyFile, "-out", certFile], { stdio: "ignore" })
  const key = readFileSync(keyFile, "utf8"), cert = readFileSync(certFile, "utf8")
  tls.setDefaultCACertificates([...before, cert])
  try {
    for (const [stage, unsure] of [["rcpt", false], ["refuse", false], ["drop", true]] as const) {
      let received = ""
      const server = new SMTPServer({ key, cert, authOptional: true, onAuth: (_a, _s, done) => done(null, { user: "u" }),
        onRcptTo(_a, _s, done) { if (stage === "rcpt") cut(); else done() },
        onData(stream, _s, done) { stream.on("data", c => received += c); stream.on("end", () => stage === "drop" ? cut() : done(Object.assign(Error("no"), { responseCode: 554 }))) } })
      const sockets = new Set<import("node:net").Socket>(), cut = () => sockets.forEach(s => s.destroy())
      server.server.on("connection", s => sockets.add(s)); server.on("error", () => {})
      await new Promise<void>(ready => server.listen(0, "localhost", ready))
      const { port } = server.server.address() as AddressInfo
      const error = await send.sendMail("code", { host: "localhost", port, security: "starttls", username: "u", from: "a@example.com", to: ["b@example.com"] }, "s", "hello").then(() => null, e => e as Error)
      cut(); await new Promise<void>(done => server.close(done))
      assert.equal(error instanceof send.Unconfirmed, unsure, `${stage}: ${error?.message}`); assert.ok(error)
      assert.equal(received.includes("hello"), stage !== "rcpt", `${stage}: ${error.message}`)
    }
  } finally { tls.setDefaultCACertificates(before) }
})

test("一种方式失败后的半小时内，另一种照常按时发送定期报告", async () => {
  const { notifyTick } = await import("../lib/reminders"), { saveReports, REPORT_KINDS } = await settings(), zone = process.env.TZ; process.env.TZ = "Asia/Shanghai"
  try {
    const at = (time: string) => new Date(`2027-03-01T${time}:00+08:00`)
    reply = names(); await bots.addBot(token, "42"); calls = []
    await channels.saveMail({ enabled: true, secret: "x", config: { host: "127.0.0.1", port: 1, security: "ssl", username: "u", from: "a@example.com", to: ["b@example.com"] } })
    await saveReports(form({ ...Object.fromEntries(REPORT_KINDS.map(k => ["time:" + k, "09:10"])), "day:周报": "1", "day:月报": "1", "day:季报": "1", "day:年报": "1", "on:日报": "on", "telegram:日报": "on", "mail:日报": "on", "parts:日报": "待核对" }), new Date("2027-02-28T12:00:00+08:00"))
    await assert.rejects(notifyTick(at("09:00")), /^Error: 邮件：/); assert.equal(calls.length, 1)
    await notifyTick(at("09:10")); assert.equal(calls.length, 2); assert.match(texts()[1], /^OneLedger 日报/)
    const left = () => db.notification.count({ where: { channel: "邮件", sentAt: null, unsureAt: null } })
    assert.equal(await left(), 2, "邮件的两条都留着")
    await assert.rejects(notifyTick(at("09:30")), /邮件/); await notifyTick(at("09:31")); assert.equal(calls.length, 2); assert.equal(await left(), 2)
  } finally { process.env.TZ = zone; if (zone === undefined) delete process.env.TZ }
})
