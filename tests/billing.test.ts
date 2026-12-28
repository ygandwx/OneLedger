import { after, before, test } from "node:test"
import assert from "node:assert/strict"
import { inflateSync } from "node:zlib"
import { execFileSync } from "node:child_process"
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { PrismaClient } from "@prisma/client"
import { noDetails } from "../lib/account-details"
import { billState, billTotals } from "../lib/bill-terms"
import { builtInTemplates, contractParagraphs, fillContract, templateProblem } from "../lib/contract-text"

const root = mkdtempSync(join(tmpdir(), "oneledger-billing-"))
process.env.DATA_DIR = root
process.env.DATABASE_URL = "file:" + join(root, "ledger.db")
process.env.TZ = "Asia/Shanghai"
const noFont = { skip: !existsSync(process.env.PDF_FONT || "/usr/share/fonts/truetype/wqy/wqy-microhei.ttc") && "没有安装中文字体" }
const TODAY = "2026-12-24"
let db: PrismaClient
let lib: typeof import("../lib/bill-plans") & typeof import("../lib/bills") & typeof import("../lib/contracts-draft") & typeof import("../lib/due-items") & typeof import("../lib/business") & typeof import("../lib/pdf")
function form(values: Record<string, string>) { const data = new FormData(); for (const [key, value] of Object.entries(values)) data.set(key, value); return data }

before(async () => {
  writeFileSync(join(root, "ledger.db"), "")
  execFileSync("npx", ["prisma", "migrate", "deploy"], { env: process.env, stdio: "pipe" })
  ;({ db } = await import("../lib/db"))
  lib = { ...await import("../lib/bill-plans"), ...await import("../lib/bills"), ...await import("../lib/contracts-draft"), ...await import("../lib/due-items"), ...await import("../lib/business"), ...await import("../lib/pdf") }
  await db.entity.create({ data: { id: "a", type: "公司", name: "甲", profile: { create: { fullName: "Example Ltd", registrationNumber: "00000001", registeredAddress: "1 Example Street" } } } })
  await db.entity.create({ data: { id: "b", type: "公司", name: "乙" } })
  await db.customer.create({ data: { id: "c", name: "测试用户", company: "示例{我方名称}公司", email: "user@example.com" } })
  await db.resource.create({ data: { id: "r", entityId: "a", type: "IP 地址", name: "203.0.113.0/28", address: "203.0.113.0/28" } })
  const lease = form({ customerId: "c", startsOn: "2026-12-01", expiresOn: "2026-12-31", cycleMonths: "1", amount: "50", currency: "USD", graceDays: "3" }); lease.append("resourceIds", "r")
  await db.$transaction(tx => lib.saveLease(tx, "", lease, TODAY))
})
after(async () => { await db.$disconnect(); rmSync(root, { recursive: true, force: true }) })

const bill = (values: Record<string, string> = {}, id = "") => db.$transaction(tx => lib.saveBill(tx, id, form({ type: "账单", language: "zh", entityId: "a", customerId: "c", number: "INV-2026-0001", currency: "USD", issuedOn: TODAY, dueOn: "2026-12-27", ourName: "Example Ltd", otherName: "示例公司",
  lines: JSON.stringify([{ description: "服务器", quantity: "1.5", unitPrice: "33.33" }, { description: "折扣前安装费", quantity: "3", unitPrice: "0.1" }]), taxRate: "7.5", taxName: "VAT", ...values })))

test("金额按行取整后计税，编号按主体和年份递增", () => {
  assert.deepEqual(billTotals([{ quantity: "1.5", unitPrice: 3333n }, { quantity: "3", unitPrice: 10n }], "7.5"), { amounts: [5000n, 30n], subtotal: 5030n, tax: 377n, total: 5407n })
  assert.equal(lib.nextNumber(["INV-2026-0009", "INV-2025-0100", "其他", "INV-2026-x"], "2026"), "INV-2026-0010")
  assert.equal(lib.nextNumber([], "2027"), "INV-2027-0001")
  assert.deepEqual([billState({ status: "未付", dueOn: "2026-12-23" }, TODAY), billState({ status: "未付", dueOn: TODAY }, TODAY), billState({ status: "已付", dueOn: "2026-01-01" }, TODAY)], ["已逾期", "未付", "已付"])
})

