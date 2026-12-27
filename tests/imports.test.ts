import { after, before, test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { PrismaClient } from "@prisma/client"
import { dateOrderOf, detectColumns, readAmount, readDay, readStatement } from "../lib/statement"
import { decodeText, readCsv, readTable } from "../lib/table-file"
import { workbook } from "./workbook"
import { balances, type Movement } from "../lib/intercompany"

const root = mkdtempSync(join(tmpdir(), "oneledger-imports-"))
process.env.DATA_DIR = root
process.env.DATABASE_URL = "file:" + join(root, "ledger.db")
process.env.TZ = "Asia/Shanghai"
let db: PrismaClient
let lib: typeof import("../lib/imports") & typeof import("../lib/intercompany")
function form(values: Record<string, string>) { const data = new FormData(); for (const [key, value] of Object.entries(values)) data.set(key, value); return data }

before(async () => {
  writeFileSync(join(root, "ledger.db"), "")
  execFileSync("npx", ["prisma", "migrate", "deploy"], { env: process.env, stdio: "pipe" })
  ;({ db } = await import("../lib/db"))
  lib = { ...await import("../lib/imports"), ...await import("../lib/intercompany") }
  await db.entity.createMany({ data: [{ id: "me", type: "个人", name: "本人" }, { id: "co", type: "公司", name: "甲" }, { id: "old", type: "公司", name: "旧", archived: true }] })
  await db.bank.createMany({ data: [{ id: "w", name: "支付宝" }, { id: "b", name: "示例银行" }] })
  await db.card.createMany({ data: [{ id: "ali", bankId: "w", entityId: "me", type: "支付宝", name: "支付宝", currency: "CNY" }, { id: "debit", bankId: "b", entityId: "me", type: "借记卡", name: "借记卡", last4: "1234", currency: "CNY" }, { id: "corp", bankId: "b", entityId: "co", type: "银行账户", name: "对公户", currency: "USD", extraCurrencies: "EUR" }] })
  await db.website.create({ data: { id: "mt", name: "美团", url: "https://example.com" } })
})
after(async () => { await db.$disconnect(); rmSync(root, { recursive: true, force: true }) })

const ALIPAY = `------------------------------------------------------------------------------------
导出信息：
姓名：测试
支付宝账户：user@example.com
------------------------支付宝（中国）网络技术有限公司  电子客户回单------------------------
交易时间,交易分类,交易对方,对方账号,商品说明,收/支,金额,收/付款方式,交易状态,交易订单号,商家订单号,备注,
2026-12-01 12:30:00,餐饮美食,示例餐厅,abc***,午餐,支出,35.50,示例银行储蓄卡(1234),交易成功,2026120100001\t,M1\t,,
2026-12-02 09:00:00,日用百货,美团,abc***,"买菜, 水果",支出,20.00,余额宝,交易成功,2026120200002\t,M2\t,,
2026-12-03 09:00:00,转账红包,张三,abc***,转账,收入,100.00,,交易成功,2026120300003\t,,,
2026-12-04 09:00:00,投资理财,余额宝,abc***,转入,不计收支,500.00,余额,交易成功,2026120400004\t,,,
2026-12-05 09:00:00,餐饮美食,示例餐厅,abc***,晚餐,支出,60.00,示例银行储蓄卡(1234),交易关闭,2026120500005\t,,,
2026-12-06 09:00:00,退款,示例商店,abc***,退款-商品,不计收支,12.00,余额,退款成功,2026120600006\t,,,
`
/** The smallest workbook Excel would open: one sheet, shared strings, deflated parts. */
test("识别支付宝流水的标题行、方向和不计收支", () => {
  const table = readCsv(ALIPAY), settings = { ...detectColumns(table), currency: "CNY" }, { rows, unreadable } = readStatement(table, settings)
  assert.equal(table[settings.header][0], "交易时间")
  assert.deepEqual(rows.map(r => [r.date, r.kind, r.amount, r.note, r.state]), [["2026-12-01", "支出", 3550n, "", "待处理"], ["2026-12-02", "支出", 2000n, "", "待处理"], ["2026-12-03", "收入", 10000n, "", "待处理"], ["2026-12-04", "收入", 50000n, "不计收支", "已忽略"], ["2026-12-05", "支出", 6000n, "交易关闭", "已忽略"], ["2026-12-06", "收入", 1200n, "不计收支", "已忽略"]])
  assert.deepEqual([rows[1].description, rows[0].orderNumber, unreadable], ["买菜, 水果", "2026120100001", 0])
})

test("读取 GB18030、分号分隔、借贷两列和 Excel 文件", () => {
  const gbk = Buffer.concat([Buffer.from([0xc8, 0xd5, 0xc6, 0xda]), Buffer.from(",x")])
  assert.equal(decodeText(gbk), "日期,x")
  const bank = readCsv("Account;1\nBooking Date;Details;Debit;Credit;Currency\n25/12/2026;Hosting;1.234,50;;EUR\n26/12/2026;Client;;99,00;EUR\n;Total;1.234,50;99,00;\n27/12/2026;Broken;;;EUR\n")
  const read = readStatement(bank, { ...detectColumns(bank), currency: "USD" })
  assert.deepEqual([read.rows.map(r => [r.date, r.kind, r.amount, r.currency]), read.unreadable, read.unsureDates], [[["2026-12-25", "支出", 123450n, "EUR"], ["2026-12-26", "收入", 9900n, "EUR"]], 1, false])
  const wechat = readTable(workbook([["微信支付账单明细", ""], ["交易时间", "交易类型", "交易对方", "商品", "收/支", "金额(元)", "支付方式", "当前状态", "交易单号"], [46357.5, "商户消费", "A&B", "x", "支出", 12.300000000000001, "零钱", "支付成功", "100000000000000000000000001"], ["2026-12-02 10:00:00", "转账", "李四", "/", "收入", "¥1,000.00", "/", "已存入零钱", "2"]]))
  const rows = readStatement(wechat, { ...detectColumns(wechat), currency: "CNY" }).rows
  assert.deepEqual(rows.map(r => [r.date, r.counterparty, r.kind, r.amount, r.orderNumber, r.method, r.description]), [["2026-12-01", "A&B", "支出", 1230n, "100000000000000000000000001", "零钱", "x"], ["2026-12-02", "李四", "收入", 100000n, "2", "", ""]])
  assert.throws(() => readTable(Buffer.from("%PDF-1.4")), /PDF/)
  assert.throws(() => readTable(Buffer.from("504b030400000000", "hex")), /解压/)
  assert.throws(() => readTable(Buffer.concat([Buffer.from("504b0304", "hex"), Buffer.from("xl/ broken")])), /无法读取/)
})

test("日期和金额的各种写法", () => {
  assert.deepEqual(["2026/1/2 10:00", "20260102", "20260102153000", "2026年1月2日", "02-Jan-26", "Jan 2, 2026", "2026-13-01", "合计"].map(d => readDay(d, "")), ["2026-01-02", "2026-01-02", "2026-01-02", "2026-01-02", "2026-01-02", "2026-01-02", "", ""])
  assert.deepEqual([readDay("03/04/2026", "mdy"), readDay("03/04/2026", "dmy")], ["2026-03-04", "2026-04-03"])
  assert.deepEqual([dateOrderOf(["03/04/2026", "03/14/2026"]), dateOrderOf(["03/04/2026"])], [{ order: "mdy", unsure: false }, { order: "", unsure: true }])
  assert.deepEqual(["1,234.50", "-12", "(12.00)", "12.00-", "¥8", "USD 5.10", "1.234,56", "+3.1000", "", "-", "1.234"].map(a => readAmount(a, "USD")), [123450n, -1200n, -1200n, -1200n, 800n, 510n, 123456n, 310n, null, null, null])
  assert.equal(readAmount("1200", "JPY"), 1200n)
})

test("核对入账：资金来源、重复提示、只入一次，可撤销", async () => {
  await db.expense.create({ data: { date: "2026-11-30", payerId: "me", ownerId: "co", cardId: "debit", walletId: "ali", categoryId: "cat-other", counterparty: "示例餐厅", originalAmount: 3550n, originalCurrency: "CNY", bookedAmount: 3550n, bookedCurrency: "CNY", status: "已入账" } })
  const { id } = await lib.createBatch({ name: "a.csv", bytes: Buffer.from(ALIPAY) }, "ali")
  assert.deepEqual(await lib.createBatch({ name: "b.csv", bytes: Buffer.from(ALIPAY) }, "ali"), { id, repeated: true })
  const card = await db.card.findUniqueOrThrow({ where: { id: "ali" } }), pending = () => db.importRow.findMany({ where: { batchId: id, state: "待处理" }, orderBy: { position: "asc" } })
  const rows = await pending(), hints = await lib.suggestRows(db, card, rows)
  assert.deepEqual(rows.map(r => { const h = hints.get(r.id)!; return [h.source, h.ownerId, h.websiteId, Boolean(h.duplicate)] }), [["debit", "co", null, true], ["ali", "me", "mt", false], ["ali", "me", null, false]])
  const choose = (row: typeof rows[number], changes = {}) => ({ id: row.id, categoryId: row.kind === "收入" ? "cat-in-other" : "cat-other", ownerId: "me", source: "ali", ...changes })
  const run = (choices: ReturnType<typeof choose>[]) => db.$transaction(tx => lib.importRows(tx, id, choices))
  await assert.rejects(run([choose(rows[1], { categoryId: "cat-in-other" })]), /支出分类/)
  await assert.rejects(run([choose(rows[1], { ownerId: "old" })]), /归属主体/)
  await assert.rejects(run([choose(rows[1], { source: "" })]), /资金来源/)
  assert.equal(await run([choose(rows[1]), choose(rows[2])]), 2)
  await assert.rejects(run([choose(rows[1])]), /刚刚处理过/)
  const made = await db.expense.findMany({ where: { orderNumber: { not: "" } }, orderBy: { date: "asc" } })
  assert.deepEqual(made.map(e => [e.kind, e.cardId, e.walletId, e.websiteId, e.counterparty, e.bookedAmount]), [["支出", "ali", "ali", "mt", "美团", 2000n], ["收入", "ali", "ali", null, "张三", 10000n]])
  await assert.rejects(db.$transaction(tx => lib.applySettings(tx, id, { header: 0, columns: { date: 0, amount: 1 }, dateOrder: "", currency: "CNY" })), /已有入账/)
  await db.$transaction(tx => lib.setRowState(tx, id, [rows[0].id], "已忽略"))
  assert.equal((await db.importBatch.findUniqueOrThrow({ where: { id } })).table, "")
  assert.deepEqual(await db.$transaction(tx => lib.undoImport(tx, id)), { undone: 2, kept: 0 })
  assert.deepEqual([(await pending()).length, await db.expense.count({ where: { deleted: false } })], [2, 1])
})

test("转账和相同流水号也算重复，不支持的币种不能入账", async () => {
  await db.transfer.create({ data: { date: "2026-12-10", type: "提现", fromCardId: "corp", toCardId: "debit", fromAmount: 5000n, fromCurrency: "USD", toAmount: 35000n, toCurrency: "CNY", fee: 100n } })
  const { id } = await lib.createBatch({ name: "bank.csv", bytes: Buffer.from("Date,Description,Amount,Currency\n2026-12-11,Transfer,-51.00,USD\n2026-12-11,Fee,-1,CHF\n2026-12-12,Client,10,\n") }, "corp")
  const card = await db.card.findUniqueOrThrow({ where: { id: "corp" } }), rows = await db.importRow.findMany({ where: { batchId: id }, orderBy: { position: "asc" } })
  assert.deepEqual(rows.map(r => [r.state, r.note]), [["待处理", ""], ["已忽略", "币种 CHF 不支持"], ["待处理", ""]])
  assert.match((await lib.suggestRows(db, card, [rows[0]])).get(rows[0].id)!.duplicate, /转账记录/)
  await assert.rejects(db.$transaction(tx => lib.setRowState(tx, id, [rows[1].id], "待处理")), /不能恢复/)
  const odd = await lib.createBatch({ name: "odd.csv", bytes: Buffer.from("a,b,c\n2026-12-01,x,5\n") }, "corp")
  assert.equal(await db.importRow.count({ where: { batchId: odd.id } }), 0)
  await db.$transaction(tx => lib.applySettings(tx, odd.id, lib.settingsFrom(form({ header: "1", "column:date": "0", "column:amount": "2", "column:description": "1", currency: "EUR" }), card, 3, 2)))
  assert.deepEqual((await db.importRow.findMany({ where: { batchId: odd.id } })).map(r => [r.amount, r.currency]), [[500n, "EUR"]])
})

test("公司间往来：垫付、代收、借还款相抵，结清后不再计算", async () => {
  const move = (creditorId: string, debtorId: string, amount: bigint, currency = "USD"): Movement => ({ id: "", source: "loan", date: "", creditorId, debtorId, amount, currency, label: "" })
  assert.deepEqual(balances([move("a", "b", 100n), move("b", "a", 130n), move("a", "b", 5n, "EUR"), move("a", "c", 7n), move("c", "a", 7n)]), [{ creditorId: "b", debtorId: "a", currency: "USD", amount: 30n }, { creditorId: "a", debtorId: "b", currency: "EUR", amount: 5n }])
  const today = "2026-12-24", state = async () => balances((await lib.movements(db)).list).map(b => [b.debtorId, b.creditorId, b.amount, b.currency])
  // The lunch the person paid for the company in the test above.
  assert.deepEqual(await state(), [["co", "me", 3550n, "CNY"]])
  const { unsorted } = await lib.movements(db)
  assert.equal(unsorted.length, 1)
  await db.$transaction(tx => lib.sortTransfer(tx, unsorted[0].id, "借还款"))
  assert.deepEqual((await state()).sort(), [["co", "me", 3550n, "CNY"], ["me", "co", 5000n, "USD"]])
  const loan = (values: Record<string, string>) => db.$transaction(tx => lib.saveLoan(tx, "", form({ type: "还款", date: today, fromId: "me", toId: "co", amount: "50", currency: "USD", ...values }), today))
  await assert.rejects(loan({ toId: "me" }), /不同的主体/)
  await assert.rejects(loan({ amount: "0" }), /大于零/)
  await loan({})
  const lunch = await db.expense.findFirstOrThrow({ where: { deleted: false } })
  assert.equal(await db.$transaction(tx => lib.settleAdvances(tx, [lunch.id])), 1)
  await assert.rejects(db.$transaction(tx => lib.settleAdvances(tx, [lunch.id])), /请勾选/)
  assert.deepEqual(await state(), [])
})

test("下载的模板能被直接认出，示例行不会导入", async () => {
  const { template, isTemplate } = await import("../lib/table-templates"), { detectTable } = await import("../lib/table-import"), { readWorkbook } = await import("../lib/table-file"), { TABLE_FIELDS, TABLE_KINDS } = await import("../lib/table-fields")
  assert.equal(isTemplate("toString"), false)
  const statement = template("statement").body
  assert.throws(() => readTable(Buffer.from(statement)), /没有读到/)
  const filled = readTable(Buffer.from(statement + "2026-12-03,收入,1200.50,USD,甲客户,货款,R9,\r\n2026-12-04,支出,15,HKD,示例银行,手续费,,\r\n")), settings = detectColumns(filled)
  assert.deepEqual(Object.keys(settings.columns).sort(), ["amount", "counterparty", "currency", "date", "description", "direction", "order"])
  assert.deepEqual(readStatement(filled, { ...settings, currency: "HKD" }).rows.map(r => [r.date, r.kind, r.amount, r.currency, r.counterparty, r.description, r.orderNumber, r.state]), [["2026-12-03", "收入", 120050n, "USD", "甲客户", "货款", "R9", "待处理"], ["2026-12-04", "支出", 1500n, "HKD", "示例银行", "手续费", "", "待处理"]])
  for (const kind of Object.keys(TABLE_KINDS) as (keyof typeof TABLE_KINDS)[]) {
    const { body } = template(kind), [titles, example] = readCsv(body)
    assert.ok(example.every(Boolean), kind); assert.equal(titles.length, TABLE_FIELDS[kind].length + 1)
    // The example filled in as a row of one's own shows that every column is known.
    const [sheet] = readWorkbook(Buffer.from(body + example.slice(0, -1).join(",") + "\r\n")), found = detectTable(sheet.rows)!
    assert.deepEqual([sheet.rows.length, sheet.numbers, found.kind, found.columns], [2, [1, 3], kind, [...TABLE_FIELDS[kind].map(f => f.key), ""]], kind)
  }
  // Excel writes the example back in its own way. A row that says anything else is no longer the example.
  const titles = ["交易日期", "收支方向", "金额", "币种", "对方名称", "摘要", "流水号", "填写说明"], own = ["2026-12-01", "支出", "100", "HKD", "乙供应商", "服务器月费", "T0001", "模板示例，没有改动"]
  for (const day of ["2026/12/1", "12/1/2026", "1/12/2026", 46357]) assert.equal(readWorkbook(workbook([titles, [day, "支出", 100, "HKD", "示例商户", "服务器月费", "T0001", "模板示例，不会导入"], own]))[0].rows.length, 2, String(day))
  assert.deepEqual(readWorkbook(Buffer.from(template("customer").body.replaceAll("+85200000000", "8.52E+10") + "甲,,,,,,,\r\n"))[0].rows.map(r => r[0]), ["用户名称", "甲"])
  assert.equal(readTable(Buffer.from([titles, own].map(r => r.join(",")).join("\n")))[1][4], "乙供应商")
})

test("被 Excel 改短的长数字不当作流水号", async () => {
  const read = (table: string[][]) => readStatement(table, { ...detectColumns(table), currency: "HKD" })
  const csv = read(readCsv("日期,金额,流水号\n2026-10-01,-10,2.02612E+19\n2026-10-02,-10,2.02612E+19\n2026-10-03,-10,20261200000000000001"))
  assert.deepEqual([csv.shortened, csv.rows.map(r => r.orderNumber)], [2, ["", "", "20261200000000000001"]])
  const { withoutSecrets } = await import("../lib/table-import"), { readWorkbook } = await import("../lib/table-file")
  const book = workbook([["日期", "金额", "流水号"], ["2026-10-01", -10, 1234567890123450], ["2026-10-02", -10, "1234567890123450"], ["2026-10-03", -10, 85200000000]])
  const xlsx = read(readTable(book))
  assert.deepEqual([xlsx.shortened, xlsx.rows.map(r => r.orderNumber)], [1, ["", "1234567890123450", "85200000000"]])
  const { sheets, dropped } = withoutSecrets(readWorkbook(Buffer.from("用户名称,电话\n甲,8.52E+10\n乙,+85200000001")))
  assert.deepEqual(sheets[0].rows.map(r => r[1]), ["电话", "", "+85200000001"]); assert.match(dropped.join(), /1 个长数字/)
})

test("借记卡已记的收支，导入所属账户的流水时提示重复", async () => {
  await db.card.createMany({ data: [{ id: "acc", bankId: "b", entityId: "me", type: "银行账户", name: "账户", currency: "HKD" }, { id: "dc", bankId: "b", entityId: "me", type: "借记卡", name: "卡", currency: "HKD", drawsOnId: "acc" }, { id: "cc", bankId: "b", entityId: "me", type: "信用卡", name: "信用卡", currency: "HKD" }] })
  const entry = (cardId: string, amount: bigint, walletId: string | null = null) => db.expense.create({ data: { kind: "支出", date: "2026-10-05", cardId, walletId, payerId: "me", ownerId: "me", categoryId: "cat-other", originalAmount: amount, originalCurrency: "HKD", bookedAmount: amount, bookedCurrency: "HKD", status: "已入账" } })
  await entry("dc", 1000n); await entry("dc", 2000n, "ali"); await entry("acc", 4000n)
  await db.transfer.create({ data: { date: "2026-10-05", type: "信用卡还款", fromCardId: "dc", toCardId: "cc", fromAmount: 3000n, fromCurrency: "HKD", toAmount: 3000n, toCurrency: "HKD" } })
  const table = "日期,支出,收入,摘要\n" + [10, 20, 30, 40, 50].map(n => `2026-10-05,${n},,付款`).join("\n"), hints = async (cardId: string) => {
    const batch = await lib.createBatch({ name: cardId + ".csv", bytes: Buffer.from(table + (cardId === "dc" ? "\n" : "")) }, cardId), card = await db.card.findUniqueOrThrow({ where: { id: cardId } }), rows = await db.importRow.findMany({ where: { batchId: batch.id }, orderBy: { position: "asc" } })
    const found = await db.$transaction(tx => lib.suggestRows(tx, card, rows)); return rows.map(r => Boolean(found.get(r.id)!.duplicate))
  }
  assert.deepEqual(await hints("acc"), [true, true, true, true, false]); assert.deepEqual(await hints("dc"), [true, true, true, true, false])
})
