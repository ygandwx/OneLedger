import { after, before, test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createServer, type Server } from "node:https"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { PrismaClient } from "@prisma/client"
import { ACTIONS, dayOf, listOf, plain, siteUrl, transport } from "../lib/whmcs-api"
import { amountText, chargedFee, compareShare, fitInvoice, invoiceState, invoiceTrouble, leasesFor, left, linePeriod, netOf, oddFee, paidBefore, ratedFee, readLog, sumAmounts, unexplained } from "../lib/whmcs-terms"
import { balances } from "../lib/intercompany"
import { mockStripe, mockWhmcs } from "./whmcs-mock"

const root = mkdtempSync(join(tmpdir(), "oneledger-whmcs-"))
process.env.DATA_DIR = root
process.env.DATABASE_URL = "file:" + join(root, "ledger.db")
process.env.TZ = "Asia/Shanghai"
let db: PrismaClient, server: Server
let lib: typeof import("../lib/whmcs") & Pick<typeof import("../lib/intercompany"), "movements">
const mock = mockWhmcs(), { state } = mock
const fields = { url: "https://my.example.com/billing/clientarea.php", entityId: "co", categoryId: "cat-in-service", websiteId: "", startOn: "2026-12-01", everyHours: "24", identifier: "id-1", secret: "s-1", accessKey: "", name: "" }
function form(values: Record<string, string>) { const data = new FormData(); for (const [key, value] of Object.entries(values)) data.set(key, value); return data }
const save = (values: Record<string, string> = {}, id = "") => db.$transaction(tx => lib.saveSite(tx, id, form({ ...fields, ...values }), "2026-12-27"))
const pending = () => db.whmcsPayment.findMany({ where: lib.waitingPayments, include: { site: true, expense: true }, orderBy: { remoteId: "asc" } })
const suggest = async () => { const rows = await pending(), s = await lib.suggestPayments(db, rows); return new Map(rows.map(r => [r.remoteId, { id: r.id, ...s.get(r.id)! }])) }
const book = async (...ids: number[]) => { const s = await suggest(); return lib.bookPayments(ids.map(id => { const { id: row, cardId, categoryId } = s.get(id)!; return { id: row, cardId, categoryId } })) }
const entryOf = async (remoteId: number) => (await db.whmcsPayment.findFirstOrThrow({ where: { remoteId }, include: { expense: true } })).expense!
let site = ""

before(async () => {
  writeFileSync(join(root, "ledger.db"), "")
  execFileSync("npx", ["prisma", "migrate", "deploy"], { env: process.env, stdio: "pipe" })
  ;({ db } = await import("../lib/db"))
  lib = { ...await import("../lib/whmcs"), movements: (await import("../lib/intercompany")).movements }
  execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-keyout", join(root, "key.pem"), "-out", join(root, "cert.pem"), "-days", "2", "-subj", "/CN=my.example.com", "-addext", "subjectAltName=DNS:my.example.com"], { stdio: "pipe" })
  server = createServer({ key: readFileSync(join(root, "key.pem")), cert: readFileSync(join(root, "cert.pem")) }, mock.handle)
  await new Promise<void>(done => server.listen(0, "127.0.0.1", done))
  transport.options = { ca: readFileSync(join(root, "cert.pem")), port: (server.address() as AddressInfo).port, lookup: (_name, options, callback) => options.all ? (callback as never as (e: null, a: object[]) => void)(null, [{ address: "127.0.0.1", family: 4 }]) : callback(null, "127.0.0.1", 4) }
  await db.entity.createMany({ data: [{ id: "me", type: "个人", name: "本人" }, { id: "co", type: "公司", name: "甲" }] })
  await db.card.createMany({ data: [{ id: "bank", entityId: "co", type: "银行账户", name: "对公户", currency: "HKD", extraCurrencies: "USD" }, { id: "ali", entityId: "me", type: "支付宝", name: "支付宝", currency: "CNY" }, { id: "credit", entityId: "co", type: "信用卡", name: "信用卡", currency: "HKD" }] })
  await db.customer.create({ data: { id: "u1", name: "用户一", email: "one@example.com" } })
  await db.exchangeRate.create({ data: { date: "2026-12-01", base: "USD", quote: "CNY", rate: "7", source: "手动" } })
  mock.invoice(11, 1, "Unpaid", "50.00"); mock.invoice(12, 1, "Paid", "100.00", { datepaid: "2026-12-05 10:00:00", invoicenum: "INV-12", surcharge: "4.00" }); mock.invoice(13, 2, "Paid", "30.00", { paymentmethod: "alipayme" })
  mock.invoice(14, 1, "Paid", "80.00"); mock.invoice(9, 1, "Unpaid", "20.00", { date: "2025-06-01", duedate: "2025-06-08" }); mock.invoice(8, 1, "Paid", "20.00", { date: "2025-06-01", datepaid: "2025-06-02 00:00:00" }); mock.invoice(15, 1, "Draft", "1.00")
  mock.payment(101, 12, "100.00", { fees: "3.20" }); mock.payment(102, 13, "30.00", { userid: "2", gateway: "alipayme", date: "2026-12-06 09:00:00" }); mock.payment(103, 0, "500.00", { userid: "3" }); mock.payment(90, 8, "20.00", { date: "2025-06-02 00:00:00" }); mock.payment(104, 0, "0.00")
})
after(async () => { server.close(); await db.$disconnect(); rmSync(root, { recursive: true, force: true }) })

