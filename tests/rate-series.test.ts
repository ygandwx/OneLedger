import { after, before, test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { PrismaClient } from "@prisma/client"
import type { RatePoint } from "../lib/rate-math"

const dir = mkdtempSync(join(tmpdir(), "ledger-rates-"))
process.env.DATABASE_URL = "file:" + join(dir, "ledger.db") + "?connection_limit=1"
let db: PrismaClient
let lib: typeof import("../lib/rate-series")
let rates: typeof import("../lib/rates")
const realFetch = globalThis.fetch
const quote = (date: string, base: string, quote: string, rate: string, source = "自动"): RatePoint => ({ date, base, quote, rate, source })

before(async () => {
  ;({ db } = await import("../lib/db"))
  lib = await import("../lib/rate-series")
  rates = await import("../lib/rates")
  const root = join(__dirname, "../prisma/migrations")
  for (const name of readdirSync(root).filter(n => /^\d/.test(n)).sort())
    for (const sql of readFileSync(join(root, name, "migration.sql"), "utf8").split(/;\s*\n/).map(s => s.trim()).filter(Boolean))
      await db.$executeRawUnsafe(sql)
})
after(async () => { globalThis.fetch = realFetch; await db.$disconnect(); rmSync(dir, { recursive: true, force: true }) })

test("走势只用当天的报价，缺少的日子留空，手动报价优先并注明来源", () => {
  const points = [quote("2026-03-06", "EUR", "USD", "1.25"), quote("2026-03-06", "EUR", "CNY", "8"), quote("2026-03-07", "EUR", "CNY", "9"),
    quote("2026-03-08", "EUR", "USD", "1.25"), quote("2026-03-08", "EUR", "CNY", "8.5"), quote("2026-03-08", "USD", "CNY", "7", "手动")]
  assert.deepEqual(lib.seriesFrom(points, "USD", "CNY"), [{ date: "2026-03-06", rate: "6.4", source: "折算" }, { date: "2026-03-08", rate: "7", source: "手动" }])
  assert.deepEqual(lib.seriesFrom(points, "CNY", "EUR").map(p => [p.rate.slice(0, 6), p.source]), [["0.125", "自动"], ["0.1111", "自动"], ["0.1176", "自动"]])
  assert.deepEqual(lib.seriesFrom([...points, quote("2026-03-07", "XMR", "USD", "100", "手动")], "XMR", "CNY"), [{ date: "2026-03-07", rate: "640", source: "折算" }])
})

test("涨跌幅与小数位", () => {
  assert.deepEqual([lib.showChange("11", "10"), lib.showChange("9", "10"), lib.showChange("10.0001", "10"), lib.showChange("1")], ["+10.00%", "−10.00%", "0.00%", ""])
  assert.deepEqual(["173.128", "7.15186", "0.1398233", "0.00577"].map(rate => lib.showRate(rate)), ["173.13", "7.1519", "0.139823", "0.00577000"])
})

test("基准货币会记住，只接受法币", async () => {
  assert.equal(await lib.readBaseCurrency(), "USD")
  await lib.saveBaseCurrency("CNY")
  assert.equal(await lib.readBaseCurrency(), "CNY")
  await assert.rejects(lib.saveBaseCurrency("USDT"))
})

test("补齐历史时保留手动报价，之后按范围取数；很久以前的报价仍可用于折算", async () => {
  await db.exchangeRate.create({ data: quote("2026-03-02", "EUR", "CNY", "9", "手动") })
  let asked = ""
  const days = Array.from({ length: 31 }, (_, i) => new Date(Date.UTC(2026, 2, 1 + i)).toISOString().slice(0, 10))
  globalThis.fetch = async url => { asked = String(url); return Response.json(days.flatMap(date => [{ date, base: "EUR", quote: "CNY", rate: 8 }, { date, base: "EUR", quote: "USD", rate: 1.25 }])) }
  assert.equal(await rates.syncRates("2026-03-31", "2026-03-01"), 62)
  assert.match(asked, /from=2026-03-01&to=2026-03-31/)
  assert.equal(await db.exchangeRate.count(), 62)
  const month = await lib.rateSeries("EUR", "CNY", "1m", "2026-03-31")
  assert.deepEqual([month.series.length, month.incomplete, month.series[1].rate, month.series[1].source], [31, false, "9", "手动"])
  const year = await lib.rateSeries("USD", "CNY", "1y", "2026-03-31")
  assert.deepEqual([year.series.length, year.incomplete], [31, true])
  assert.equal(await rates.lookupRate("2026-12-01", "USD", "CNY"), "6.4")
  assert.equal(await rates.lookupRate("2026-02-01", "USD", "CNY"), null)
  await assert.rejects(rates.syncRates("2026-03-01", "2026-03-31"))
})