test("账单从开出到付清，不产生收入，已付的不能改", async () => {
  const { id } = await bill()
  await assert.rejects(bill(), /已有编号/)
  await bill({ entityId: "b", ourName: "乙" })
  await assert.rejects(bill({ number: "x", lines: "[]" }), /至少填写一项/)
  await assert.rejects(bill({ number: "x", lines: JSON.stringify([{ description: "y", quantity: "0", unitPrice: "1" }]) }), /数量无效/)
  await assert.rejects(bill({ number: "x", dueOn: "2026-12-01" }), /不能早于/)
  await assert.rejects(bill({ number: "x", lines: JSON.stringify([{ description: "y", quantity: "9999999", unitPrice: "90000000000000000" }]) }), /金额/)
  const due = async () => (await lib.dueEvents(TODAY, 30)).filter(e => e.href === "/bills?open=" + id).map(e => [e.kind, e.daysBefore])
  assert.deepEqual(await due(), [["账单待收款", 3]])
  const status = (to: "未付" | "已付" | "已作废", on = TODAY) => db.$transaction(tx => lib.setBillStatus(tx, id, to, on, "", TODAY))
  await assert.rejects(status("已付", "2026-12-25"), /不能晚于/)
  await status("已付")
  await assert.rejects(status("已作废"), /状态已变化/)
  await assert.rejects(bill({}, id), /不能修改/)
  assert.deepEqual([await due(), await db.expense.count()], [[], 0])
  await assert.rejects(db.$transaction(tx => lib.deleteBill(tx, id)), /已作废/)
  await status("未付"); await status("已作废")
  await db.$transaction(tx => lib.deleteBill(tx, id))
  assert.equal(await db.billLine.count({ where: { billId: id } }), 0)
  await assert.rejects(db.$transaction(tx => lib.deleteBusiness(tx, "customer", "c")), /账单/)
})

test("按租用开账单，写明下一期和收款账户", async () => {
  const lease = await db.lease.findFirstOrThrow({ include: { uses: { include: { resource: true } } } })
  assert.equal(lib.leaseCharge(lease, "zh"), "租用 203.0.113.0/28，2027-01-01 至 2027-01-31（月付）")
  assert.equal(lib.leaseCharge(lease, "en"), "Lease of 203.0.113.0/28, 2027-01-01 to 2027-01-31")
  await assert.rejects(bill({ leaseIds: lease.id, entityId: "b" }), /一致/)
  await db.resource.create({ data: { id: "r2", entityId: "a", type: "服务器", name: "S2" } })
  const second = form({ customerId: "c", startsOn: "2026-12-01", expiresOn: "2026-12-31", cycleMonths: "1", amount: "60", currency: "USD" }); second.append("resourceIds", "r2")
  const other = await db.$transaction(tx => lib.saveLease(tx, "", second, TODAY)), joint = form({ type: "账单", language: "zh", entityId: "a", customerId: "c", number: "INV-2026-0002", currency: "USD", issuedOn: TODAY, ourName: "甲", otherName: "乙", lines: JSON.stringify([{ description: "两份", quantity: "1", unitPrice: "110" }]) })
  joint.append("leaseIds", lease.id); joint.append("leaseIds", other.id)
  const made = await db.$transaction(tx => lib.saveBill(tx, "", joint))
  assert.equal(await db.lease.count({ where: { bills: { some: { id: made.id } } } }), 2)
  await assert.rejects(db.$transaction(tx => lib.deleteLease(tx, other.id)), /已开过账单/)
  const account = { type: "银行账户", name: "美元户", accountNumber: "000000", address: "", network: "", ...noDetails, bank: { name: "示例银行" } }
  assert.equal(lib.payToText(account, "Example Ltd", "en"), "Beneficiary: Example Ltd\nBank: 示例银行\nAccount number: 000000")
  assert.equal(lib.payToText({ ...account, accountHolder: "Holder Ltd", bankName: "Example Bank", swift: "ABCDHKHH", routingNumber: "123456780", bankAddress: "1 Road\nHong Kong", fpsId: "1234567" }, "Example Ltd", "zh"), "收款方：Holder Ltd\n开户银行：Example Bank\nSWIFT/BIC：ABCDHKHH\n路由号码：123456780\n银行地址：1 Road, Hong Kong\n账号：000000\nFPS ID：1234567")
  assert.equal(lib.payToText({ ...account, type: "链上钱包", network: "TRON", address: "Txxx" }, "x", "zh"), "网络：TRON\n收款地址：Txxx")
})