test("只使用读取类接口，并整理地址、文字、日期和金额", () => {
  assert.ok(ACTIONS.every(a => a.startsWith("Get")))
  assert.deepEqual([siteUrl("my.example.com/billing/"), siteUrl("https://my.example.com/billing/includes/api.php"), siteUrl("https://my.example.com/index.php/login?x=1")], ["https://my.example.com/billing", "https://my.example.com/billing", "https://my.example.com"])
  for (const bad of ["http://my.example.com", "https://10.0.0.1", "https://a:b@my.example.com", "https://localhost"]) assert.throws(() => siteUrl(bad), bad)
  assert.deepEqual([plain("A &amp; B&#039;s<br />x &unknown;"), dayOf("0000-00-00 00:00:00"), dayOf("2026-12-01 01:02:03")], ["A & B's\nx &unknown;", null, "2026-12-01"])
  const lines = JSON.stringify([{ text: "Server", amount: "100" }, { text: "Payment Processing Fee (Alipay)", amount: "2.36" }, { text: "Late Fee", amount: "5" }, { text: "payment processing fee", amount: "1" }])
  assert.deepEqual([chargedFee(lines, "Payment Processing Fee", "108.36", "108.36", "USD"), chargedFee(lines, "Payment Processing Fee", "54.18", "108.36", "USD"), chargedFee("", "x", "1", "1", "USD"), ratedFee({ feeRate: "2.9", feeFixed: "0.3" }, "200", "USD")], ["3.36", "1.68", "0", "6.1"])
  // A part of a fee in yen has no decimals either.
  assert.equal(chargedFee(JSON.stringify([{ text: "Payment Processing Fee", amount: "37" }]), "Payment Processing Fee", "333", "1000", "JPY"), "12")
  assert.deepEqual([oddFee("1", "2"), oddFee("30", "60"), oddFee("200", "4000"), oddFee("1000", "4000")], [false, true, false, true])
  assert.deepEqual([amountText("1,234.50"), amountText(null), amountText(15.95)], ["1234.5", "0", "15.95"])
  assert.throws(() => amountText("12abc"), /无法识别/)
  assert.deepEqual([listOf({ a: "" }, "a", "b"), listOf({ a: { b: { id: 1 } } }, "a", "b"), listOf({ a: { b: { 0: { id: 1 }, 1: { id: 2 } } } }, "a", "b").length], [[], [{ id: 1 }], 2])
  assert.deepEqual([invoiceState({ status: "Unpaid", dueOn: "2026-12-01" }, "2026-12-02"), left({ total: "50", received: "20" }), unexplained({ status: "Paid", total: "50", received: "50" }), sumAmounts([{ amount: "0.1", currency: "USD" }, { amount: "0.2", currency: "USD" }])], ["已逾期", "30", false, ["0.30 USD"]])
})

test("保存站点，并说明连接失败的原因", async () => {
  await assert.rejects(save({ entityId: "x" }), /归属主体/)
  await assert.rejects(save({ startOn: "2027-01-01" }), /起始日期/)
  const row = await save(); site = row.id
  assert.deepEqual([row.url, row.name, row.entityId], ["https://my.example.com/billing", "my.example.com", "co"])
  await assert.rejects(save(), /已经添加过/)
  await assert.rejects(save({ url: "https://evil.example.net", secret: "" }, site), /重新填写接口密钥/)
  assert.equal((await save({ secret: "", name: "站点" }, site)).secret, "s-1")
  const reason = async (refuse: string) => { state.refuse = refuse; try { return await lib.testSite(await db.whmcsSite.findUniqueOrThrow({ where: { id: site } })).then(() => "", e => e.message as string) } finally { state.refuse = "" } }
  assert.match(await reason("Invalid IP 203.0.113.9"), /IP 203\.0\.113\.9/)
  assert.match(await reason("Authentication Failed"), /标识或密钥不正确/)
  assert.match(await reason("html"), /防火墙/)
  assert.match(await reason("move"), /跳转到 https:\/\/other\.example\.com\/billing，/)
  for (const action of ACTIONS) { state.denied = [action]; assert.match(await reason(""), new RegExp(`没有 ${action} 权限`)) }
  state.denied = []
  assert.match(await lib.testSite(await db.whmcsSite.findUniqueOrThrow({ where: { id: site } })), /7 份账单、3 个客户/)
  const options = transport.options; transport.options = { ...options, ca: undefined }
  assert.match(await reason(""), /证书无效/); transport.options = options
})

test("填成后台地址时找到正确的地址，每次测试都记入日志", async () => {
  const row = () => db.whmcsSite.findUniqueOrThrow({ where: { id: site } }), put = async (url: string) => { await db.whmcsSite.update({ where: { id: site }, data: { url } }); return row() }, good = "https://my.example.com/billing"
  assert.match(await lib.testSite(await put(good + "/admin/x")), /地址已自动改为 https:\/\/my\.example\.com\/billing，共/)
  assert.equal((await row()).url, good)
  // The right place is kept even when WHMCS refuses for another reason.
  state.refuse = "Invalid IP 172.68.1.1"
  await assert.rejects(lib.testSite(await put(good + "/admin")), /地址已自动改为 .*Cloudflare 的 IP 172\.68\.1\.1.*不要把它加入白名单/)
  state.refuse = ""
  assert.equal((await row()).url, good)
  // Nothing above answers as WHMCS, so the address stays as it was typed.
  await assert.rejects(lib.testSite(await put("https://my.example.com/elsewhere/a")), /没有 WHMCS 接口/)
  assert.equal((await row()).url, "https://my.example.com/elsewhere/a")
  const log = readLog((await row()).log)
  assert.deepEqual([log.slice(0, 3).map(l => l.ok), log[0].what, log.length <= 30, /没有 WHMCS 接口/.test((await row()).lastError)], [[false, false, true], "测试连接", true, true])
  await lib.testSite(await put(good))
  assert.equal((await row()).lastError, "")
})

test("同步待支付和已支付账单、收付款与客户，多页也能取全", async () => {
  state.page = 2
  const [first, same] = await Promise.all([lib.syncSite(site), lib.syncSite(site)])
  state.page = 250
  assert.equal(first, same)
  assert.deepEqual(first, { invoices: 5, payments: 3, booked: 0, waiting: 3 })
  assert.deepEqual((await db.whmcsInvoice.findMany({ orderBy: { remoteId: "asc" } })).map(i => [i.remoteId, i.status, i.total, i.received, i.paidOn]), [[9, "Unpaid", "20", "0", null], [11, "Unpaid", "50", "0", null], [12, "Paid", "100", "100", "2026-12-05"], [13, "Paid", "30", "30", null], [14, "Paid", "80", "0", null]])
  assert.deepEqual(JSON.parse((await db.whmcsInvoice.findFirstOrThrow({ where: { remoteId: 12 } })).items), [{ text: "Server #12\nMonthly", amount: "100" }, { text: "Payment Processing Fee (Credit Card)", amount: "4" }])
  assert.deepEqual((await db.whmcsClient.findMany({ orderBy: { remoteId: "asc" } })).map(c => [c.company || c.name, c.customerId]), [["Example & Sons Ltd", "u1"], ["测试 二", null], ["No Invoice", null]])
  assert.deepEqual((await pending()).map(p => [p.remoteId, p.currency, p.date]), [[101, "USD", "2026-12-05"], [102, "USD", "2026-12-06"], [103, "HKD", "2026-12-05"]])
  assert.deepEqual(await lib.syncSite(site), { invoices: 0, payments: 0, booked: 0, waiting: 3 })
  assert.equal(await db.expense.count(), 0)
})

