import { after, before, test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { PrismaClient } from "@prisma/client"

const dir = mkdtempSync(join(tmpdir(), "ledger-petty-"))
process.env.DATABASE_URL = "file:" + join(dir, "test.db") + "?connection_limit=1"
const db = new PrismaClient(), TODAY = "2026-03-31"
let lib: typeof import("../lib/petty-cash"), balances: typeof import("../lib/balances"), person = ""
const form = (values: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(values)) f.set(k, v); return f }
before(async () => {
  const root = join(import.meta.dirname, "..", "prisma", "migrations")
  for (const name of readdirSync(root).filter(n => /^\d/.test(n)).sort()) for (const sql of readFileSync(join(root, name, "migration.sql"), "utf8").replace(/^\s*--.*$/gm, "").split(";").filter(s => s.trim())) await db.$executeRawUnsafe(sql)
  lib = await import("../lib/petty-cash"); balances = await import("../lib/balances")
  for (const [id, jurisdiction] of [["cn", "中国大陆"], ["hk", "中国香港"]]) await db.entity.create({ data: { id, type: "公司", name: id, profile: { create: { fullName: id, jurisdiction } } } })
  for (const [id, entityId] of [["bank", "cn"], ["other", "hk"]]) await db.card.create({ data: { id, type: "银行账户", name: id, entityId, currency: "CNY" } })
})
after(async () => { await db.$disconnect(); rmSync(dir, { recursive: true, force: true }) })

const spend = async (amount: bigint, more = {}) => (await db.expense.create({ data: { kind: "支出", date: "2026-02-01", cardId: person, payerId: "cn", ownerId: "cn", categoryId: "cat-other", originalAmount: amount, originalCurrency: "CNY", bookedAmount: amount, bookedCurrency: "CNY", status: "已入账", ...more } })).id
const move = (action: string, amount: string, more = {}) => db.$transaction(tx => lib.saveFund(tx, form({ cardId: person, accountId: "bank", action, amount, date: "2026-01-05", ...more }), TODAY))
const mark = (op: string, ids: string[], more = {}) => db.$transaction(tx => lib.markClaims(tx, op, ids, { on: "2026-03-01", transferId: "", note: "", ...more }, TODAY))
/** 还需核销或退回, 待报销 and 借款未还, which always make up the balance of the account. */
const stand = async () => {
  const { transfers, entries } = await lib.readFunds(db), [sum] = lib.fundTotals(person, transfers, entries), held = lib.stillHeld(sum), lent = lib.stillLent(sum)
  assert.equal((await balances.balancesOf([person], TODAY)).get(person)!.find(h => h.currency === "CNY")!.amount, held - sum.waiting + lent)
  return [held, sum.waiting, lent].map(Number)
}

test("备用金、报销款和借款分开计算，合计等于账户余额", async () => {
  await assert.rejects(db.$transaction(tx => lib.savePerson(tx, form({ entityId: "hk", name: "甲" }))), /中国大陆/)
  person = (await db.$transaction(tx => lib.savePerson(tx, form({ entityId: "cn", name: "甲" })))).id
  await assert.rejects(db.$transaction(tx => lib.savePerson(tx, form({ entityId: "cn", name: "甲" }))), /已有/)
  await assert.rejects(move("give", "0"), /大于零/); await assert.rejects(move("give", "1", { accountId: "other" }), /这家公司/); await assert.rejects(move("give", "1", { date: "2026-04-01" }), /今天/); await assert.rejects(move("toString", "1"), /事项/)
  await move("give", "1000"); await move("back", "100"); await move("lend", "500"); await move("settle", "200")
  assert.deepEqual(await stand(), [90000, 0, 30000])
  // A transfer entered elsewhere says nothing and counts as petty cash. What it cost to give back is the person's.
  await db.transfer.create({ data: { date: "2026-01-06", type: "其他", fromCardId: person, toCardId: "bank", fromAmount: 900n, fromCurrency: "CNY", toAmount: 900n, toCurrency: "CNY", fee: 100n } })
  await spend(5000n, { kind: "收入", categoryId: "cat-in-other" })
  assert.deepEqual(await stand(), [94000, 0, 30000])
})