test("合同按模板填写，签订后正文不能再改", async () => {
  assert.equal(fillContract("{我方名称}/{对方名称}/{合同编号}/{其他}", { 我方名称: "{对方名称}", 对方名称: "乙" }), "{对方名称}/乙/________/{其他}")
  assert.match(templateProblem("x", "{不存在}"), /不存在/)
  for (const t of builtInTemplates) assert.equal(templateProblem(t.name, t.body), "")
  assert.deepEqual(contractParagraphs("# 甲\n\n## 乙\n- **丙**\n丁\n{签字栏}").map(p => p.kind), ["title", "heading", "item", "text", "sign"])
  const lease = await db.lease.findFirstOrThrow()
  const contract = await db.$transaction(tx => lib.draftContract(tx, form({ templateId: "builtin-zh", leaseId: lease.id, number: "HT-1" })))
  assert.ok(contract.body.includes("示例{我方名称}公司") && contract.body.includes("50.00 USD") && contract.body.includes("1 Example Street") && contract.body.includes("IP 地址，203.0.113.0/28，16 个 IPv4 地址"))
  assert.deepEqual([contract.signedOn, contract.amount], [null, 5000n])
  await db.$transaction(tx => lib.saveContractBody(tx, contract.id, form({ body: "# 新正文" })))
  await assert.rejects(db.$transaction(tx => lib.signContract(tx, contract.id, "2027-01-01", TODAY)), /不能晚于/)
  await db.$transaction(tx => lib.signContract(tx, contract.id, TODAY, TODAY))
  await assert.rejects(db.$transaction(tx => lib.saveContractBody(tx, contract.id, form({ body: "再改" }))), /已签订/)
})

test("合同可写入收款账户和首期合计", async () => {
  const lease = await db.lease.findFirstOrThrow(), other = await db.entity.create({ data: { type: "公司", name: "另一家" } })
  await db.lease.update({ where: { id: lease.id }, data: { deposit: 2500n } })
  const card = (id: string, entityId: string) => db.card.create({ data: { id, entityId, type: "银行账户", name: "美元户", accountNumber: "000000", currency: "USD" } })
  await card("pay", lease.entityId); await card("theirs", other.id)
  const template = await db.$transaction(tx => lib.saveTemplate(tx, "", form({ name: "收款", language: "en", body: "{资源清单}\n{首期合计}\n{收款账户}" }))), draft = (accountId: string) => db.$transaction(tx => lib.draftContract(tx, form({ templateId: template.id, leaseId: lease.id, accountId })))
  const { body } = await draft("pay")
  assert.match(body, /16 IPv4 addresses/); assert.match(body, /75\.00 USD/); assert.match(body, /Account number: 000000/)
  // A number that is not complete leaves a line, and an account in another currency is pointed out.
  assert.deepEqual((await draft("pay")).concerns, []); await db.card.create({ data: { id: "short", entityId: lease.entityId, type: "银行账户", name: "港币户", last4: "0000", currency: "HKD" } })
  const short = await draft("short"); assert.match(short.body, /Account number: ________/); assert.equal(short.concerns.length, 2); assert.match(short.concerns.join(), /完整账号.*没有选择 USD/)
  assert.match((await draft("")).body, /________/); await assert.rejects(draft("theirs"), /收款账户/)
})