test("按支付方式入账，手续费单列，个人账户记为代收", async () => {
  const gateways = await db.whmcsGateway.findMany(), gateway = (module: string) => "card:" + gateways.find(g => g.module === module)!.id
  await assert.rejects(book(101), /选择收款账户/)
  await assert.rejects(db.$transaction(tx => lib.saveGatewayCards(tx, site, form({ [gateway("stripe")]: "credit" }))), /有效的收款账户/)
  const set = (values: Record<string, string>) => db.$transaction(tx => lib.saveGatewayCards(tx, site, form({ [gateway("stripe")]: "bank", [gateway("alipayme")]: "ali", ...values }))), field = (name: string) => gateway("stripe").replace("card:", name + ":")
  // The invoice says what the client was charged. What the platform keeps is taken to be the same until its own rate is known.
  await set({})
  const fees = async () => { const { fee, charged, doubt } = (await suggest()).get(101)!; return [fee, charged, doubt] }
  assert.deepEqual(await fees(), ["4", "4", ""])
  await assert.rejects(set({ [field("from")]: "费率" }), /请填写.*费率/)
  await assert.rejects(set({ [field("from")]: "费率", [field("rate")]: "80" }), /请填写.*费率/)
  await set({ [field("from")]: "费率", [field("rate")]: "3.4", [field("fixed")]: "0.3" })
  assert.deepEqual(await fees(), ["3.7", "4", ""])
  await set({ [field("from")]: "费率", [field("rate")]: "25" })
  assert.match((await fees())[2], /占收款的 25%/)
  await assert.rejects(lib.bookPayments([{ id: (await suggest()).get(101)!.id, cardId: "bank", categoryId: "cat-in-service", fee: "100" }]), /没有到账金额/)
  await assert.rejects(lib.bookPayments([{ id: (await suggest()).get(101)!.id, cardId: "bank", categoryId: "cat-in-service", fee: "-1" }]), /不能是负数/)
  // Typed over by hand, and taken back.
  await lib.bookPayments([{ id: (await suggest()).get(101)!.id, cardId: "bank", categoryId: "cat-in-service", fee: "3.51" }])
  assert.deepEqual([(await entryOf(101)).fee, /向客户收取手续费 4\.00 USD/.test((await entryOf(101)).notes)], [351n, true])
  // Taken back, it pays for nothing any more.
  const deal = await db.contract.create({ data: { title: "合同", entityId: (await entryOf(101)).ownerId, ourName: "甲", otherName: "乙", fees: { create: { direction: "收入", kind: "安装费", title: "安装费", amount: 100n, currency: "USD", payments: { create: { expenseId: (await entryOf(101)).id, amount: 100n } } } } } })
  await db.$transaction(async tx => lib.undoPayment(tx, (await tx.whmcsPayment.findFirstOrThrow({ where: { remoteId: 101 } })).id))
  assert.equal(await db.termPayment.count(), 0); await db.contract.delete({ where: { id: deal.id } })
  await db.whmcsInvoice.updateMany({ where: { remoteId: 12 }, data: { itemStamp: "old" } })
  await set({ [field("from")]: "账单" })
  assert.match((await suggest()).get(101)!.problem, /明细还没有取到/)
  await lib.syncSite(site)
  await set({ [field("from")]: "WHMCS" })
  assert.equal(await book(101, 102), 2)
  const [card, private_] = [await entryOf(101), await entryOf(102)]
  assert.deepEqual([card.kind, card.date, card.bookedAmount, card.fee, card.bookedCurrency, card.counterparty, card.orderNumber, card.ownerId, card.payerId, card.status], ["收入", "2026-12-05", 10000n, 320n, "USD", "Example & Sons Ltd", "tx_101", "co", "co", "已入账"])
  assert.match(card.notes, /账单 INV-12/)
  assert.deepEqual([private_.originalAmount, private_.originalCurrency, private_.bookedAmount, private_.bookedCurrency, private_.walletId, private_.payerId, private_.ownerId], [3000n, "USD", 21000n, "CNY", "ali", "me", "co"])
  // The person now owes the company what arrived on the private account.
  assert.deepEqual(balances((await lib.movements(db)).list), [{ creditorId: "co", debtorId: "me", currency: "CNY", amount: 21000n }])
  assert.equal(await lib.syncSite(site).then(r => r.waiting), 1)
  assert.equal(await db.expense.count({ where: { deleted: false } }), 2)
  await assert.rejects(lib.bookPayments([{ id: (await db.whmcsPayment.findFirstOrThrow({ where: { remoteId: 101 } })).id, cardId: "bank", categoryId: "cat-in-service" }]), /刚刚处理过/)
})

test("退款记在原收入下，部分退款不会超过原金额", async () => {
  mock.payment(105, 12, "0.00", { amountout: "40.00", refundid: "101", date: "2026-12-10 00:00:00", transid: "re_1" })
  mock.payment(106, 12, "0.00", { amountout: "60.00", date: "2026-12-11 00:00:00", transid: "re_2" })
  mock.payment(107, 0, "0.00", { amountout: "5.00", userid: "0", currency: "2", date: "2026-12-11 00:00:00" })
  await lib.syncSite(site)
  const s = await suggest()
  assert.match(s.get(107)!.problem, /找不到原来的收款/)
  // 106 does not name its payment, but its invoice was paid only once.
  assert.equal(await book(105, 106), 2)
  const [one, two, source] = [await entryOf(105), await entryOf(106), await entryOf(101)]
  assert.deepEqual([one.bookedAmount, two.bookedAmount, one.refundOfId, two.refundOfId, one.status], [-4000n, -6000n, source.id, source.id, "已退款"])
  mock.payment(108, 12, "0.00", { amountout: "1.00", refundid: "101", date: "2026-12-12 00:00:00" })
  await lib.syncSite(site)
  await assert.rejects(book(108), /超过原收款/)
  await assert.rejects(book(107), /不能入账/)
  await db.$transaction(tx => lib.ignorePayments(tx, [s.get(107)!.id]))
  const id = (await db.whmcsPayment.findFirstOrThrow({ where: { remoteId: 101 } })).id
  await assert.rejects(db.$transaction(tx => lib.undoPayment(tx, id)), /先撤销退款/)
})

