import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { PrismaClient } from "@prisma/client"
import { ENTRY_KINDS, ENTRY_STATUSES } from "../lib/expense-form"
import { CURRENCIES, convertMinor, fromMinor, toMinor } from "../lib/money"
import { resolveRate, type RatePoint } from "../lib/rate-math"
import { calculateReport, combineTotals } from "../lib/report-totals"
import { readTransfer } from "../lib/transfer"

test("虚拟货币按各自精度存取，显示时省去多余的零", () => {
  assert.equal(toMinor("20.123456", "USDT"), 20123456n)
  assert.throws(() => toMinor("0.0000001", "USDC"))
  assert.equal(toMinor("0.000000000001", "XMR"), 1n)
  assert.equal(toMinor("9000000", "XMR"), 9000000000000000000n)
  assert.equal(fromMinor(1500000000000n, "XMR"), "1.50")
  assert.equal(fromMinor(20123456n, "USDT"), "20.123456")
  assert.equal(fromMinor(-1n, "XMR"), "-0.000000000001")
  assert.equal(convertMinor(1500000n, "USDT", "CNY", "7.2"), 1080n)
  assert.equal(convertMinor(1080n, "CNY", "XMR", "0.001"), 10800000000n)
})

test("虚拟货币报价可经法币折算，且不影响法币之间的汇率", () => {
  const quote = (date: string, base: string, to: string, rate: string, source = "自动"): RatePoint => ({ date, base, quote: to, rate, source })
  const points = [quote("2026-03-06", "EUR", "USD", "1.25"), quote("2026-03-06", "EUR", "CNY", "8"),
    quote("2026-03-02", "USDT", "USD", "0.5", "手动"), quote("2026-03-02", "XMR", "USDT", "300", "手动"), quote("2026-03-03", "XMR", "USD", "200", "手动")]
  assert.equal(resolveRate(points, "2026-03-07", "USDT", "USD"), "0.5")
  assert.equal(resolveRate(points, "2026-03-07", "USDT", "CNY"), "3.2")
  assert.equal(resolveRate(points, "2026-03-07", "CNY", "USDT"), "0.3125")
  assert.equal(resolveRate(points, "2026-03-07", "XMR", "USDT"), "400")
  assert.equal(resolveRate(points, "2026-03-02", "XMR", "USDT"), "300")
  assert.equal(resolveRate(points, "2026-03-01", "USDT", "USD"), null)
  assert.equal(resolveRate(points, "2026-03-07", "USDC", "USD"), null)
  const c2c = [...points, quote("2026-03-07", "USDT", "USD", "1", "手动"), quote("2026-03-07", "USDT", "CNY", "9", "手动")]
  assert.equal(resolveRate(c2c, "2026-03-07", "USD", "CNY"), "6.4")
  assert.equal(resolveRate(c2c, "2026-03-07", "USDT", "CNY"), "9")
})

test("收入按扣手续费后的到账金额计入，退款冲减，代收方欠归属方", async () => {
  const row = { kind: "收入", status: "已入账", bookedAmount: 1000n, fee: 30n, deleted: false, settled: false, date: "2026-04-10",
    group: { id: "s", label: "销售" }, bookedCurrency: "USD", payer: { id: "a", label: "个人" }, owner: { id: "b", label: "公司" } }
  const income = await calculateReport([row, { ...row, status: "已退款", bookedAmount: -200n, fee: -6n }, { ...row, status: "未到账" }, { ...row, status: "待确认" }],
    "owner", false, null, async () => null)
  assert.equal(income.totals[0].amount, 776n)
  assert.deepEqual(income.advances.map(a => [a.label, a.amount]), [["公司 → 个人", 776n]])
  const expense = await calculateReport([{ ...row, kind: "支出" }, { ...row, kind: "支出", bookedCurrency: "USDT" }], "owner", false, null, async () => null)
  assert.deepEqual(combineTotals(income.totals, expense.totals).map(t => [t.currency, t.income, t.expense]), [["USD", 776n, 1030n], ["USDT", 0n, 1030n]])
})

test("转账两边金额与币种须一致，跨币种须填到账金额", () => {
  const form = (changes: Record<string, string>) => {
    const data = new FormData()
    for (const [key, value] of Object.entries({ date: "2026-05-01", type: "提现", fromCardId: "a", toCardId: "b", fromAmount: "100", fromCurrency: "CNY", toCurrency: "CNY", fee: "0.1", ...changes })) data.set(key, value)
    return data
  }
  const plain = readTransfer(form({}))
  assert.deepEqual([plain.fromAmount, plain.toAmount, plain.fee], [10000n, 10000n, 10n])
  const buy = readTransfer(form({ toCurrency: "USDT", toAmount: "13.9" }))
  assert.equal(buy.toAmount, 13900000n)
  assert.equal(readTransfer(form({ toCardId: "a", toCurrency: "USDT", toAmount: "13.9" })).toCardId, "a")
  assert.throws(() => readTransfer(form({ toCurrency: "USDT" })), /到账金额/)
  assert.throws(() => readTransfer(form({ toAmount: "99" })), /手续费/)
  assert.throws(() => readTransfer(form({ toCardId: "a" })), /不同币种/)
  assert.throws(() => readTransfer(form({ fromAmount: "0" })), /大于零/)
  assert.throws(() => readTransfer(form({ fee: "-1" })), /不能为负/)
})