test("PDF 含中文和分页", noFont, async () => {
  const long = await bill({ number: "INV-2026-0003", type: "形式发票", payTo: "收款方：示例", notes: "备注", lines: JSON.stringify(Array.from({ length: 60 }, (_, i) => ({ description: `第 ${i + 1} 项 ` + "较长的说明".repeat(8), quantity: "1", unitPrice: "1" }))) })
  const file = await lib.billPdf(await db.bill.findUniqueOrThrow({ where: { id: long.id }, include: { lines: true } }))
  assert.equal(file.subarray(0, 5).toString(), "%PDF-")
  const pages = (file.toString("latin1").match(/\/Type \/Page\b/g) ?? []).length
  assert.ok(pages >= 3 && pages <= 6, String(pages))
  const lease = await db.lease.findFirstOrThrow()
  for (const templateId of ["builtin-zh", "builtin-en"]) {
    const contract = await db.$transaction(tx => lib.draftContract(tx, form({ templateId, leaseId: lease.id })))
    assert.ok((await lib.contractPdf(contract)).length > 5000)
  }
})

test("表单换行（\\r\\n）不会在 PDF 里多画字符", noFont, async () => {
  // What is drawn on the pages, without the dates and random names elsewhere in the file.
  const drawn = (file: Buffer) => [...file.toString("latin1").matchAll(/stream\n([\s\S]*?)\nendstream/g)].flatMap(([, data]) => { try { return [inflateSync(Buffer.from(data, "latin1")).toString("latin1")] } catch { return [] } }).filter(text => text.includes("BT\n")).join("")
  const bill = await db.bill.findFirstOrThrow({ include: { lines: true } })
  const render = async (end: string) => { const text = ["第一行", "", "Line 2", "第三行"].join(end); return drawn(await lib.billPdf({ ...bill, payTo: text, notes: text, ourAddress: text, otherAddress: text, lines: bill.lines.map(l => ({ ...l, description: text })) })) }
  const expected = await render("\n")
  assert.ok(expected.length > 500)
  assert.equal(await render("\r\n"), expected)
})

