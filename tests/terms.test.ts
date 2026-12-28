import { after, before, test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { PrismaClient } from "@prisma/client"

const root = mkdtempSync(join(tmpdir(), "oneledger-terms-"))
process.env.DATA_DIR = root
process.env.DATABASE_URL = "file:" + join(root, "ledger.db")
process.env.TZ = "Asia/Shanghai"
const TODAY = "2026-04-15"
let db: PrismaClient
let lib: typeof import("../lib/terms") & typeof import("../lib/term-view") & typeof import("../lib/bill-plans") & typeof import("../lib/reports") & typeof import("../lib/imports")
const form = (values: Record<string, string>) => { const data = new FormData(); for (const [key, value] of Object.entries(values)) data.set(key, value); return data }
let made = 0
const entry = (kind: string, date: string, amount: bigint, more: object = {}) => db.expense.create({ data: { id: "e" + ++made, kind, date, status: "已入账", ownerId: "a", payerId: "a", cardId: "bank", categoryId: kind === "收入" ? "cat-in-other" : "cat-other", counterparty: "示例", originalAmount: amount, originalCurrency: "USD", bookedAmount: amount, bookedCurrency: "USD", ...more } })
const link = (target: string, id: string, amount = "") => db.$transaction(tx => lib.linkPayment(tx, lib.readTarget(target)!, id, amount, TODAY))

before(async () => {
  writeFileSync(join(root, "ledger.db"), "")
  execFileSync("npx", ["prisma", "migrate", "deploy"], { env: process.env, stdio: "pipe" })
  ;({ db } = await import("../lib/db"))
  lib = { ...await import("../lib/terms"), ...await import("../lib/term-view"), ...await import("../lib/bill-plans"), ...await import("../lib/reports"), ...await import("../lib/imports") }
  for (const [id, name] of [["a", "甲"], ["b", "乙"]]) await db.entity.create({ data: { id, type: "公司", name } })
  await db.card.create({ data: { id: "bank", entityId: "a", type: "银行账户", name: "账户", currency: "USD" } })
  await db.customer.create({ data: { id: "c", name: "客户" } })
  const contract = (id: string, more: object) => db.contract.create({ data: { id, title: id, entityId: "a", ourName: "甲", otherName: "对方", currency: "USD", ...more } })
  await contract("rack", { startsOn: "2026-01-01", expiresOn: "2027-12-31" }); await contract("rent", { customerId: "c", startsOn: "2026-05-01", expiresOn: "2026-10-31" })
  await db.recurringItem.create({ data: { id: "i", type: "其他", title: "机柜", entityId: "a", contractId: "rack", cardId: "bank", amount: 10000n, currency: "USD", frequency: "每月", anchorDay: 1, firstDue: "2026-02-01", nextDue: "2026-02-01", coversFrom: "2026-01-01", laterAmount: 11000n, laterFrom: "2027-01-01" } })
  const fee = (id: string, contractId: string, direction: string, kind: string, amount: bigint) => db.contractFee.create({ data: { id, contractId, direction, kind, title: kind, amount, currency: "USD" } })
  await fee("setup", "rack", "支出", "安装费", 5000n); await fee("deposit", "rent", "收入", "押金", 20000n)
})
after(async () => { await db.$disconnect(); rmSync(root, { recursive: true, force: true }) })

test("期次从第一期列到合同结束，并随合同、付款日和调价变化", async () => {
  const view = (await lib.scheduleView(db, "item", "i", TODAY))!
  assert.equal(view.rows.length, 24)
  assert.deepEqual([view.rows[0].from, view.rows[0].to, view.rows[23].due, view.rows[23].from], ["2026-01-01", "2026-01-31", "2028-01-01", "2027-12-01"])
  assert.deepEqual([view.rows[11].expected, view.rows[12].expected], [10000n, 11000n])
  const base = { firstDue: "2026-01-31", nextDue: "2026-04-30", frequency: "每月", intervalMonths: 1, anchorDay: 31, coversFrom: null }
  assert.deepEqual(lib.periodsOf(base, "2026-06-30", TODAY).map(p => p.due), ["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30", "2026-05-31", "2026-06-30"])
  // A payment day moved from the 1st to the 5th takes the place of that month's, and what was recorded stays.
  assert.deepEqual(lib.periodsOf({ ...base, firstDue: "2026-01-01", nextDue: "2026-04-05", anchorDay: 5 }, "2026-05-31", TODAY).map(p => p.due), ["2026-01-01", "2026-02-01", "2026-03-01", "2026-04-05", "2026-05-05"])
  assert.equal(lib.periodsOf(base, null, TODAY).length, 15)
  for (const bad of ["item.i", "fee.x.2026-01-01", "item.i.2026-02-30", "x.i.2026-01-01", ""]) assert.equal(lib.readTarget(bad), null)
})

test("支出可关联到期次，首期先扣除安装费，并自动转到下一期", async () => {
  const first = await entry("支出", "2026-02-01", 15600n), second = await entry("支出", "2026-03-02", 10250n)
  assert.equal((await link("item.i.2026-03-01", second.id)).fees, 0)
  assert.equal((await db.recurringItem.findUniqueOrThrow({ where: { id: "i" } })).nextDue, "2026-02-01")
  assert.equal((await link("item.i.2026-02-01", first.id)).fees, 1)
  // Both periods are dealt with now.
  assert.equal((await db.recurringItem.findUniqueOrThrow({ where: { id: "i" } })).nextDue, "2026-04-01")
  const view = (await lib.scheduleView(db, "item", "i", TODAY))!
  assert.deepEqual(view.rows.slice(0, 4).map(r => [r.paid, r.state]), [[10600n, "已付款"], [10250n, "已付款"], [0n, "未登记"], [0n, "未到期"]])
  assert.deepEqual([view.fees[0].state, view.fees[0].links[0].amount, view.totals], ["已付款", 5000n, [{ currency: "USD", amount: 20850n }]])
  await assert.rejects(link("item.i.2026-04-01", first.id), /已全部关联/)
  await assert.rejects(link("item.i.2026-04-01", (await entry("收入", "2026-04-01", 100n)).id), /只能关联支出/)
  await assert.rejects(link("item.i.2026-04-01", (await entry("支出", "2026-04-01", 100n, { ownerId: "b", payerId: "b" })).id), /其他主体/)
  await assert.rejects(db.$transaction(tx => lib.deleteFee(tx, "setup")), /已关联/)
  // A changed amount is followed, unless it no longer covers its parts.
  const change = (id: string, bookedAmount: bigint) => db.$transaction(async tx => { const old = await tx.expense.findUniqueOrThrow({ where: { id } }); await tx.expense.update({ where: { id }, data: { bookedAmount } }); await lib.refitLinks(tx, id, old) })
  await change(second.id, 10300n); assert.equal((await db.termPayment.findFirstOrThrow({ where: { expenseId: second.id } })).amount, 10300n)
  await assert.rejects(change(first.id, 100n), /少于已关联/)
  const term = await db.termPayment.findFirstOrThrow({ where: { expenseId: second.id } })
  await db.$transaction(tx => lib.unlinkPayment(tx, term.id, TODAY))
  assert.equal((await db.expense.findUniqueOrThrow({ where: { id: second.id } })).recurringId, null)
})

test("首期账单带上押金，收款后账单结清，押金不算收入，退还也不算支出", async () => {
  const fields = { type: "账单", language: "zh", entityId: "a", customerId: "c", contractId: "rent", currency: "USD", ourName: "甲", otherName: "客户", taxRate: "0", lines: JSON.stringify([{ description: "租金", quantity: "1", unitPrice: "200" }]), payDay: "20", cycleMonths: "1", month: "2026-04", leadDays: "10", coversFrom: "2026-05-01" }
  await assert.rejects(db.$transaction(tx => lib.savePlan(tx, "", form({ ...fields, firstDue: "2026-05-20" }), TODAY)), /首期付款日/)
  const { plan, issued } = await db.$transaction(tx => lib.savePlan(tx, "", form(fields), TODAY))
  const bill = await db.bill.findUniqueOrThrow({ where: { id: issued[0].id }, include: { lines: { orderBy: { position: "asc" } } } })
  assert.deepEqual([issued.length, bill.lines.map(l => [l.description, l.unitPrice])], [1, [["租金", 20000n], ["押金", 20000n]]])
  const target = `plan.${plan.id}.2026-04-20`, status = async () => (await db.bill.findUniqueOrThrow({ where: { id: bill.id } })).status
  const paid = await entry("收入", "2026-04-14", 40000n, { fee: 200n })
  assert.equal((await link(target, paid.id)).fees, 1); assert.equal(await status(), "已付")
  const view = (await lib.scheduleView(db, "plan", plan.id, TODAY))!
  // Six months of rent, the last for October and paid in September.
  assert.deepEqual([view.rows.length, view.rows[5].due, view.rows[0].state, view.fees[0].state], [6, "2026-09-20", "已收款", "已收款"])
  const report = async () => { const r = await lib.getReport(lib.reportOptions({ period: "自定义", start: "2026-04-01", end: "2026-12-31", subject: "a" })); return [r.totals[0].income, r.totals[0].expense, r.deposits.received[0]?.amount, r.deposits.paid[0]?.amount] }
  const [income, expense, received] = await report(); assert.equal(received, 20000n)
  const back = await entry("支出", "2026-11-10", 20000n); await link("fee.deposit", back.id)
  assert.deepEqual(await report(), [income, expense, 20000n, 20000n])
  assert.equal((await lib.scheduleView(db, "plan", plan.id, TODAY))!.fees[0].state, "已退还")
  // Of 400 received and 2 charged, 200 are a deposit; the other entry of the month is one unit.
  assert.equal(income, 20000n - 200n + 100n)
  const rent = await db.termPayment.findFirstOrThrow({ where: { planId: plan.id } }); await db.$transaction(tx => lib.unlinkPayment(tx, rent.id, TODAY)); assert.equal(await status(), "未付")
  // Refunded in full, the deposit part is taken back with it.
  await db.expense.create({ data: { id: "r", kind: "收入", date: "2026-04-15", status: "已退款", ownerId: "a", payerId: "a", cardId: "bank", categoryId: "cat-in-other", originalAmount: -40000n, originalCurrency: "USD", bookedAmount: -40000n, bookedCurrency: "USD", fee: -200n, refundOfId: paid.id } })
  assert.equal((await report())[0], 100n)
})

test("月底付款、提前终止的合同和调价不会多列或改动以前的期次", async () => {
  const short = { firstDue: "2026-02-28", nextDue: "2026-05-31", frequency: "每月", intervalMonths: 1, anchorDay: 31, coversFrom: null }, dues = (schedule: typeof short, last: string | null, also?: string[]) => lib.periodsOf(schedule, last, TODAY, also).map(p => p.due)
  assert.deepEqual(dues(short, "2026-06-30"), ["2026-02-28", "2026-03-31", "2026-04-30", "2026-05-31", "2026-06-30"])
  // The payment day was moved from the 31st to the 28th: what was billed under the old one is not listed twice.
  assert.deepEqual(dues({ ...short, nextDue: "2026-05-28", anchorDay: 28 }, "2026-05-31", ["2026-03-31", "2026-04-30"]), ["2026-02-28", "2026-03-31", "2026-04-30", "2026-05-28"])
  // A plan goes on counting after its contract has ended.
  assert.deepEqual(dues(short, "2026-03-31"), ["2026-02-28", "2026-03-31"])
  const contract = await db.contract.create({ data: { id: "early", title: "early", entityId: "a", customerId: "c", ourName: "甲", otherName: "客户", currency: "USD", startsOn: "2026-01-01", expiresOn: "2026-12-31" } })
  const fields = { type: "账单", language: "zh", entityId: "a", customerId: "c", contractId: contract.id, currency: "USD", ourName: "甲", otherName: "客户", taxRate: "0", lines: JSON.stringify([{ description: "租金", quantity: "1", unitPrice: "100" }]), payDay: "20", cycleMonths: "1", month: "2026-04", leadDays: "10", firstDue: "2026-02-20" }
  const { plan } = await db.$transaction(tx => lib.savePlan(tx, "", form(fields), TODAY)), view = async () => (await lib.scheduleView(db, "plan", plan.id, TODAY))!
  const paid = await entry("收入", "2026-02-20", 10000n); await link(`plan.${plan.id}.2026-02-20`, paid.id)
  await db.$transaction(tx => lib.savePlan(tx, plan.id, form({ ...fields, month: "2026-05", lines: JSON.stringify([{ description: "租金", quantity: "1", unitPrice: "150" }]) }), TODAY))
  assert.deepEqual((await view()).rows.slice(0, 4).map(r => [r.due, r.expected, r.state]), [["2026-02-20", 10000n, "已收款"], ["2026-03-20", 10000n, "未收款"], ["2026-04-20", 10000n, "未到期"], ["2026-05-20", 15000n, "未到期"]])
  await db.contract.update({ where: { id: contract.id }, data: { status: "已终止", endedOn: "2026-03-31" } })
  // The bill for April was already written and stays.
  assert.deepEqual((await view()).rows.map(r => r.due), ["2026-02-20", "2026-03-20", "2026-04-20"]); assert.equal((await view()).contract!.expiresOn, "2026-03-31")
})

test("押金只写进一份首期账单，退还时多付的部分照常算支出，撤销导入后账单恢复未付", async () => {
  await db.contract.create({ data: { id: "two", title: "two", entityId: "a", customerId: "c", ourName: "甲", otherName: "客户", currency: "USD", expiresOn: "2026-12-31" } })
  const fee = await db.contractFee.create({ data: { contractId: "two", direction: "收入", kind: "押金", title: "押金", amount: 20000n, currency: "USD" } })
  const fields = { type: "账单", language: "zh", entityId: "a", customerId: "c", contractId: "two", currency: "USD", ourName: "甲", otherName: "客户", taxRate: "0", lines: JSON.stringify([{ description: "租金", quantity: "1", unitPrice: "100" }]), payDay: "20", cycleMonths: "1", month: "2026-04", leadDays: "10" }
  const make = async () => { const { plan, issued } = await db.$transaction(tx => lib.savePlan(tx, "", form(fields), TODAY)); return { plan, bill: await db.bill.findUniqueOrThrow({ where: { id: issued[0].id }, include: { lines: true } }) } }
  const one = await make(), other = await make(); assert.deepEqual([one.bill.lines.length, other.bill.lines.length], [2, 1])
  await db.bill.update({ where: { id: one.bill.id }, data: { status: "已作废" } }); assert.equal((await make()).bill.lines.length, 2)
  await db.bill.deleteMany({ where: { plan: { contractId: "two" }, id: { notIn: [one.bill.id, other.bill.id] } } }); await db.bill.update({ where: { id: one.bill.id }, data: { status: "未付" } })
  const status = async (id: string) => (await db.bill.findUniqueOrThrow({ where: { id } })).status
  // Paid through an imported statement, then taken back.
  const batch = await db.importBatch.create({ data: { cardId: "bank", fileName: "a.csv", digest: "d", table: "", settings: "{}" } })
  const income = await entry("收入", "2026-04-14", 30000n); await db.importRow.create({ data: { batchId: batch.id, position: 1, kind: "收入", date: "2026-04-14", amount: 30000n, currency: "USD", state: "已入账", expenseId: income.id } })
  const target = `plan.${one.plan.id}.2026-04-20`; assert.equal((await link(target, income.id)).fees, 1); assert.equal(await status(one.bill.id), "已付")
  await db.$transaction(tx => lib.undoImport(tx, batch.id)); assert.deepEqual([await status(one.bill.id), await db.termPayment.count({ where: { expenseId: income.id } })], ["未付", 0])
  // A refund that is taken back makes the payment count again.
  const again = await entry("收入", "2026-04-14", 30000n); await link(target, again.id)
  const refund = await entry("收入", "2026-04-15", -30000n, { status: "已退款", refundOfId: again.id }); await db.$transaction(tx => lib.settleLinked(tx, again.id, TODAY)); assert.equal(await status(one.bill.id), "未付")
  await db.expense.update({ where: { id: refund.id }, data: { deleted: true } }); await db.$transaction(tx => lib.releaseEntries(tx, [refund.id], TODAY)); assert.equal(await status(one.bill.id), "已付")
  // 200 were held and 250 are sent back.
  const back = await entry("支出", "2026-11-10", 25000n), held = async (id: string) => (await db.termPayment.findFirstOrThrow({ where: { expenseId: id } })).amount
  await assert.rejects(link("fee." + fee.id, back.id, "250"), /还没有退还的押金 200/); await link("fee." + fee.id, back.id); assert.equal(await held(back.id), 20000n)
  await assert.rejects(link("fee." + fee.id, (await entry("支出", "2026-11-11", 100n)).id), /已全部退还/)
  await assert.rejects(link("fee." + fee.id, (await entry("收入", "2026-11-11", 100n)).id), /已付清/)
  const share = await lib.depositShares(db); assert.equal(share({ id: back.id, refundOfId: null }), 20000n)
  // Sent back in two parts, the second raised afterwards beyond what was held.
  await db.termPayment.deleteMany({ where: { expenseId: back.id } }); const part = await entry("支出", "2026-11-12", 15000n), rest = await entry("支出", "2026-11-13", 5000n)
  await link("fee." + fee.id, part.id); await link("fee." + fee.id, rest.id); await db.$transaction(async tx => { await tx.expense.update({ where: { id: rest.id }, data: { bookedAmount: 9000n } }); await lib.refitLinks(tx, rest.id, rest) }); assert.equal(await held(rest.id), 5000n)
})
