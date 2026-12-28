import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { PrismaClient } from "@prisma/client"
import { currencyNote } from "../lib/account-currencies"
import { replaceCard } from "../lib/card-lifecycle"
import { accountName } from "../lib/payment"
import { recordReferences } from "../lib/record-references"
import { underBank } from "../lib/records"

test("升级时按原发卡行归入银行，其他账户和未填写的保持不变，换卡沿用银行", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ledger-banks-"))
  const db = new PrismaClient({ datasourceUrl: "file:" + join(dir, "test.db") + "?connection_limit=1" })
  try {
    const migrations = readdirSync("prisma/migrations").filter(name => /^\d/.test(name)).sort()
    const migrate = async (name: string) => {
      const sql = readFileSync(join("prisma/migrations", name, "migration.sql"), "utf8").replace(/^\s*--.*$/gm, "")
      for (const statement of sql.split(/;\s*(?:\n|$)/)) if (statement.trim()) await db.$executeRawUnsafe(statement)
    }
    const added = migrations.findIndex(name => name.endsWith("_banks"))
    for (const name of migrations.slice(0, added)) await migrate(name)
    await db.$executeRawUnsafe(`INSERT INTO "Entity" ("id","type","name") VALUES ('co','公司','公司')`)
    for (const [id, type, issuer] of [["credit", "信用卡", "汇丰"], ["account", "银行账户", " 汇丰 "], ["debit", "借记卡", "招行"], ["blank", "虚拟卡", ""], ["okx", "交易所账户", "OKX"]])
      await db.$executeRawUnsafe(`INSERT INTO "Card" ("id","entityId","type","name","issuer","currency") VALUES ('${id}','co','${type}','${id}','${issuer}','HKD')`)
    for (const name of migrations.slice(added)) await migrate(name)
    const cards = await db.card.findMany({ include: { bank: true }, orderBy: { id: "asc" } })
    assert.deepEqual(cards.map(c => [c.id, c.bank?.name ?? null, c.issuer]),
      [["account", "汇丰", ""], ["blank", null, ""], ["credit", "汇丰", ""], ["debit", "招行", ""], ["okx", null, "OKX"]])
    const { bankId } = cards[0]
    assert.equal(cards[2].bankId, bankId)
    assert.equal((await recordReferences(db, "banks", bankId!))["银行卡和账户"], 2)
    await assert.rejects(db.bank.delete({ where: { id: bankId! } }))
    const next = await db.$transaction(tx => replaceCard(tx, "credit", { name: "新卡", number: "", expiresOn: "" }, { on: "2026-12-26", reason: "", outstanding: false }, "2026-12-26"))
    assert.equal((await db.card.findUniqueOrThrow({ where: { id: next } })).bankId, bankId)
  } finally {
    await db.$disconnect()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("选项里带上银行和账户币种", () => {
  assert.equal(accountName({ name: "港币户", bank: { name: "汇丰" } }), "汇丰 · 港币户")
  assert.equal(accountName({ name: "汇丰公户", bank: { name: "汇丰" } }), "汇丰公户")
  assert.equal(accountName({ name: "微信", bank: null }), "微信")
  assert.equal(currencyNote({ type: "银行账户", currency: "HKD", extraCurrencies: "CNY,USD" }), "HKD、CNY、USD")
  assert.equal(currencyNote({ type: "银行账户", currency: "HKD", extraCurrencies: "CNY,USD,EUR" }), "HKD 等 4 种币种")
  assert.equal(currencyNote({ type: "信用卡", currency: "HKD", extraCurrencies: "" }), "")
  assert.deepEqual(["信用卡", "借记卡", "虚拟卡", "银行账户", "微信", "交易所账户", "其他"].map(underBank), [true, true, true, true, false, false, false])
})
