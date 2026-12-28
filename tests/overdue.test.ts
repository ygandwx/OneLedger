import { after, before, test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { PrismaClient } from "@prisma/client"

const dir = mkdtempSync(join(tmpdir(), "ledger-overdue-"))
// One connection, because the PRAGMAs in the migrations apply to the connection that runs them.
process.env.DATABASE_URL = "file:" + join(dir, "ledger.db") + "?connection_limit=1"
delete process.env.TELEGRAM_BOT_TOKEN
delete process.env.TELEGRAM_CHAT_ID
let db: PrismaClient
let dueEvents: typeof import("../lib/due-items").dueEvents
let runDaily: typeof import("../lib/reminders").runDaily

before(async () => {
  ;({ db } = await import("../lib/db"))
  ;({ dueEvents } = await import("../lib/due-items"))
  ;({ runDaily } = await import("../lib/reminders"))
  const root = join(__dirname, "../prisma/migrations")
  for (const name of readdirSync(root).filter(n => /^\d/.test(n)).sort())
    for (const sql of readFileSync(join(root, name, "migration.sql"), "utf8").split(/;\s*\n/).map(s => s.trim()).filter(Boolean))
      await db.$executeRawUnsafe(sql)
  await db.entity.create({ data: { id: "hk", name: "香港公司", type: "公司", currency: "HKD" } })
  const item = { entityId: "hk", type: "年审", frequency: "每年", anchorDay: 20, nextDue: "2026-12-20" }
  await db.recurringItem.createMany({ data: [
    { ...item, id: "audit", title: "年审" },
    { ...item, id: "tax", title: "报税", frequency: "每月", nextDue: "2026-11-20" },
    { ...item, id: "once", title: "一次性", frequency: "一次性" },
    { ...item, id: "paused", title: "暂停", status: "暂停" },
    { ...item, id: "auto", title: "自动", autoGenerate: true },
  ] })
})
after(async () => { await db.$disconnect(); rmSync(dir, { recursive: true, force: true }) })

test("逾期未完成的事项一直显示，后续期次照常列出", async () => {
  const seen = (await dueEvents("2026-12-24", 30)).map(e => [e.id, e.date, e.daysBefore, Boolean(e.awaitingFinish)])
  assert.deepEqual(seen.sort(), [
    ["audit", "2026-12-20", -4, true], ["once", "2026-12-20", -4, true],
    ["tax", "2026-11-20", -34, true], ["tax", "2027-01-20", 27, false],
  ])
  assert.ok((await dueEvents("2028-06-01", 30)).some(e => e.id === "audit" && e.date === "2026-12-20"))
  assert.deepEqual((await dueEvents("2026-12-20", 0)).filter(e => e.id === "audit").map(e => [e.daysBefore, Boolean(e.awaitingFinish)]), [[0, true]])
})

test("逾期后每天提醒一次，只保留最新一条未读；完成后不再提醒", async () => {
  await db.recurringItem.deleteMany({ where: { id: { not: "audit" } } })
  for (const day of ["2026-12-20", "2026-12-21", "2026-12-22", "2026-12-22"]) await runDaily(day)
  const notices = () => db.notification.findMany({ where: { itemId: "audit" }, orderBy: { daysBefore: "desc" } })
  assert.deepEqual((await notices()).map(n => [n.daysBefore, n.read]), [[0, true], [-1, true], [-2, false]])
  assert.match((await notices())[2].message, /已逾期 2 天/)
  await db.recurringItem.update({ where: { id: "audit" }, data: { nextDue: "2027-12-20" } })
  await runDaily("2026-12-23")
  assert.equal((await notices()).length, 3)
})