test("认出已经登记过的收入，可以对应而不重复入账", async () => {
  await db.expense.create({ data: { id: "bankrow", kind: "收入", date: "2026-12-07", payerId: "co", ownerId: "co", cardId: "bank", categoryId: "cat-in-other", counterparty: "NO INVOICE", originalAmount: 50000n, originalCurrency: "HKD", bookedAmount: 50000n, bookedCurrency: "HKD", status: "已入账" } })
  const found = (await suggest()).get(103)!
  assert.deepEqual([found.matchId, /可能|已有同一笔/.test(found.duplicate)], ["bankrow", true])
  await db.$transaction(tx => lib.linkPayment(tx, found.id, "bankrow"))
  await assert.rejects(db.$transaction(tx => lib.linkPayment(tx, found.id, "bankrow")), /刷新核对/)
  await db.$transaction(tx => lib.undoPayment(tx, found.id))
  assert.equal((await db.expense.findUniqueOrThrow({ where: { id: "bankrow" } })).deleted, false)
  await db.$transaction(tx => lib.linkPayment(tx, found.id, "bankrow"))
})

test("自动入账只处理没有疑问的，移除过的不会再次入账", async () => {
  await save({ autoBook: "on", name: "站点" }, site)
  mock.payment(109, 11, "50.00"); mock.payment(110, 11, "10.00", { gateway: "" }); mock.payment(111, 0, "7.00", { currency: "1", userid: "0", transid: "tx_111", fees: "-1.00" })
  state.invoices.find(i => i.id === 11)!.status = "Paid"
  const result = await lib.syncSite(site)
  assert.equal(result.booked, 1)
  assert.equal((await db.whmcsInvoice.findFirstOrThrow({ where: { remoteId: 11 } })).status, "Paid")
  assert.deepEqual([(await suggest()).get(110)!.cardId, /负数/.test((await suggest()).get(111)!.doubt)], ["", true])
  await db.expense.update({ where: { id: (await entryOf(109)).id }, data: { deleted: true } })
  assert.equal((await lib.syncSite(site)).booked, 0)
  assert.equal((await suggest()).get(109)!.removed, true)
  await book(109)
})

test("WHMCS 里后来的修改和删除会提示，不会改动已入账的收入", async () => {
  state.payments.find(p => p.id === "109")!.amountin = "45.00"
  state.payments.splice(state.payments.findIndex(p => p.id === "102"), 1); state.payments.splice(state.payments.findIndex(p => p.id === "110"), 1)
  state.invoices.splice(state.invoices.findIndex(i => i.id === 9), 1)
  await lib.syncSite(site)
  const row = (remoteId: number) => db.whmcsPayment.findFirst({ where: { remoteId } })
  assert.match((await row(109))!.alert, /收款 50 → 45/)
  assert.match((await row(102))!.alert, /已删除/)
  assert.equal(await row(110), null)
  assert.equal((await entryOf(109)).bookedAmount, 5000n)
  assert.equal((await db.whmcsInvoice.findFirstOrThrow({ where: { remoteId: 9 } })).gone, true)
})

test("取不全时不更新，失败会记下原因，每天提醒，成功后消除", async () => {
  const before = await db.whmcsInvoice.count({ where: { gone: true } })
  state.refuse = "Invalid IP 203.0.113.9"
  await assert.rejects(lib.syncSite(site), /203\.0\.113\.9/)
  assert.match(lib.siteProblem(await db.whmcsSite.findUniqueOrThrow({ where: { id: site } })), /同步失败/)
  assert.deepEqual(readLog((await db.whmcsSite.findUniqueOrThrow({ where: { id: site } })).log).slice(0, 1).map(l => [l.what, l.ok]), [["手动同步", false]])
  const { runDaily } = await import("../lib/reminders")
  await runDaily()
  assert.equal(await db.notification.count({ where: { itemType: lib.WHMCS_NOTICE, channel: "站内", read: false } }), 1)
  // Not due again yet: the last attempt counts, not the last success.
  const asked = state.seen.length
  await lib.syncDue(); assert.equal(state.seen.length, asked)
  state.refuse = ""
  await lib.syncDue(Date.now() + 24 * 3600000)
  assert.ok(state.seen.length > asked)
  assert.deepEqual(readLog((await db.whmcsSite.findUniqueOrThrow({ where: { id: site } })).log).slice(0, 1).map(l => [l.what, l.ok]), [["自动同步", true]])
  assert.deepEqual([(await db.whmcsSite.findUniqueOrThrow({ where: { id: site } })).lastError, await db.notification.count({ where: { itemType: lib.WHMCS_NOTICE, read: false, channel: "站内" } }), await db.whmcsInvoice.count({ where: { gone: true } })], ["", 0, before])
})

test("关联或新建用户，删除站点保留已入账的收入", async () => {
  const client = await db.whmcsClient.findFirstOrThrow({ where: { remoteId: 2 } }), entries = await db.expense.count({ where: { deleted: false } })
  await db.$transaction(tx => lib.linkClient(tx, client.id, "new"))
  assert.equal((await db.customer.findFirstOrThrow({ where: { email: "two@example.com" } })).name, "测试 二")
  await db.$transaction(tx => lib.deleteSite(tx, site))
  assert.deepEqual([await db.whmcsInvoice.count(), await db.whmcsPayment.count(), await db.expense.count({ where: { deleted: false } })], [0, 0, entries])
})

test("重新添加站点后，记过的收款和退款都不会重复入账", async () => {
  const live = { deleted: false }, before = await db.expense.count({ where: live })
  state.invoices.length = state.payments.length = 0
  mock.payment(201, 0, "100.00", { userid: "3", date: "2026-12-14 10:00:00" }); mock.payment(202, 0, "0.00", { userid: "3", amountout: "40.00", refundid: "201", date: "2026-12-15 10:00:00", transid: "re_202" })
  mock.payment(203, 0, "0.00", { userid: "3", amountout: "10.00", refundid: "201", date: "2026-12-16 10:00:00", transid: "" })
  const connect = async (autoBook: string) => {
    if (site) await db.whmcsSite.deleteMany()
    site = await save({ autoBook }).then(async () => (await db.whmcsSite.findFirstOrThrow()).id); await lib.syncSite(site)
    await db.whmcsGateway.updateMany({ where: { siteId: site, module: "stripe" }, data: { cardId: "bank" } }); return lib.syncSite(site)
  }
  await connect(""); assert.equal(await book(201, 202, 203), 3)
  const [income, refund] = [await entryOf(201), await entryOf(202)]
  // Added again: the income is recognised, and its refunds wait for it.
  assert.equal((await connect("on")).booked, 0)
  let s = await suggest()
  assert.deepEqual([s.get(201)!.matchId, s.get(202)!.matchId, /先核对那一笔/.test(s.get(202)!.duplicate)], [income.id, "", true])
  await assert.rejects(db.$transaction(tx => lib.linkPayment(tx, s.get(202)!.id, refund.id)), /刷新核对/)
  await db.$transaction(tx => lib.linkPayment(tx, s.get(201)!.id, income.id))
  // Booking by itself leaves both refunds alone, and a new one of the same amount is told apart by its number.
  mock.payment(204, 0, "0.00", { userid: "3", amountout: "40.00", refundid: "201", date: "2026-12-14 12:00:00", transid: "re_204" })
  assert.equal((await lib.syncSite(site)).booked, 1)
  s = await suggest()
  assert.deepEqual([s.get(202)!.matchId, /已有同一笔退款/.test(s.get(202)!.duplicate), /已有同一笔退款/.test(s.get(203)!.duplicate), s.has(204)], [refund.id, true, true, false])
  await assert.rejects(db.$transaction(tx => lib.linkPayment(tx, s.get(202)!.id, "bankrow")), /刷新核对/)
  for (const id of [202, 203]) await db.$transaction(tx => lib.linkPayment(tx, s.get(id)!.id, s.get(id)!.matchId))
  assert.equal(await db.expense.count({ where: live }), before + 4)
})

