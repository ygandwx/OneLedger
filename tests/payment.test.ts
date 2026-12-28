import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { PrismaClient } from "@prisma/client"
import { describePayment, fundingFilter, paymentError, walletFilter } from "../lib/payment"
import { recordReferences, wouldLoseBindingHistory } from "../lib/record-references"
import { calculateReport } from "../lib/report-totals"

const wechat = { id: "wx", type: "微信", name: "我的微信" }
const alipay = { id: "ali", type: "支付宝", name: "公司支付宝" }
const bank = { id: "cmb", type: "借记卡", name: "招行", last4: "1234" }

test("钱包付款必须指明余额或绑定卡，原有未区分记录可保留", () => {
  assert.equal(paymentError(bank, null, false), null)
  assert.equal(paymentError(wechat, wechat, false), null)
  assert.equal(paymentError(bank, wechat, false), null)
  assert.match(paymentError(wechat, null, false)!, /资金来源/)
  assert.equal(paymentError(wechat, null, true), null)
  assert.match(paymentError(null, wechat, true)!, /资金来源/)
  assert.ok(paymentError(alipay, wechat, false))
  assert.ok(paymentError(bank, bank, false))
  assert.ok(paymentError({ id: "tron", type: "链上钱包", name: "USDT" }, wechat, false))
  assert.deepEqual(describePayment(wechat, wechat), { tool: "我的微信", source: "余额" })
  assert.deepEqual(describePayment(bank, wechat), { tool: "我的微信", source: "绑定卡 招行 · 1234" })
  assert.deepEqual(describePayment(bank, null), { tool: "招行 · 1234", source: "" })
  assert.equal(describePayment(wechat, null).source, "未区分余额或绑定卡")
})

test("迁移保留已有支出，筛选、引用和报表按实际扣款账户各计一次", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ledger-"))
  const db = new PrismaClient({ datasourceUrl: "file:" + join(dir, "test.db") + "?connection_limit=1" })
  try {
    const migrations = readdirSync("prisma/migrations").filter(name => /^\d/.test(name)).sort()
    const migrate = async (name: string) => {
      const sql = readFileSync(join("prisma/migrations", name, "migration.sql"), "utf8").replace(/^\s*--.*$/gm, "")
      for (const statement of sql.split(/;\s*(?:\n|$)/)) if (statement.trim()) await db.$executeRawUnsafe(statement)
    }
    const added = migrations.findIndex(name => name.endsWith("_expense_wallet"))
    for (const name of migrations.slice(0, added)) await migrate(name)
    await db.$executeRawUnsafe(`INSERT INTO "Entity" ("id","type","name") VALUES ('me','个人','我')`)
    for (const c of [wechat, alipay, bank]) await db.$executeRawUnsafe(`INSERT INTO "Card" ("id","entityId","type","name","currency") VALUES ('${c.id}','me','${c.type}','${c.name}','CNY')`)
    await db.$executeRawUnsafe(`INSERT OR IGNORE INTO "Category" ("id","name") VALUES ('cat-other','其他')`)
    const old = (id: string, card: string) => db.$executeRawUnsafe(`INSERT INTO "Expense" ("id","date","cardId","payerId","ownerId","originalAmount","originalCurrency","bookedAmount","bookedCurrency","categoryId","status")
      VALUES ('${id}','2026-05-01','${card}','me','me',100,'CNY',100,'CNY','cat-other','已入账')`)
    await old("old-wx", "wx"); await old("old-bank", "cmb")
    const before = await db.$queryRawUnsafe<object[]>(`SELECT * FROM "Expense" ORDER BY "id"`)
    for (const name of migrations.slice(added)) await migrate(name)
    // Prisma caches the column list per statement, so the second read has its own text.
    const after = await db.$queryRawUnsafe<object[]>(`SELECT * /* migrated */ FROM "Expense" ORDER BY "id"`)
    assert.deepEqual(after.map(row => ({ ...row })), before.map(row => ({ ...row, walletId: null, kind: "支出", counterparty: "", claimedOn: null, claimTransferId: null, claimNote: "" })))

    await db.website.create({ data: { id: "site", name: "站点" } })
    await db.account.create({ data: { id: "acc", websiteId: "site", entityId: "me", identifier: "a" } })
    const base = { date: "2026-05-02", payerId: "me", ownerId: "me", originalAmount: 100n, originalCurrency: "CNY", bookedAmount: 100n, bookedCurrency: "CNY", categoryId: "cat-other", status: "已入账" }
    await db.expense.create({ data: { ...base, id: "wx-balance", cardId: "wx", walletId: "wx" } })
    await db.expense.create({ data: { ...base, id: "wx-bank", cardId: "cmb", walletId: "wx", accountId: "acc" } })
    await db.expense.create({ data: { ...base, id: "ali-bank", cardId: "cmb", walletId: "ali" } })
    const ids = async (...AND: ReturnType<typeof walletFilter>[]) =>
      (await db.expense.findMany({ where: { AND }, orderBy: { id: "asc" } })).map(e => e.id)
    assert.deepEqual(await ids(walletFilter("wx")), ["old-wx", "wx-balance", "wx-bank"])
    assert.deepEqual(await ids(walletFilter("wx"), { cardId: "cmb" }), ["wx-bank"])
    assert.deepEqual(await ids(fundingFilter("balance")), ["wx-balance"])
    assert.deepEqual(await ids(fundingFilter("card")), ["ali-bank", "wx-bank"])
    assert.deepEqual(await ids(fundingFilter("unspecified")), ["old-wx"])
    assert.equal((await db.expense.findMany({ where: fundingFilter("") })).length, 5)
    assert.equal((await recordReferences(db, "cards", "wx"))["收支"], 3)

    // Bindings keep their history for wallet and direct payments alike.
    const period = { accountId: "acc", startDate: "2026-01-01", endDate: null }
    assert.equal(await wouldLoseBindingHistory(db, { ...period, cardId: "wx" }, { ...period, cardId: "ali" }), true)
    await db.expense.update({ where: { id: "wx-bank" }, data: { walletId: null } })
    assert.equal(await wouldLoseBindingHistory(db, { ...period, cardId: "cmb" }, { ...period, cardId: "wx" }), true)
    await db.expense.update({ where: { id: "wx-bank" }, data: { walletId: "wx" } })

    const rows = await db.expense.findMany({ include: { card: true, payer: true } })
    const person = { id: "me", label: "我" }
    const report = await calculateReport(rows.map(row => ({ ...row, group: { id: row.cardId!, label: row.card!.name }, payer: person, owner: person })),
      "owner", false, null, async () => null)
    assert.equal(report.totals[0].amount, 500n)
    assert.deepEqual(Object.fromEntries(report.breakdown.map(b => [b.id, b.amount])), { wx: 200n, cmb: 300n })
  } finally {
    await db.$disconnect()
    rmSync(dir, { recursive: true, force: true })
  }
})
