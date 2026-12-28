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

test("基准货币会记住，也可以选虚拟货币", async () => {
  assert.equal(await lib.readBaseCurrency(), "USD")
  await lib.saveBaseCurrency("CNY")
  assert.equal(await lib.readBaseCurrency(), "CNY")
  await lib.saveBaseCurrency("USDT")
  assert.equal(await lib.readBaseCurrency(), "USDT")
  await lib.saveBaseCurrency("CNY")
  await assert.rejects(lib.saveBaseCurrency("BTC"))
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

/** Answers like the two price services. `down` names the one that fails. */
function services(down = "") {
  const asked: string[] & { since?: string } = [], at = (date: string) => Date.parse(date + "T00:00:00Z") / 1000
  globalThis.fetch = async input => {
    const url = new URL(String(input)), coins = url.host === "api.kraken.com"
    asked.push(coins ? url.searchParams.get("pair")! : "fiat")
    if (coins) asked.since = new Date(Number(url.searchParams.get("since")) * 1000).toISOString().slice(0, 10)
    if (down === (coins ? "coins" : "fiat")) return new Response("", { status: 503 })
    if (!coins) return Response.json([{ date: "2026-04-10", base: "EUR", quote: "CNY", rate: 8 }, { date: "2026-04-10", base: "EUR", quote: "USD", rate: 1.25 }])
    const price = url.searchParams.get("pair") === "XMRUSD" ? "200" : "0.999", day = (date: string) => [at(date), "1", "1", "1", price, "1", "1", 1]
    return Response.json({ error: [], result: { ANY: [day("2026-04-01"), day("2026-04-09"), day("2026-04-10"), day("2026-04-11")], last: at("2026-04-10") } })
  }
  return asked
}

test("虚拟货币取每日收盘价，手动报价不覆盖，可以折算成其他币种或作基准", async () => {
  await db.exchangeRate.create({ data: quote("2026-04-09", "XMR", "USD", "180", "手动") })
  services()
  assert.deepEqual(await rates.syncQuotes("2026-04-10", "2026-04-03"), { count: 8, failed: [] })
  assert.deepEqual((await db.exchangeRate.findMany({ where: { base: "XMR" }, orderBy: { date: "asc" } })).map(r => [r.date, r.rate, r.source]), [["2026-04-09", "180", "手动"], ["2026-04-10", "200", "自动"]])
  assert.equal(await rates.lookupRate("2026-04-10", "XMR", "CNY"), "1280")
  assert.equal((await rates.lookupRate("2026-04-10", "USDT", "XMR"))!.slice(0, 8), "0.004995")
  const { series } = await lib.rateSeries("USDT", "CNY", "1m", "2026-04-11")
  assert.deepEqual(series.map(p => [p.date, p.source]), [["2026-04-09", "折算"], ["2026-04-10", "折算"]])
  services("coins")
  assert.deepEqual(await rates.syncQuotes("2026-04-10", "2026-04-03"), { count: 2, failed: ["虚拟货币"] })
  await assert.rejects(rates.syncCoins("2026-04-10", "2026-04-11"))
})

test("自动更新按设置的时间运行，错过会补，失败半小时后重试，可以关闭", async () => {
  const schedule = await import("../lib/rate-schedule"), at = (time: string) => new Date("2026-04-10T" + time + ":00")
  assert.equal(schedule.lastSlot(at("09:14"), "09:15", 24).getTime(), new Date("2026-04-09T09:15:00").getTime())
  assert.equal(schedule.lastSlot(at("03:20"), "09:15", 6).getTime(), at("03:15").getTime())
  assert.equal(schedule.lastSlot(at("22:00"), "09:15", 6).getTime(), at("21:15").getTime())
  const settings = (values: Record<string, string>) => { const form = new FormData(); for (const [key, value] of Object.entries(values)) form.set(key, value); return schedule.saveRateSettings(form) }
  await settings({ on: "on", time: "09:15", every: "24", coins: "on" })
  assert.equal(await lib.readBaseCurrency(), "CNY")
  let asked = services("fiat")
  assert.equal(await schedule.updateRatesIfDue(at("09:20"), "2026-04-10"), true)
  assert.match((await schedule.readRateSettings()).lastError, /法币报价/)
  assert.equal(await schedule.updateRatesIfDue(at("09:30"), "2026-04-10"), false)
  asked = services()
  assert.equal(await schedule.updateRatesIfDue(at("09:51"), "2026-04-10"), true)
  assert.deepEqual([asked.length, (await schedule.readRateSettings()).lastError], [4, ""])
  // Prices of a few days, such as those fetched by hand, do not stand in for the year; one that old does.
  assert.ok(await db.exchangeRate.count({ where: { base: "XMR", source: "自动" } }))
  assert.equal(asked.since, "2025-04-09")
  await db.exchangeRate.create({ data: quote("2025-04-10", "XMR", "USD", "150") })
  await db.preference.update({ where: { id: 1 }, data: { lastAt: null, lastTriedAt: null } })
  asked = services()
  assert.equal(await schedule.updateRatesIfDue(at("09:55"), "2026-04-10"), true)
  assert.equal(asked.since, "2026-04-02")
  assert.equal(await schedule.updateRatesIfDue(at("23:00"), "2026-04-10"), false)
  await settings({ on: "on", time: "09:15", every: "6" })
  asked = services()
  assert.equal(await schedule.updateRatesIfDue(at("23:00"), "2026-04-10"), true)
  assert.deepEqual(asked, ["fiat"])
  await settings({ time: "09:15", every: "24" })
  assert.equal(await schedule.updateRatesIfDue(new Date("2026-05-10T10:00:00")), false)
  await assert.rejects(settings({ on: "on", time: "25:00", every: "24" }), /更新时间/)
  await assert.rejects(settings({ on: "on", time: "09:15", every: "5" }), /更新频率/)
})

test("总览按主体和月份或年份汇总，折算成一种币种，缺汇率时列出日期", async () => {
  const { overview } = await import("../lib/overview")
  await db.exchangeRate.deleteMany()
  await db.exchangeRate.createMany({ data: [quote("2025-01-01", "EUR", "CNY", "8"), quote("2025-01-01", "EUR", "USD", "1.25")] })
  await db.entity.createMany({ data: [{ id: "a", type: "公司", name: "甲公司", currency: "USD" }, { id: "b", type: "公司", name: "乙公司", currency: "CNY" }] })
  const entry = (kind: string, ownerId: string, date: string, amount: bigint, currency: string, fee = 0n) => ({ kind, date, ownerId, payerId: ownerId, categoryId: kind === "收入" ? "cat-in-service" : "cat-other", originalAmount: amount, originalCurrency: currency, bookedAmount: amount, bookedCurrency: currency, fee, status: "已入账", invoiceStatus: kind === "收入" ? "未开票" : "未取得" })
  await db.expense.createMany({ data: [entry("收入", "a", "2025-06-10", 10000n, "USD", 100n), entry("收入", "a", "2026-03-10", 5000n, "USD"), entry("支出", "a", "2026-03-11", 6400n, "CNY"), entry("支出", "b", "2026-04-02", 64000n, "CNY"), entry("支出", "b", "2026-04-20", 100n, "CNY")] })
  const ids = ["a", "b"], shown = (o: Awaited<ReturnType<typeof overview>>) => o.charts.map(c => [c.currency, c.buckets.filter(b => b.income || b.expense).map(b => [b.key, b.income, b.expense])])
  const all = await overview({ currency: "USD" }, ids, "2026-04-10")
  assert.deepEqual([all.start, all.end, all.charts[0].buckets.length, all.charts[0].buckets[0].key], ["2025-05-01", "2026-04-10", 12, "2025-05"])
  assert.deepEqual(shown(all), [["USD", [["2025-06", 9900n, 0n], ["2026-03", 5000n, 1000n], ["2026-04", 0n, 10000n]]]])
  assert.deepEqual(all.subjects.map(s => [s.label, s.income, s.expense]).sort(), [["乙公司", 0n, 10000n], ["甲公司", 14900n, 1000n]].sort())
  assert.deepEqual(shown(await overview({ subject: "a", by: "year", currency: "USD" }, ids, "2026-04-10")), [["USD", [["2025", 9900n, 0n], ["2026", 5000n, 1000n]]]])
  const own = await overview({ subject: "a", year: "2026", currency: "each" }, ids, "2026-04-10")
  assert.deepEqual([own.charts[0].buckets.length, own.years], [12, ["2026", "2025"]])
  assert.deepEqual(shown(own).sort(), [["CNY", [["2026-03", 0n, 6400n]]], ["USD", [["2026-03", 5000n, 0n]]]])
  assert.equal((await overview({ subject: "gone" }, ids, "2026-04-10")).subject, undefined)
  await db.exchangeRate.deleteMany()
  assert.equal((await overview({ currency: "USD" }, ids, "2026-04-10")).missing.length, 2)
})