test("退款的手续费先核对，可以修改，退回的不超过原来扣除的", async () => {
  mock.payment(221, 0, "200.00", { userid: "3", date: "2026-12-18 10:00:00", fees: "7.10" }); mock.payment(222, 0, "0.00", { userid: "3", amountout: "52.00", refundid: "221", fees: "-30.00", date: "2026-12-19 10:00:00", transid: "re_222" })
  mock.payment(223, 0, "0.00", { userid: "3", amountout: "20.00", refundid: "221", fees: "30.00", date: "2026-12-19 11:00:00", transid: "re_223" })
  await save({ autoBook: "on" }, site)
  const from = async (feeFrom: string) => { await db.whmcsGateway.updateMany({ where: { siteId: site, module: "stripe" }, data: { feeFrom } }) }
  await from("WHMCS")
  assert.equal((await lib.syncSite(site)).booked, 1)
  let s = await suggest()
  assert.match(s.get(222)!.doubt, /退回手续费 30\.00/); assert.match(s.get(223)!.doubt, /占退款的 150%/)
  const choice = (id: number, fee?: string) => { const { id: row, cardId, categoryId } = s.get(id)!; return [{ id: row, cardId, categoryId, ...(fee !== undefined && { fee }) }] }
  await assert.rejects(lib.bookPayments(choice(222)), /超过原来扣除/)
  await assert.rejects(lib.bookPayments(choice(222, "x")), /手续费/)
  await lib.bookPayments(choice(222, "-1.85"))
  assert.deepEqual([(await entryOf(222)).fee, (await entryOf(222)).bookedAmount], [-185n, -5200n])
  // Unless its record is what counts, the fee WHMCS keeps for a refund is left out.
  await from("账单"); s = await suggest()
  assert.deepEqual([s.get(223)!.fee, s.get(223)!.doubt], ["0", ""])
  await lib.bookPayments(choice(223)); await save({ autoBook: "" }, site)
})

test("同额收款各自对应自己的记录", async () => {
  mock.payment(211, 0, "77.00", { userid: "3", date: "2026-12-20 10:00:00" }); mock.payment(212, 0, "77.00", { userid: "3", date: "2026-12-21 10:00:00" })
  await save({ autoBook: "" }, site); await lib.syncSite(site)
  const entry = await db.expense.create({ data: { kind: "收入", date: "2026-12-21", payerId: "co", ownerId: "co", cardId: "bank", categoryId: "cat-in-service", originalAmount: 7700n, originalCurrency: "HKD", bookedAmount: 7700n, bookedCurrency: "HKD", orderNumber: "tx_212", status: "已入账" } })
  const s = await suggest()
  assert.deepEqual([s.get(211)!.duplicate, s.get(212)!.matchId], ["", entry.id])
})

test("更正的支付方式和手续费不被同步覆盖", async () => {
  await db.card.create({ data: { id: "coin", entityId: "me", type: "交易所账户", name: "交易所", currency: "USD" } })
  mock.payment(231, 0, "600.00", { userid: "3", date: "2026-12-22 10:00:00", fees: "10.00" }); mock.payment(232, 0, "300.00", { userid: "3", date: "2026-12-22 11:00:00" })
  await db.exchangeRate.create({ data: { date: "2026-12-22", base: "USD", quote: "HKD", rate: "8", source: "手动" } })
  await lib.syncSite(site)
  const wallet = await db.whmcsGateway.create({ data: { siteId: site, module: "cryptox", name: "虚拟货币", cardId: "coin" } }), choice = site + " cryptox"
  const change = (ids: string[], to: string) => db.$transaction(tx => lib.changeMethod(tx, ids, to)), keep = (id: string, fee: string) => db.$transaction(tx => lib.keepFee(tx, id, fee))
  let s = await suggest()
  const one = s.get(231)!.id, two = s.get(232)!.id
  await assert.rejects(change([], choice), /勾选/); await assert.rejects(change([one], site + " nothing"), /选择支付方式/); await assert.rejects(change([one, "gone"], choice), /刷新核对/)
  await change([one], choice); await keep(two, "20.00")
  for (const bad of ["-1", "300.00", "x"]) await assert.rejects(keep(two, bad))
  // The other side changes something else about both, which must not undo what was corrected.
  for (const id of [231, 232]) state.payments.find(p => Number(p.id) === id)!.description = "Changed"
  await lib.syncSite(site)
  s = await suggest()
  assert.deepEqual([s.get(231)!.cardId, s.get(232)!.fee, s.get(232)!.doubt], ["coin", "20.00", ""])
  assert.deepEqual((await db.whmcsPayment.findMany({ where: { id: { in: [one, two] } }, orderBy: { remoteId: "asc" } })).map(p => [p.gateway, p.gatewayAs, p.description]), [["stripe", "cryptox", "Changed"], ["stripe", "", "Changed"]])
  await book(231, 232)
  assert.deepEqual([(await entryOf(231)).payerId, (await entryOf(231)).ownerId, (await entryOf(232)).fee], ["me", "co", 2000n])
  await assert.rejects(change([one], choice), /刷新核对/)
  await db.$transaction(tx => lib.undoPayment(tx, one)); await change([one], site + " stripe"); await db.$transaction(tx => lib.undoPayment(tx, two)); await keep(two, "")
  assert.deepEqual((await db.whmcsPayment.findMany({ where: { id: { in: [one, two] } } })).map(p => p.gatewayAs + p.feeAs), ["", ""])
  await db.whmcsGateway.delete({ where: { id: wallet.id } })
})