test("循环账单按约定的付款日生成，不重复也不补停用期间的", async () => {
  await db.customer.create({ data: { id: "big", name: "大客户" } }); await db.entity.create({ data: { id: "p", type: "公司", name: "丙" } })
  await db.contract.create({ data: { id: "k", title: "服务合同", entityId: "p", customerId: "big", ourName: "丙", otherName: "大客户", expiresOn: "2027-04-15" } })
  const fields = { type: "账单", language: "zh", entityId: "p", customerId: "big", currency: "USD", ourName: "丙", otherName: "大客户", taxRate: "0", notes: "{上月}用量", lines: JSON.stringify([{ description: "机柜 {年月}", quantity: "2", unitPrice: "10" }]), payDay: "31", cycleMonths: "1", month: "2027-01", leadDays: "10", endDate: "", contractId: "" }
  const save = (values: Record<string, string> = {}, id = "", today = TODAY) => db.$transaction(tx => lib.savePlan(tx, id, form({ ...fields, ...values }), today)), run = async (today: string) => (await db.$transaction(tx => lib.issueBills(tx, today))).issued
  for (const [bad, why] of [[{ payDay: "32" }, /付款日/], [{ cycleMonths: "0" }, /周期/], [{ leadDays: "61" }, /提前/], [{ month: "2026-13" }, /月份/], [{ month: "2026-11" }, /已经过去/], [{ endDate: "2027-01-01" }, /结束日期/], [{ lines: "[]" }, /至少填写一项/], [{ entityId: "a", contractId: "k" }, /合同/]] as const) await assert.rejects(save(bad), why)
  const { plan, issued } = await save()
  assert.deepEqual([issued.length, plan.nextDue], [0, "2027-01-31"])
  assert.deepEqual([(await run("2027-01-20")).length, (await run("2027-01-21")).length, (await run("2027-01-21")).length], [0, 1, 0])
  // Two came due while the program was off. The 31st returns after a shorter month.
  assert.deepEqual((await run("2027-03-25")).map(b => b.dueOn), ["2027-02-28", "2027-03-31"])
  const bills = await db.bill.findMany({ where: { planId: plan.id }, include: { lines: true }, orderBy: { dueOn: "asc" } })
  assert.deepEqual(bills.map(b => [b.number, b.issuedOn, b.dueOn, b.notes, b.lines[0].description, b.lines[0].unitPrice, b.status]), [["INV-2027-0001", "2027-01-21", "2027-01-31", "2026年12月用量", "机柜 2027年1月", 1000n, "未付"], ["INV-2027-0002", "2027-02-28", "2027-02-28", "2027年1月用量", "机柜 2027年2月", 1000n, "未付"], ["INV-2027-0003", "2027-03-25", "2027-03-31", "2027年2月用量", "机柜 2027年3月", 1000n, "未付"]])
  assert.equal(await db.expense.count({ where: { ownerId: "p" } }), 0)
  assert.ok((await lib.dueEvents("2027-03-28", 30)).some(e => e.href === "/bills?open=" + bills[2].id))
  await db.$transaction(tx => lib.stopPlan(tx, plan.id)); assert.equal((await run("2027-06-30")).length, 0)
  await db.$transaction(tx => lib.resumePlan(tx, plan.id, "2027-06-15"))
  assert.equal((await db.billPlan.findUniqueOrThrow({ where: { id: plan.id } })).nextDue, "2027-06-30")
  await db.$transaction(tx => lib.stopPlan(tx, plan.id))
  // Under a contract it goes as far as the contract, and no further once that has ended.
  const under = (await save({ contractId: "k", payDay: "10", month: "2027-03" })).plan
  assert.deepEqual((await run("2027-06-01")).map(b => b.dueOn), ["2027-03-10", "2027-04-10"])
  assert.equal((await db.billPlan.findUniqueOrThrow({ where: { id: under.id } })).status, "已结束")
  await assert.rejects(db.$transaction(tx => lib.resumePlan(tx, under.id, "2027-06-01")), /已过结束日期/)
  // Renewed, it goes on where it left off.
  await db.contract.update({ where: { id: "k" }, data: { expiresOn: "2027-06-15" } })
  assert.deepEqual((await run("2027-06-01")).map(b => b.dueOn), ["2027-05-10", "2027-06-10"])
  // What falls due while the contract is ended is not billed once it is open again.
  await db.contract.update({ where: { id: "k" }, data: { expiresOn: "2028-04-15", status: "已终止" } }); await run("2027-08-20")
  await db.contract.update({ where: { id: "k" }, data: { status: "有效" } }); assert.deepEqual((await run("2027-08-20")).map(b => b.dueOn), [])
  assert.deepEqual(await db.billPlan.findUniqueOrThrow({ where: { id: under.id }, select: { status: true, nextDue: true } }), { status: "进行中", nextDue: "2027-09-10" })
  await db.contract.update({ where: { id: "k" }, data: { expiresOn: "2027-08-31" } })
  assert.deepEqual((await db.$transaction(tx => lib.issueBills(tx, "2027-08-20"))).ended.map(e => e.id), [under.id]); assert.deepEqual((await db.$transaction(tx => lib.issueBills(tx, "2027-08-21"))).ended, [])
  await save({ contractId: "k", payDay: "10", month: "2027-07", endDate: "2027-08-10" }, under.id, "2027-06-01")
  // With a later end it goes on by itself.
  assert.equal((await db.billPlan.findUniqueOrThrow({ where: { id: under.id } })).status, "进行中"); await db.contract.update({ where: { id: "k" }, data: { status: "已终止" } })
  assert.equal((await run("2027-07-01")).length, 0)
  assert.equal(lib.fillMonths("{年月} / {上月} / {下月}", "2027-01-10", "en"), "January 2027 / December 2026 / February 2027"); assert.equal(lib.fillMonths("{下月}", "2026-12-31", "zh"), "2027年1月")
  await db.billPlan.delete({ where: { id: plan.id } }); assert.equal(await db.bill.count({ where: { entityId: "p" } }), 7)
})