test("收款方可以加入自定义公司，也可以移出", async () => {
  const run = <T>(work: (tx: Parameters<Parameters<typeof db.$transaction>[0]>[0]) => Promise<T>) => db.$transaction(work), save = (id: string, name: string) => run(tx => lib.saveClaimCompany(tx, id, name)), move = (ids: string[], to: string | null) => run(tx => lib.movePayees(tx, ids, to))
  const listed = async () => Object.fromEntries((await lib.readFunds(db)).claimCompanies.map(c => [c.name, c.payees.map(p => p.payee).sort()]))
  const [a, again, b, none] = [await spend(1n, { counterparty: "甲子公司" }), await spend(1n, { counterparty: "甲子公司" }), await spend(1n, { counterparty: "乙子公司" }), await spend(1n)]
  const { id } = await save("", "示例"), other = await save("", "另一家")
  await assert.rejects(save("", ""), /名称/); await assert.rejects(save("", "示例"), /已有/); await assert.rejects(save(other.id, "示例"), /已有/)
  await assert.rejects(move([], id), /勾选/); await assert.rejects(move([a, "gone"], id), /变化/); await assert.rejects(move([a], "gone"), /找不到/); await assert.rejects(move([a, none], id), /没填收款方/)
  assert.equal(await move([a, again, b], id), 2)
  assert.deepEqual(await listed(), { 另一家: [], 示例: ["乙子公司", "甲子公司"] })
  // The entries keep the payee on the invoice.
  assert.equal((await db.expense.findUniqueOrThrow({ where: { id: a } })).counterparty, "甲子公司")
  await move([b], other.id); await save(id, "新名称"); assert.equal(await move([again], null), 1)
  assert.deepEqual(await listed(), { 另一家: ["乙子公司"], 新名称: [] })
  await assert.rejects(move([a], null), /不需要移出/)
  const at = lib.companyFinder((await lib.readFunds(db)).claimCompanies)
  assert.deepEqual(["乙子公司", "新名称", "甲子公司"].map(p => at(p)?.name), ["另一家", "新名称", undefined])
  // A payee that bears the company's name stays when the company gets another one, unless it is listed elsewhere.
  const same = await save("", "甲子公司"); await save(same.id, "甲集团")
  assert.deepEqual((await listed()).甲集团, ["甲子公司"])
  await save(same.id, "乙子公司"); await save(same.id, "甲集团")
  assert.deepEqual(await listed(), { 另一家: ["乙子公司"], 新名称: [], 甲集团: ["甲子公司"] })
  await db.claimCompany.delete({ where: { id: same.id } })
  await db.claimCompany.delete({ where: { id: other.id } })
  assert.equal(await db.claimPayee.count(), 0)
  await db.claimCompany.deleteMany(); await db.expense.deleteMany({ where: { id: { in: [a, again, b, none] } } })
})

test("垫付默认待报销，可批量标为已报销、退回和恢复", async () => {
  const [a, b, c, unsure, refunded] = [await spend(20000n), await spend(30000n, { fee: 50n }), await spend(4000n), await spend(700n, { status: "待确认" }), await spend(800n)]
  await db.expense.create({ data: { ...(await db.expense.findUniqueOrThrow({ where: { id: refunded } })), id: "back", refundOfId: refunded, originalAmount: -800n, bookedAmount: -800n, status: "已退款" } })
  assert.deepEqual(await stand(), [94000, 54050, 30000])
  await move("repay", "300.50"); await move("lend", "1")
  const [paid, lent] = await Promise.all(["报销款", "借款"].map(async fundKind => (await db.transfer.findFirstOrThrow({ where: { fundKind }, orderBy: { createdAt: "desc" } })).id))
  await assert.rejects(mark("accept", []), /勾选/); await assert.rejects(mark("accept", [a, unsure]), /待确认/); await assert.rejects(mark("accept", [a, "gone"]), /变化/); await assert.rejects(mark("accept", [a], { on: "2026-04-01" }), /今天/)
  await assert.rejects(mark("accept", [a], { transferId: lent }), /垫付人/); await assert.rejects(mark("reject", [refunded]), /已退款/)
  assert.equal(await mark("accept", [a]), 1); assert.equal(await mark("accept", [b, b], { transferId: paid }), 1)
  assert.deepEqual(await stand(), [94000 + 30050 - 50050, 4000, 30100])
  // Accepted again together with others, neither the day nor the transfer may be lost.
  await assert.rejects(mark("accept", [c, b], { on: "2026-03-20" }), /已报销/)
  assert.deepEqual((await db.expense.findMany({ where: { id: { in: [b, c] } }, orderBy: { bookedAmount: "desc" } })).map(e => [e.claimedOn, e.claimTransferId]), [["2026-03-01", paid], [null, null]])
  // Sent back, it is no cost of the company any more and may not be accepted as it is.
  await mark("reject", [c, b], { note: "抬头不符" })
  const sent = await db.expense.findUniqueOrThrow({ where: { id: b } })
  assert.deepEqual([sent.status, sent.claimedOn, sent.claimTransferId, sent.claimNote, lib.claimState(sent)], ["未扣款", null, null, "抬头不符", "已退回"])
  await assert.rejects(mark("accept", [c]), /恢复/)
  assert.deepEqual(await stand(), [94000 + 30050 - 20000, 0, 30100])
  await mark("reopen", [a, b, c])
  assert.deepEqual((await db.expense.findMany({ where: { id: { in: [a, b, c] } } })).map(e => [e.status, e.claimedOn, e.claimNote, lib.claimState(e)]), Array(3).fill(["已入账", null, "", "待报销"]))
  assert.deepEqual(await stand(), [124050, 54050, 30100])
  await assert.rejects(mark("other", [a]), /无效/)
})
