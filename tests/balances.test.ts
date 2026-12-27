import { after, before, test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { PrismaClient } from "@prisma/client"

const dir = mkdtempSync(join(tmpdir(), "ledger-balances-"))
process.env.DATABASE_URL = "file:" + join(dir, "test.db")
const db = new PrismaClient()
let lib: typeof import("../lib/balances")
before(async () => {
  const root = join(import.meta.dirname, "..", "prisma", "migrations")
  for (const name of readdirSync(root).filter(n => /^\d/.test(n)).sort()) for (const sql of readFileSync(join(root, name, "migration.sql"), "utf8").replace(/^\s*--.*$/gm, "").split(";").filter(s => s.trim())) await db.$executeRawUnsafe(sql)
  lib = await import("../lib/balances")
  await db.entity.create({ data: { id: "co", type: "公司", name: "甲" } })
  for (const [id, type, currency, extraCurrencies] of [["bank", "银行账户", "HKD", "USD"], ["pay", "其他", "HKD", ""], ["credit", "信用卡", "USD", ""]]) await db.card.create({ data: { id, type, name: id, entityId: "co", currency, extraCurrencies } })
})
after(async () => { await db.$disconnect(); rmSync(dir, { recursive: true, force: true }) })
const TODAY = "2026-03-31"
const entry = (cardId: string, kind: string, date: string, amount: bigint, fee = 0n, more = {}) => db.expense.create({ data: { kind, date, cardId, payerId: "co", ownerId: "co", categoryId: "cat-other", originalAmount: amount, originalCurrency: "HKD", bookedAmount: amount, bookedCurrency: "HKD", fee, status: "已入账", ...more } })
const check = (id: string, date: string, amount: string, currency = "HKD") => { const form = new FormData(); for (const [k, v] of Object.entries({ id, date, amount, currency, notes: "" })) form.set(k, v); return db.$transaction(tx => lib.saveCheck(tx, form, TODAY)) }
const held = async (id: string, currency = "HKD") => (await lib.balancesOf([id], TODAY)).get(id)!.find(h => h.currency === currency)

test("余额由已入账的收支、手续费和转账得出，核对后从实际余额继续", async () => {
  assert.deepEqual((await lib.balancesOf(["bank"], TODAY)).get("bank"), [])
  // Received by a platform, less its fee, a refund and a payout, which is no income of the bank account.
  await entry("pay", "收入", "2026-01-05", 100000n, 4000n); await entry("pay", "收入", "2026-01-06", -20000n, -500n, { status: "已退款" }); await entry("pay", "支出", "2026-01-07", 300n)
  await db.transfer.create({ data: { date: "2026-01-10", type: "提现", fromCardId: "pay", toCardId: "bank", fromAmount: 50000n, fromCurrency: "HKD", toAmount: 50000n, toCurrency: "HKD", fee: 200n } })
  assert.equal((await held("pay"))!.amount, 100000n - 4000n - 20000n + 500n - 300n - 50200n)
  assert.equal((await held("bank"))!.amount, 50000n)
  // Neither removed, unconfirmed, failed nor future entries count. The unconfirmed are told.
  await entry("bank", "支出", "2026-01-11", 1000n, 100n, { status: "待确认" }); await entry("bank", "支出", "2026-01-11", 7n, 0n, { status: "未扣款" }); await entry("bank", "支出", "2026-01-11", 7n, 0n, { deleted: true }); await entry("bank", "支出", "2026-04-01", 7n)
  let bank = (await held("bank"))!
  assert.deepEqual([bank.amount, bank.last, bank.waiting], [50000n, null, { count: 1, amount: -1100n }])
  // The day of the check is included in it.
  await check("bank", "2026-01-31", "2,000.00"); await entry("bank", "支出", "2026-01-31", 5000n); await entry("bank", "支出", "2026-02-01", 3000n, 100n)
  bank = (await held("bank"))!
  assert.deepEqual([bank.amount, bank.waiting.count, bank.since.map(m => [m.amount, m.balance]), bank.history[0].first], [196900n, 0, [[-3100n, 196900n]], true])
  await check("bank", "2026-02-28", "1960"); await check("bank", "2026-02-28", "1959"); bank = (await held("bank"))!
  assert.deepEqual([bank.amount, bank.history.map(h => [h.date, h.recorded, h.difference])[0]], [195900n, ["2026-02-28", 196900n, -1000n]])
  // Currencies stand apart, also in an exchange within one account.
  await db.transfer.create({ data: { date: "2026-03-01", type: "换汇", fromCardId: "bank", toCardId: "bank", fromAmount: 78000n, fromCurrency: "HKD", toAmount: 10000n, toCurrency: "USD" } })
  assert.deepEqual([(await held("bank"))!.amount, (await held("bank", "USD"))!.amount], [117900n, 10000n])
})

test("信用卡按未还金额核对，无效内容不保存", async () => {
  await check("credit", "2026-02-01", "100", "USD")
  assert.equal((await held("credit", "USD"))!.amount, -10000n)
  await db.transfer.create({ data: { date: "2026-02-10", type: "信用卡还款", fromCardId: "bank", toCardId: "credit", fromAmount: 4000n, fromCurrency: "USD", toAmount: 4000n, toCurrency: "USD" } })
  assert.equal((await held("credit", "USD"))!.amount, -6000n)
  await assert.rejects(check("credit", "2026-04-01", "1", "USD"), /不能晚于今天/); await assert.rejects(check("credit", "2026-02-30", "1", "USD"), /有效的日期/); await assert.rejects(check("credit", "2026-02-02", "1.234", "USD"), /小数/); await assert.rejects(check("credit", "2026-02-02", "", "USD"), /有效金额/); await assert.rejects(check("none", "2026-02-02", "1", "USD"), /已不存在/)
})
