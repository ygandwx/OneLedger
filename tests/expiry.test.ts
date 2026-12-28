import { after, before, test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { PrismaClient } from "@prisma/client"

const root = mkdtempSync(join(tmpdir(), "oneledger-expiry-"))
process.env.DATA_DIR = root
process.env.DATABASE_URL = "file:" + join(root, "ledger.db")
delete process.env.TELEGRAM_BOT_TOKEN
delete process.env.TELEGRAM_CHAT_ID
const TODAY = "2026-12-24"
let db: PrismaClient
let lib: typeof import("../lib/card-lifecycle") & typeof import("../lib/recurring-lifecycle") & typeof import("../lib/file-periods")
  & typeof import("../lib/files") & typeof import("../lib/due-items") & typeof import("../lib/reminders") & Pick<typeof import("../lib/terms"), "undoFinish">

before(async () => {
  writeFileSync(join(root, "ledger.db"), "")
  execFileSync("npx", ["prisma", "migrate", "deploy"], { env: process.env, stdio: "pipe" })
  ;({ db } = await import("../lib/db"))
  lib = { ...await import("../lib/card-lifecycle"), ...await import("../lib/recurring-lifecycle"), ...await import("../lib/file-periods"),
    ...await import("../lib/files"), ...await import("../lib/due-items"), undoFinish: (await import("../lib/terms")).undoFinish, ...await import("../lib/reminders") }
  await db.entity.create({ data: { id: "co", type: "公司", name: "测试公司" } })
  await db.website.create({ data: { id: "site", name: "云" } })
})
after(async () => { await db.$disconnect(); rmSync(root, { recursive: true, force: true }) })

const card = (id: string, extra = {}) => db.card.create({ data: { id, entityId: "co", type: "信用卡", name: id, currency: "CNY", expiresOn: "2026-12-01", statementDay: 5, paymentDay: 28, ...extra } })
const item = (id: string, extra = {}) => db.recurringItem.create({ data: { id, type: "秘书费", title: id, entityId: "co", frequency: "每月", anchorDay: 31, nextDue: "2026-09-30", ...extra } })
const due = async (id: string, horizon = 30) => (await lib.dueEvents(TODAY, horizon)).filter(e => e.id === id).map(e => [e.kind, e.date, e.daysBefore])
const closing = { on: TODAY, reason: "", outstanding: false }
function renewal(values: Record<string, string>, file?: string) {
  const form = new FormData()
  for (const [key, value] of Object.entries(values)) form.set(key, value)
  if (file) form.set("file", new File(["%PDF-1.4 " + file], file))
  return form
}
async function contract(title: string, extra: Record<string, string> = {}) {
  return lib.storeUpload(renewal({ title, entityId: "co", category: "合同", startsOn: "2025-12-01", expiresOn: "2026-11-30", ...extra }, title + ".pdf"))
}

test("过期的卡每天提醒，同卡续期后按新日期提醒并保留原有效期", async () => {
  await card("renew", { paymentDay: null })
  assert.deepEqual(await due("renew"), [["卡片到期", "2026-12-01", -23]])
  await lib.runDaily("2026-12-23"); await lib.runDaily(TODAY)
  assert.equal(await db.notification.count({ where: { itemId: "renew", read: false } }), 1)
  await assert.rejects(db.$transaction(tx => lib.renewCard(tx, "renew", TODAY, TODAY)), /晚于今天/)
  await db.$transaction(tx => lib.renewCard(tx, "renew", "2030-12-31", TODAY))
  assert.deepEqual(await due("renew"), [])
  assert.equal(await db.notification.count({ where: { itemId: "renew", read: false } }), 0)
  const log = await db.cardStatusLog.findFirstOrThrow({ where: { cardId: "renew" } })
  assert.deepEqual([log.oldExpiresOn, log.newExpiresOn], ["2026-12-01", "2030-12-31"])
})

test("更换新卡会转移全部扣款，旧支出仍属旧卡，未还清时再提醒一次还款", async () => {
  await card("old", { creditLimit: 100n, termsCurrency: "CNY" })
  await db.account.create({ data: { id: "acc", websiteId: "site", entityId: "co", identifier: "a" } })
  await db.binding.create({ data: { accountId: "acc", cardId: "old", startDate: "2026-01-01" } })
  await item("fee", { cardId: "old", nextDue: "2027-06-30" }); await item("held", { cardId: "old", status: "暂停" }); await item("gone", { cardId: "old", status: "已取消" })
  await db.expense.create({ data: { id: "spent", date: "2026-12-10", cardId: "old", accountId: "acc", websiteId: "site", payerId: "co", ownerId: "co", originalAmount: 1n, originalCurrency: "CNY", bookedAmount: 1n, bookedCurrency: "CNY", categoryId: "cat-other", status: "已入账" } })
  const newId = await db.$transaction(tx => lib.replaceCard(tx, "old", { name: "新卡", number: "8888", expiresOn: "2031-01-31" }, { ...closing, outstanding: true }, TODAY))
  const [old, fresh] = await Promise.all(["old", newId].map(id => db.card.findUniqueOrThrow({ where: { id } })))
  assert.deepEqual([old.status, old.replacementId, old.finalPaymentDue], ["已更换", newId, "2026-12-28"])
  assert.deepEqual([fresh.last4, fresh.creditLimit, fresh.paymentDay, fresh.status], ["8888", 100n, 28, "正常"])
  assert.deepEqual((await db.recurringItem.findMany({ where: { id: { in: ["fee", "held", "gone"] } }, orderBy: { id: "asc" } })).map(i => i.cardId), [newId, "old", newId])
  assert.equal((await db.expense.findUniqueOrThrow({ where: { id: "spent" } })).cardId, "old")
  assert.deepEqual((await db.binding.findMany({ where: { accountId: "acc" }, orderBy: { startDate: "asc" } })).map(b => [b.cardId, b.endDate]), [["old", TODAY], [newId, null]])
  assert.deepEqual(await due("old", 90), [["信用卡还款", "2026-12-28", 4]])
  await assert.rejects(db.$transaction(tx => lib.destroyCard(tx, "old", closing, TODAY)), /已更换/)
})

test("更换失败时不留下新卡，销毁后停止提醒", async () => {
  await card("scrap")
  const count = await db.card.count()
  await assert.rejects(db.$transaction(tx => lib.replaceCard(tx, "scrap", { name: "新", number: "", expiresOn: "" }, { ...closing, on: "2099-01-01" }, TODAY)), /处理日期/)
  assert.equal(await db.card.count(), count)
  await db.$transaction(tx => lib.destroyCard(tx, "scrap", { ...closing, reason: "剪卡" }, TODAY))
  assert.deepEqual(await due("scrap", 365), [])
})

test("合同续期保留以往各期，没有新文件时沿用上一期，可撤销，删除时连同各期原件", async () => {
  const doc = await contract("代理合同")
  assert.deepEqual(await due(doc.id), [["文件到期", "2026-11-30", -24]])
  await lib.renewFile(doc.id, renewal({ prior: "2026-11-30", startsOn: "2026-12-01", expiresOn: "2027-11-30" }))
  await assert.rejects(lib.renewFile(doc.id, renewal({ prior: "2026-11-30", expiresOn: "2028-11-30" }, "again.pdf")), /已更新/)
  await lib.renewFile(doc.id, renewal({ prior: "2027-11-30", startsOn: "2027-12-01", expiresOn: "2028-11-30" }, "third.pdf"))
  const read = () => db.storedFile.findUniqueOrThrow({ where: { id: doc.id }, include: { periods: true, renewals: true } })
  let now = await read()
  assert.deepEqual(lib.documentPeriods(now).map(p => [p.number, p.startsOn, p.expiresOn, p.fileId === doc.id, p.inherited, p.current]), [
    [3, "2027-12-01", "2028-11-30", false, false, true], [2, "2026-12-01", "2027-11-30", true, true, false], [1, "2025-12-01", "2026-11-30", true, false, false]])
  assert.deepEqual(await due(doc.id), [])
  assert.equal(await lib.undoRenewal(doc.id, "2027-11-30"), "refused")
  assert.equal(await lib.undoRenewal(doc.id, "2028-11-30"), "deleted")
  now = await read()
  assert.deepEqual([now.expiresOn, now.periods.length, now.renewals.length, readdirSync(lib.uploadDirectory()).length], ["2027-11-30", 1, 0, 1])
  await lib.renewFile(doc.id, renewal({ prior: "2027-11-30", expiresOn: "2028-11-30" }, "third.pdf"))
  assert.equal(await lib.deleteArchivedFile(doc.id), "refused")
  await db.storedFile.update({ where: { id: doc.id }, data: { archived: true } })
  assert.equal(await lib.deleteArchivedFile(doc.id), "deleted")
  assert.deepEqual([await db.storedFile.count(), await db.filePeriod.count(), readdirSync(lib.uploadDirectory()).length], [0, 0, 0])
})

test("合同提前 30 天提醒，终止后不再提醒，只在选择时取消关联的周期付款", async () => {
  await item("rent", { nextDue: "2027-02-28" })
  const doc = await contract("租约", { expiresOn: "2027-01-23", recurringId: "rent" })
  assert.ok((await lib.dueEvents(TODAY, 365, true)).some(e => e.id === doc.id && e.daysBefore === 30))
  await db.$transaction(tx => lib.endDocument(tx, doc.id, { on: TODAY, reason: "不续", cancelRecurring: false }, TODAY))
  assert.deepEqual(await due(doc.id, 60), [])
  assert.equal((await db.recurringItem.findUniqueOrThrow({ where: { id: "rent" } })).status, "有效")
  await db.$transaction(tx => lib.reopenDocument(tx, doc.id))
  await db.$transaction(tx => lib.endDocument(tx, doc.id, { on: TODAY, reason: "", cancelRecurring: true }, TODAY))
  assert.equal((await db.recurringItem.findUniqueOrThrow({ where: { id: "rent" } })).status, "已取消")
})

test("完成本期留下记录，重复点击只算一次，一次性事项标为已完成", async () => {
  await item("tax"); await item("once", { frequency: "一次性" })
  assert.equal(await db.$transaction(tx => lib.finishItem(tx, "tax", "2026-09-30", TODAY)), true)
  assert.equal(await db.$transaction(tx => lib.finishItem(tx, "tax", "2026-09-30", TODAY)), false)
  assert.equal((await db.recurringItem.findUniqueOrThrow({ where: { id: "tax" } })).nextDue, "2026-10-31")
  assert.deepEqual((await db.recurringLog.findMany({ where: { recurringId: "tax" } })).map(l => [l.action, l.date, l.occurrence]), [["完成", TODAY, "2026-09-30"]])
  await db.$transaction(tx => lib.finishItem(tx, "once", "2026-09-30", TODAY))
  assert.equal((await db.recurringItem.findUniqueOrThrow({ where: { id: "once" } })).status, "已完成")
})

test("暂停后恢复不补记中间各期，取消时提示待确认支出", async () => {
  await item("sub", { autoGenerate: true, amount: 100n, currency: "CNY" })
  await db.$transaction(tx => lib.pauseItem(tx, "sub", "", TODAY))
  const paused = await db.recurringItem.findUniqueOrThrow({ where: { id: "sub" } })
  assert.equal(lib.resumeDue(paused, TODAY), "2026-12-31")
  await assert.rejects(db.$transaction(tx => lib.resumeItem(tx, "sub", "2026-10-31", TODAY)), /不能早于今天/)
  await db.$transaction(tx => lib.resumeItem(tx, "sub", "2026-12-31", TODAY))
  assert.equal((await db.recurringItem.findUniqueOrThrow({ where: { id: "sub" } })).anchorDay, 31)
  await lib.runDaily("2026-12-31")
  assert.deepEqual((await db.expense.findMany({ where: { recurringId: "sub" } })).map(e => e.occurrenceDate), ["2026-12-31"])
  assert.equal(await db.$transaction(tx => lib.cancelItem(tx, "sub", { on: "2026-12-31", reason: "不用了", serviceUntil: "2027-01-30" }, "2026-12-31")), 1)
  await lib.runDaily("2027-03-01")
  assert.equal(await db.expense.count({ where: { recurringId: "sub" } }), 1)
})

test("公司事项列在合规日历，商业收支列在周期事项，提醒各自打开对应页面", async () => {
  const { itemPage, BUSINESS_TYPES, COMPANY_TYPES } = await import("../lib/recurrence-dates")
  assert.deepEqual([...BUSINESS_TYPES].map(itemPage), ["/recurring", "/recurring"])
  assert.ok(COMPANY_TYPES.every(t => itemPage(t) === "/compliance"))
  await item("filing", { type: "年报", nextDue: "2026-12-20" }); await item("server", { type: "订阅", nextDue: "2026-12-26", reminderDays: "1" })
  const events = (await lib.dueEvents(TODAY, 5)).filter(e => ["filing", "server"].includes(e.id))
  assert.deepEqual(events.map(e => [e.kind, e.label, e.href]), [["周期事项", "合规事项", "/compliance?open=filing"], ["周期事项", undefined, "/recurring?open=server"]])
})

test("完成注册代理续费后，公司档案的到期日一起顺延", async () => {
  await db.entity.create({ data: { id: "agent-co", type: "公司", name: "代理测试", profile: { create: { fullName: "Agent Test LLC", agentExpiresOn: "2026-12-12" } } } })
  const yearly = { entityId: "agent-co", type: "地址续费", frequency: "每年", anchorDay: 12, nextDue: "2026-12-12" }
  await item("agent", { ...yearly, complianceKey: "agent" }); await item("other", yearly)
  const expires = async () => (await db.companyProfile.findUniqueOrThrow({ where: { entityId: "agent-co" } })).agentExpiresOn
  await db.$transaction(tx => lib.finishItem(tx, "other", "2026-12-12", TODAY))
  assert.equal(await expires(), "2026-12-12")
  await db.$transaction(tx => lib.finishItem(tx, "agent", "2026-12-12", TODAY))
  assert.equal(await expires(), "2027-12-12")
})

test("完成但没有登记支出的期次会列出来，登记或标明没有支出后不再提示", async () => {
  const load = (id: string) => db.recurringItem.findUniqueOrThrow({ where: { id }, include: { logs: true, payments: { select: { due: true } }, expenses: { select: { occurrenceDate: true } } } })
  const finish = (id: string, due: string) => db.$transaction(tx => lib.finishItem(tx, id, due, TODAY))
  await item("host", { type: "订阅", amount: 100n, currency: "CNY", nextDue: "2026-10-31" })
  assert.deepEqual(lib.unrecorded(await load("host")), [])
  await finish("host", "2026-10-31"); await finish("host", "2026-11-30")
  assert.deepEqual(lib.unrecorded(await load("host")), ["2026-10-31", "2026-11-30"])
  assert.deepEqual(lib.unrecorded({ ...await load("host"), payments: [{ due: "2026-10-31" }] }), ["2026-11-30"])
  await db.$transaction(tx => lib.markNoCost(tx, "host", "2026-10-31"))
  assert.deepEqual(lib.unrecorded(await load("host")), ["2026-11-30"])
  await assert.rejects(db.$transaction(tx => lib.markNoCost(tx, "host", "2026-12-31")), /还没有完成/)
  // A filing without an amount costs nothing, unlike a renewal whose price is not known yet.
  await item("report", { type: "年报" }); await item("renewal", { type: "地址续费" })
  await finish("report", "2026-09-30"); await finish("renewal", "2026-09-30")
  assert.deepEqual([lib.unrecorded(await load("report")), lib.unrecorded(await load("renewal"))], [[], ["2026-09-30"]])
})

test("误点完成可以撤销，档案日期一起恢复；已关联支出或不是最近一期的不能撤销", async () => {
  const load = (id: string) => db.recurringItem.findUniqueOrThrow({ where: { id }, include: { logs: true } })
  const run = (work: (tx: Parameters<Parameters<typeof db.$transaction>[0]>[0]) => Promise<unknown>) => db.$transaction(work)
  await db.entity.create({ data: { id: "undo-co", type: "公司", name: "撤销测试", profile: { create: { fullName: "Undo Test LLC", agentExpiresOn: "2026-12-12" } } } })
  await item("undo", { entityId: "undo-co", complianceKey: "agent", type: "地址续费", frequency: "每年", anchorDay: 12, nextDue: "2026-12-12" })
  await run(tx => lib.finishItem(tx, "undo", "2026-12-12", TODAY))
  assert.equal(lib.lastFinished(await load("undo")), "2026-12-12")
  assert.equal(await lib.profileDiffers(db, await load("undo")), "")
  assert.match(await lib.profileDiffers(db, { ...await load("undo"), nextDue: "2028-01-01" }), /2027-12-12，与这一期不同/)
  await run(tx => lib.undoFinish(tx, "undo", "2026-12-12", TODAY))
  const back = await load("undo")
  assert.deepEqual([back.nextDue, back.logs.map(l => l.action), lib.lastFinished(back)], ["2026-12-12", ["恢复"], null])
  assert.equal((await db.companyProfile.findUniqueOrThrow({ where: { entityId: "undo-co" } })).agentExpiresOn, "2026-12-12")
  await item("undo-once", { frequency: "一次性" }); await run(tx => lib.finishItem(tx, "undo-once", "2026-09-30", TODAY))
  await run(tx => lib.undoFinish(tx, "undo-once", "2026-09-30", TODAY))
  assert.equal((await load("undo-once")).status, "有效")
  await item("undo-two"); await run(tx => lib.finishItem(tx, "undo-two", "2026-09-30", TODAY)); await run(tx => lib.finishItem(tx, "undo-two", "2026-10-31", TODAY))
  await assert.rejects(run(tx => lib.undoFinish(tx, "undo-two", "2026-09-30", TODAY)), /最近完成/)
  await db.expense.create({ data: { recurringId: "undo-two", occurrenceDate: "2026-10-31", date: "2026-10-31", status: "已入账", categoryId: (await db.category.upsert({ where: { name: "撤销测试" }, create: { name: "撤销测试" }, update: {} })).id, payerId: "co", ownerId: "co", originalAmount: 100n, originalCurrency: "CNY", bookedAmount: 100n, bookedCurrency: "CNY" } })
  await assert.rejects(run(tx => lib.undoFinish(tx, "undo-two", "2026-10-31", TODAY)), /已关联支出/)
  // A payment that came back in full does not hold the period.
  const paid = await db.expense.findFirstOrThrow({ where: { recurringId: "undo-two" } }), { id: _, createdAt: _made, ...same } = paid
  await db.expense.create({ data: { ...same, recurringId: null, occurrenceDate: null, status: "已退款", refundOfId: paid.id, originalAmount: -100n, bookedAmount: -100n } })
  await run(tx => lib.undoFinish(tx, "undo-two", "2026-10-31", TODAY))
  assert.equal((await load("undo-two")).nextDue, "2026-10-31")
  // A day in the profile that someone had already moved by hand stays.
  await db.companyProfile.update({ where: { entityId: "undo-co" }, data: { agentExpiresOn: "2027-12-12" } })
  await run(tx => lib.finishItem(tx, "undo", "2026-12-12", TODAY)); await run(tx => lib.undoFinish(tx, "undo", "2026-12-12", TODAY))
  assert.equal((await db.companyProfile.findUniqueOrThrow({ where: { entityId: "undo-co" } })).agentExpiresOn, "2027-12-12")
})

test("事项按到期日、主体、名称或类型排序，相同时先到期的在前", async () => {
  const { sortItems, readSort, listFilters } = await import("../lib/item-sorts")
  const rows = [{ due: "2027-03-01", owner: "乙", title: "b", type: "年报" }, { due: "2027-01-01", owner: "乙", title: "c", type: "年审" }, { due: "2027-02-01", owner: "甲", title: "a", type: "年审" }]
  const order = (sort: string) => sortItems(rows, readSort(sort), r => r).map(r => r.title).join("")
  assert.deepEqual(["due", "late", "title", "unknown"].map(order), ["cab", "bac", "abc", "cab"])
  assert.equal(order("owner").replace("a", ""), "cb"); assert.equal(order("type").replace("b", ""), "ca")
  assert.equal(listFilters("&owner=co&todo=1&notice=x&open=1"), "owner=co&todo=1")
})