test("以 Stripe 实收的币种、金额和扣费入账", async () => {
  const { stripeTransport } = await import("../lib/stripe-api"), stripe = mockStripe()
  const other = createServer({ key: readFileSync(join(root, "key.pem")), cert: readFileSync(join(root, "cert.pem")) }, stripe.handle)
  await new Promise<void>(done => other.listen(0, "127.0.0.1", done))
  // The certificate of the mock is made out to another name.
  stripeTransport.options = { ...transport.options, port: (other.address() as AddressInfo).port, servername: "my.example.com", checkServerIdentity: () => undefined }
  const gateway = (await db.whmcsGateway.findFirstOrThrow({ where: { siteId: site, module: "stripe" } })).id, mode = (from: string) => db.$transaction(tx => lib.saveGatewayCards(tx, site, form({ ["card:" + gateway]: "bank", ["from:" + gateway]: from })))
  const usd = (id: number, amount: string, extra = {}) => mock.payment(id, 0, amount, { userid: "2", currency: "1", date: "2026-12-24 10:00:00", ...extra })
  try {
    await assert.rejects(mode("Stripe"), /先在下方填写 Stripe 密钥/)
    await assert.rejects(save({ stripeKey: "sk_" + "live_inventedinvented" }, site), /权限完整/)
    await assert.rejects(save({ stripeKey: "hello" }, site), /rk_live_/)
    const row = await save({ stripeKey: "rk_test_wrongwrong" }, site)
    await assert.rejects(lib.testSite(row), /Stripe 密钥不正确/)
    assert.match(await lib.testSite(await save({ stripeKey: stripe.state.key }, site)), /Stripe 连接正常/)
    // By charge number, by balance transaction, by card, and by invoice; one more that Stripe does not know.
    usd(301, "100.00", { transid: "ch_a" }); usd(302, "200.00", { transid: "txn_ch_b" }); usd(303, "300.00", { transid: "pm_c" }); mock.payment(304, 9304, "400.00", { userid: "2", currency: "1", date: "2026-12-24 10:00:00", transid: "odd" }); usd(305, "500.00", { transid: "gone" })
    stripe.charge("ch_a", "2026-12-24", 80000, 3000); const b = stripe.charge("ch_b", "2026-12-24", 160000, 6000); stripe.charge("ch_c", "2026-12-24", 240000, 9000, { payment_method: "pm_c" })
    // The client's first try for this invoice was given back at once.
    stripe.refund(stripe.charge("ch_first", "2026-12-24", 310000, 0, { description: "Example Invoice 9304" }), "re_first", 310000)
    const d = stripe.charge("ch_d", "2026-12-24", 320000, 12000, { description: "Example Invoice 9304" }); stripe.charge("ch_no", "2026-12-24", 400000, 0, { paid: false, balance_transaction: null })
    // A quarter goes back with a record in WHMCS, and a little of another without one.
    usd(306, "0.00", { amountout: "50.00", transid: "re_b", refundid: "302" }); stripe.refund(b, "re_b", 40000); stripe.refund(d, "re_d", 2000)
    await lib.syncSite(site)
    let s = await suggest()
    await db.$transaction(tx => lib.keepFee(tx, s.get(301)!.id, "9.00"))
    await mode("Stripe"); s = await suggest()
    assert.match(s.get(301)!.problem, /还没有从 Stripe/); assert.equal((await pending()).find(p => p.remoteId === 301)!.feeAs, "")
    await assert.rejects(db.$transaction(tx => lib.keepFee(tx, s.get(301)!.id, "9.00")), /先同步/)
    await assert.rejects(save({ dropStripeKey: "on" }, site), /请先改掉/)
    stripe.state.page = 2; stripe.state.seen = []
    await lib.syncSite(site); s = await suggest()
    assert.deepEqual([...new Set(stripe.state.seen)], ["GET /v1/charges"]); assert.ok(stripe.state.seen.length > 1)
    assert.deepEqual([301, 302, 303, 304].map(id => [s.get(id)!.problem, s.get(id)!.fee]), [["", "30"], ["", "60"], ["", "90"], ["", "120"]])
    assert.match(s.get(305)!.problem, /核对交易号/)
    await book(301, 302, 303, 304, 306)
    const entries = await Promise.all([301, 302, 304, 306].map(entryOf))
    assert.deepEqual(entries.map(e => [e.originalCurrency, e.originalAmount, e.bookedAmount, e.fee]), [["HKD", 80000n, 80000n, 3000n], ["HKD", 160000n, 160000n, 6000n], ["HKD", 318000n, 318000n, 12000n], ["HKD", -40000n, -40000n, 0n]])
    assert.match(entries[0].notes, /WHMCS 金额 100\.00 USD/)
    // Something given back later is pointed out, and the entry is left alone.
    stripe.refund(d, "re_late", 8000); await lib.syncSite(site)
    const late = await db.whmcsPayment.findFirstOrThrow({ where: { remoteId: 304 } })
    assert.match(late.alert, /3,180\.00 HKD → 3,100\.00 HKD/); assert.equal((await entryOf(304)).bookedAmount, 318000n)
    // WHMCS learns of that one, which belongs beside the entry as it stands.
    usd(308, "0.00", { amountout: "10.00", transid: "re_late", refundid: "304" }); await lib.syncSite(site); s = await suggest()
    assert.deepEqual([s.get(308)!.problem, (await db.whmcsPayment.findFirstOrThrow({ where: { remoteId: 304 } })).alert], ["", ""])
    // And of the first one, which the entry is already without. A share taken again would be too much.
    usd(309, "0.00", { amountout: "2.50", transid: "re_d", refundid: "304" }); await lib.syncSite(site); s = await suggest()
    assert.match(s.get(309)!.problem, /可能已经扣掉这笔退款/); await assert.rejects(book(309), /可能已经扣掉/)
    // Taken back and booked together, all are right.
    await db.$transaction(tx => lib.undoPayment(tx, late.id)); await book(304, 308, 309)
    assert.deepEqual((await Promise.all([304, 308, 309].map(entryOf))).map(e => e.originalAmount), [320000n, -8000n, -2000n])
    // One card for two invoices, the first given back; and a card that names no invoice.
    for (const [id, invoice] of [[311, 9311], [312, 9312]]) mock.payment(id, invoice, "100.00", { userid: "2", currency: "1", date: "2026-12-24 10:00:00", transid: "pm_same" })
    stripe.refund(stripe.charge("ch_one", "2026-12-24", 70000, 0, { payment_method: "pm_same", description: "Example Invoice 9311" }), "re_one", 70000); stripe.charge("ch_two", "2026-12-24", 90000, 100, { payment_method: "pm_same", description: "Example Invoice 9312" })
    for (const id of [313, 314]) usd(id, "100.00", { transid: "pm_bare" })
    stripe.refund(stripe.charge("ch_three", "2026-12-24", 71000, 0, { payment_method: "pm_bare" }), "re_three", 71000); stripe.charge("ch_four", "2026-12-24", 91000, 0, { payment_method: "pm_bare" })
    await lib.syncSite(site); s = await suggest()
    const amountOf = async (id: number) => (await db.whmcsPayment.findFirstOrThrow({ where: { remoteId: id } })).actualAmount
    assert.deepEqual(await Promise.all([311, 312, 313, 314].map(amountOf)), ["0", "900", "", ""])
    assert.match(s.get(311)!.problem, /全部退回/); assert.equal(s.get(312)!.problem, ""); assert.match(s.get(313)!.problem, /核对交易号/)
    // Booked in the currency of WHMCS while Stripe did not count, which is pointed out once it does.
    await mode("账单"); await book(312); assert.equal((await entryOf(312)).originalCurrency, "USD")
    await mode("Stripe"); await lib.syncSite(site)
    const alertOf = async (id: number) => (await db.whmcsPayment.findFirstOrThrow({ where: { remoteId: id } })).alert
    assert.match(await alertOf(312), /900\.00 HKD.*请撤销后重新入账/); assert.deepEqual([await alertOf(304), await alertOf(308), await alertOf(301)], ["", "", ""])
    // Income registered by hand, already without what went back, is not reduced again.
    usd(321, "400.00", { transid: "ch_own" }); stripe.refund(stripe.charge("ch_own", "2026-12-24", 320000, 0), "re_own", 80000); await lib.syncSite(site); s = await suggest()
    const own = await db.expense.create({ data: { kind: "收入", date: "2026-12-24", payerId: "co", ownerId: "co", cardId: "bank", categoryId: "cat-in-service", originalAmount: 240000n, originalCurrency: "HKD", bookedAmount: 240000n, bookedCurrency: "HKD", status: "已入账" } })
    await db.$transaction(tx => lib.linkPayment(tx, s.get(321)!.id, own.id))
    usd(322, "0.00", { amountout: "100.00", transid: "re_own", refundid: "321" }); await lib.syncSite(site); s = await suggest()
    assert.match(s.get(322)!.problem, /自己登记的收入/)
    // What Stripe charges on its own, one entry a month.
    stripe.fee("txn_f1", "2026-11-30", 100); stripe.fee("txn_f2", "2026-12-02", 200); stripe.fee("txn_f3", "2026-12-03", 300)
    await lib.syncSite(site); assert.equal(await db.stripeFee.count(), 0)
    await save({ stripeFees: "on" }, site); await lib.syncSite(site)
    const spent = () => db.expense.findMany({ where: { counterparty: "Stripe" }, orderBy: { date: "asc" } })
    let costs = await spent()
    assert.deepEqual(costs.map(e => [e.date, e.kind, e.originalAmount, e.originalCurrency, e.bookedAmount, e.categoryId, e.ownerId, e.orderNumber]), [["2026-12-03", "支出", 500n, "HKD", 500n, "cat-fees", "co", "txn_f2"]])
    assert.match(costs[0].notes, /共 2 次：Radar。/)
    stripe.fee("txn_f4", "2026-12-05", 50); await lib.syncSite(site); await lib.syncSite(site); costs = await spent()
    assert.deepEqual(costs.map(e => [e.date, e.originalAmount]), [["2026-12-05", 550n]])
    // Removed and added again, the site finds its entry, though more was charged in between.
    await db.stripeFee.deleteMany(); stripe.fee("txn_g1", "2026-12-05", 25); await lib.syncSite(site)
    assert.deepEqual((await spent()).map(e => e.originalAmount), [575n])
    // Reading from the middle of a month changes nothing about its entry, for a site added again as well.
    const from = (startOn: string) => db.whmcsSite.update({ where: { id: site }, data: { startOn } })
    await from("2026-12-04"); await lib.syncSite(site); await db.stripeFee.deleteMany(); await lib.syncSite(site)
    stripe.fee("txn_g3", "2026-12-06", 25); await lib.syncSite(site)
    assert.deepEqual((await spent()).map(e => e.originalAmount), [600n])
    await from("2026-12-01")
    // A note or date of one's own stays while the amount goes on.
    await db.expense.update({ where: { id: costs[0].id }, data: { notes: "自己的备注", date: "2026-12-31" } }); stripe.fee("txn_g2", "2026-12-06", 25); await lib.syncSite(site)
    assert.deepEqual((await spent()).map(e => [e.originalAmount, e.notes, e.date]), [[625n, "自己的备注", "2026-12-31"]])
    // Changed or removed by hand, it stays that way.
    await db.expense.update({ where: { id: costs[0].id }, data: { originalAmount: 999n } }); stripe.fee("txn_f5", "2026-12-06", 50); await lib.syncSite(site)
    assert.deepEqual((await spent()).map(e => e.originalAmount), [999n])
    await db.expense.update({ where: { id: costs[0].id }, data: { deleted: true } }); stripe.fee("txn_f6", "2026-12-07", 50); await lib.syncSite(site)
    assert.deepEqual((await spent()).map(e => e.deleted), [true])
    // Trouble with Stripe is told, while the payments of WHMCS still arrive.
    stripe.state.refuse = 403; usd(307, "10.00")
    await assert.rejects(lib.syncSite(site), /WHMCS 已同步，但 Stripe 密钥缺少权限/)
    assert.ok((await pending()).some(p => p.remoteId === 307))
  } finally { other.close(); await db.whmcsGateway.update({ where: { id: gateway }, data: { feeFrom: "账单" } }); await save({ dropStripeKey: "on" }, site) }
})