test("迁移重建表时保留全部数据和关联，数据库接受应用提供的每种币种、状态和收支类型", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ledger-"))
  const db = new PrismaClient({ datasourceUrl: "file:" + join(dir, "test.db") + "?connection_limit=1" })
  try {
    const migrate = async (name: string) => {
      const sql = readFileSync(join("prisma/migrations", name, "migration.sql"), "utf8").replace(/^\s*--.*$/gm, "")
      for (const statement of sql.split(/;\s*(?:\n|$)/)) if (statement.trim()) await (/^\s*PRAGMA/.test(statement) ? db.$queryRawUnsafe(statement) : db.$executeRawUnsafe(statement))
    }
    const migrations = readdirSync("prisma/migrations").filter(name => /^\d/.test(name)).sort()
    const added = migrations.findIndex(name => name.endsWith("_income_transfers_crypto"))
    for (const name of migrations.slice(0, added)) await migrate(name)
    for (const sql of [`INSERT INTO "Entity" ("id","type","name","notes") VALUES ('me','个人','我','备注')`,
      `INSERT INTO "Card" ("id","entityId","type","name","currency","creditLimit","termsCurrency") VALUES ('new','me','信用卡','新卡','CNY',100,'USD'), ('wx','me','微信','微信','CNY',NULL,NULL)`,
      `INSERT INTO "Card" ("id","entityId","type","name","currency","status","replacementId") VALUES ('old','me','信用卡','旧卡','CNY','停用','new')`,
      `INSERT INTO "RecurringItem" ("id","type","title","entityId","cardId","amount","currency","frequency","anchorDay","nextDue") VALUES ('r','订阅','订阅','me','new',5,'USD','每月',1,'2026-06-01')`,
      `INSERT INTO "ExchangeRate" ("id","date","base","quote","rate","source") VALUES ('fx','2026-05-01','EUR','USD','1.2','自动')`,
      `INSERT INTO "Expense" ("id","date","cardId","walletId","payerId","ownerId","originalAmount","originalCurrency","bookedAmount","bookedCurrency","categoryId","status","recurringId","occurrenceDate") VALUES ('e','2026-05-01','new','wx','me','me',100,'CNY',100,'CNY','cat-other','已入账','r','2026-05-01')`,
      `INSERT INTO "Expense" ("id","date","payerId","ownerId","originalAmount","originalCurrency","bookedAmount","bookedCurrency","categoryId","status","refundOfId") VALUES ('back','2026-05-02','me','me',-100,'CNY',-100,'CNY','cat-other','已退款','e')`,
      `INSERT INTO "StoredFile" ("id","entityId","category","title","expenseId","path","originalName","size","mimeType") VALUES ('f','me','发票收据','票','e','p','a.pdf',1,'application/pdf')`]) await db.$executeRawUnsafe(sql)
    const tables = ["Entity", "Card", "RecurringItem", "ExchangeRate", "Expense", "StoredFile", "Category"]
    const dump = async (note: string) => Object.fromEntries(await Promise.all(tables.map(async t => [t, await db.$queryRawUnsafe<Record<string, unknown>[]>(`SELECT * /* ${note} */ FROM "${t}" ORDER BY "id"`)] as const)))
    const before = await dump("before")
    for (const name of migrations.slice(added)) await migrate(name)
    const after = await dump("after")
    for (const t of tables) for (const row of before[t]) {
      const kept = after[t].find(r => r.id === row.id)!
      for (const [column, value] of Object.entries(row)) assert.deepEqual(kept[column], value, `${t}.${column}`)
    }
    assert.deepEqual(await db.$queryRawUnsafe("PRAGMA foreign_key_check"), [])
    assert.equal((await db.expense.findUniqueOrThrow({ where: { id: "e" } })).kind, "支出")
    await assert.rejects(db.card.delete({ where: { id: "new" } }))
    await assert.rejects(db.expense.create({ data: { date: "2026-05-01", recurringId: "r", occurrenceDate: "2026-05-01", payerId: "me", ownerId: "me", originalAmount: 1n, originalCurrency: "CNY", bookedAmount: 1n, bookedCurrency: "CNY", categoryId: "cat-other", status: "已入账" } }))

    for (const currency of CURRENCIES) {
      await db.entity.create({ data: { type: "公司", name: currency, currency } })
      await db.card.create({ data: { id: currency, entityId: "me", type: "链上钱包", name: currency, currency, termsCurrency: currency } })
      await db.recurringItem.create({ data: { type: "订阅", title: currency, entityId: "me", currency, frequency: "每月", anchorDay: 1, nextDue: "2026-06-01" } })
      if (currency !== "USD") await db.exchangeRate.create({ data: { date: "2026-05-03", base: currency, quote: "USD", rate: "1", source: "手动" } })
      await db.transfer.create({ data: { date: "2026-05-03", type: "其他", fromCardId: "new", toCardId: currency, fromAmount: 1n, fromCurrency: currency, toAmount: 1n, toCurrency: currency } })
      for (const kind of ENTRY_KINDS) for (const status of [...ENTRY_STATUSES[kind], "已退款"]) await db.expense.create({ data: { kind, status, date: "2026-05-03", payerId: "me", ownerId: "me",
        originalAmount: 1n, originalCurrency: currency, bookedAmount: 1n, bookedCurrency: currency, categoryId: "cat-other" } })
    }
    await assert.rejects(db.transfer.create({ data: { date: "2026-05-03", type: "其他", fromCardId: "new", toCardId: "wx", fromAmount: 0n, fromCurrency: "CNY", toAmount: 1n, toCurrency: "CNY" } }))
  } finally {
    await db.$disconnect()
    rmSync(dir, { recursive: true, force: true })
  }
})
