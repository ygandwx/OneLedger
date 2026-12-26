import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { PrismaClient } from "@prisma/client"
import { recordReferences } from "../lib/record-references"

async function upgraded(subjects: string[], check: (db: PrismaClient) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), "ledger-subjects-"))
  const db = new PrismaClient({ datasourceUrl: "file:" + join(dir, "test.db") + "?connection_limit=1" })
  try {
    const migrations = readdirSync("prisma/migrations").filter(name => /^\d/.test(name)).sort()
    const run = async (names: string[]) => {
      for (const name of names) {
        const sql = readFileSync(join("prisma/migrations", name, "migration.sql"), "utf8").replace(/^\s*--.*$/gm, "")
        for (const statement of sql.split(/;\s*(?:\n|$)/)) if (statement.trim()) await db.$executeRawUnsafe(statement)
      }
    }
    const added = migrations.findIndex(name => name.endsWith("_bank_subjects"))
    await run(migrations.slice(0, added))
    for (const id of subjects) await db.$executeRawUnsafe(`INSERT INTO "Entity" ("id","type","name") VALUES ('${id}','公司','${id}')`)
    await db.$executeRawUnsafe(`INSERT INTO "Bank" ("id","name") VALUES ('used','汇丰'),('empty','招行')`)
    for (const [i, id] of [...subjects, subjects[0]].entries()) await db.$executeRawUnsafe(`INSERT INTO "Card" ("id","entityId","type","name","currency","bankId") VALUES ('c${i}','${id}','银行账户','户','HKD','used')`)
    await run(migrations.slice(added))
    await check(db)
  } finally {
    await db.$disconnect()
    rmSync(dir, { recursive: true, force: true })
  }
}
const linked = async (db: PrismaClient) => Object.fromEntries((await db.bank.findMany({ include: { entities: { orderBy: { id: "asc" } } } })).map(b => [b.id, b.entities.map(e => e.id)]))

test("升级时银行按卡和账户关联主体，空银行只在仅有一个主体时归入", async () => {
  await upgraded(["a"], async db => assert.deepEqual(await linked(db), { used: ["a"], empty: ["a"] }))
  await upgraded(["a", "b"], async db => assert.deepEqual(await linked(db), { used: ["a", "b"], empty: [] }))
})

test("只含注册地的档案不妨碍删除主体，补充资料后保留", async () => {
  await upgraded(["a"], async db => {
    await db.companyProfile.create({ data: { entityId: "a", fullName: "a", jurisdiction: "中国香港" } })
    assert.equal((await recordReferences(db, "entities", "a"))["公司档案"], 0)
    await db.companyProfile.update({ where: { entityId: "a" }, data: { registrationNumber: "123" } })
    assert.equal((await recordReferences(db, "entities", "a"))["公司档案"], 1)
  })
})