test("账单明细里的账期，与租用到期日对得上时算出新到期日", () => {
  const period = (text: string) => { const p = linePeriod(text); return p && [p.from, p.to] }
  assert.deepEqual([period("Server - a.example.com (08/01/2027 - 07/02/2027)\nOS"), period("Server (01/08/2027 - 02/07/2027)"), period("Server (2027-01-08 - 2027-02-07)")], [["2027-01-08", "2027-02-07"], ["2027-01-08", "2027-02-07"], ["2027-01-08", "2027-02-07"]])
  // A broken month reads one way only; without that the order stays unknown.
  assert.deepEqual([period("x (27/08/2026 - 01/10/2026)"), period("x (01/11/2026 - 31/11/2026)"), period("x (03/04/2027 - 07/08/2027)"), period("Payment Processing Fee")], [["2026-08-27", "2026-10-01"], null, null, null])
  const invoice = (...lines: [string, string, string][]) => ({ currency: "USD", lines: lines.map(([from, to, amount]) => ({ text: "", from, to, amount })) }), lease = { expiresOn: "2027-01-07", amount: "50", currency: "USD" }
  assert.deepEqual(fitInvoice(lease, invoice(["2027-01-08", "2027-02-07", "60"])), { expiresOn: "2027-02-07", amount: "60", exact: false })
  // A lease noted as ending on the day of the next payment keeps doing so.
  assert.deepEqual(fitInvoice({ ...lease, expiresOn: "2027-01-08" }, invoice(["2027-01-08", "2027-02-07", "60"], ["2027-01-08", "2027-04-07", "50.00"])), { expiresOn: "2027-04-08", amount: "50", exact: true })
  assert.equal(fitInvoice(lease, invoice(["2026-12-08", "2027-01-07", "50"])), null)
  assert.deepEqual([paidBefore("2027-01-07", invoice(["2026-12-08", "2027-01-07", "50"])), paidBefore("2027-01-07", invoice(["2027-01-20", "2027-02-19", "50"])), paidBefore("2027-01-07", { lines: [{ text: "", amount: "1" }] })], [true, false, false])
})

test("续费用过的账单不随起始日期移走，之后退款会提示", async () => {
  await db.customer.create({ data: { id: "rc", name: "续费用户" } })
  await db.lease.create({ data: { id: "rl", entityId: "co", customerId: "rc", startsOn: "2026-11-01", expiresOn: "2026-12-31", currency: "USD" } })
  mock.invoice(9001, 1, "Paid", "50.00", { datepaid: "2026-12-05 10:00:00" }); mock.invoice(9002, 1, "Paid", "50.00", { datepaid: "2026-12-05 10:00:00" }); mock.payment(9001, 9001, "50.00")
  const sync = async (startOn: string) => { await db.whmcsSite.update({ where: { id: site }, data: { startOn, stripeKey: "" } }); await lib.syncSite(site) }
  const here = () => db.whmcsInvoice.findMany({ where: { siteId: site, remoteId: { in: [9001, 9002] } }, orderBy: { remoteId: "asc" }, include: { renewals: true } })
  await sync("2026-12-01")
  const [used, other] = await here(); assert.ok(other)
  await db.leaseLog.create({ data: { leaseId: "rl", action: "续费", date: "2026-12-06", invoiceId: used.id } })
  // Even outside the days read, what happens to it later is noticed.
  mock.payment(9003, 9001, "0.00", { amountout: "50.00", refundid: "9001" }); await sync("2027-06-01")
  const left = await here()
  assert.deepEqual(left.map(i => [i.id, i.renewals.length, i.status, invoiceTrouble(i)]), [[used.id, 1, "Paid", "已全额退款"]])
  await sync("2026-12-01")
  assert.deepEqual((await here()).map(i => i.id === used.id), [true, false])
  const now = { status: "Paid", gone: false, currency: "USD", credit: "0", received: "100", refunded: "0" }
  assert.deepEqual([{}, { refunded: "100" }, { status: "Refunded" }, { gone: true }, { status: "Cancelled" }, { status: "Unpaid", received: "0" }, { refunded: "20" }, { received: "0", credit: "100" }].map(x => invoiceTrouble({ ...now, ...x })), ["", "已全额退款", "已全额退款", "已在 WHMCS 删除", "已在 WHMCS 取消", "已变回未付", "已退款 20.00 USD", ""])
})

test("一份账单续几份租用，合计与账单金额核对", () => {
  const line = (amount: string, from = "2027-01-01", to = "2027-01-31") => ({ text: "", amount, from, to })
  const invoice = { id: "i", name: "#1", currency: "USD", total: "160", credit: "0", refunded: "0", paidOn: "2026-12-20", state: "已入账" as const, open: false, net: "150", used: [] as { leaseId: string; name: string; amount: string; currency: string }[], lines: [line("100"), line("50"), { text: "Payment Processing Fee", amount: "10" }] }
  const lease = (id: string, amount: string, extra = {}) => ({ id, amount, currency: "USD", expiresOn: "2026-12-31", ...extra })
  // Two prices that together make up the invoice, though neither is one of its lines.
  assert.deepEqual(leasesFor(invoice, [lease("a", "120"), lease("b", "30"), lease("late", "50", { expiresOn: "2027-03-31" })]), { ids: ["a", "b"], even: true })
  assert.deepEqual(leasesFor(invoice, [lease("a", "100"), lease("b", "30")]), { ids: ["a"], even: false })
  assert.deepEqual(leasesFor(invoice, [lease("a", "70"), lease("b", "30")]), { ids: ["a", "b"], even: false })
  const used = { ...invoice, used: [{ leaseId: "a", name: "", amount: "100", currency: "USD" }] }
  assert.deepEqual(leasesFor(used, [lease("a", "100"), lease("b", "50")]), { ids: ["b"], even: true })
  assert.deepEqual([compareShare(used, [lease("b", "30")]), compareShare(invoice, [lease("b", "1,000")])!.gap, compareShare(invoice, [lease("b", "x")]), compareShare(invoice, [lease("b", "30", { currency: "EUR" })]), compareShare(invoice, [lease("b", "")])!.sum], [{ taken: "100", sum: "30", gap: "20" }, "-850", null, null, "0"])
  // A lease priced in another currency is left aside, and a refund lowers what there is to share.
  assert.deepEqual(leasesFor(invoice, [lease("a", "120"), lease("b", "30"), lease("eur", "30", { currency: "EUR" })]), { ids: ["a", "b"], even: true })
  const items = JSON.stringify([{ text: "Server", amount: "150" }, { text: "Payment Processing Fee", amount: "10" }])
  assert.deepEqual(["0", "40"].map(refunded => netOf({ total: "100", credit: "60", refunded, items, currency: "USD" }, "Payment Processing Fee")), ["150", "110"])
})
