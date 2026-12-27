import { addDays } from "./calendar"
import { db } from "./db"
import { MoneyDecimal, isCrypto, isCurrency } from "./money"
import { resolveRate, type RatePoint } from "./rate-math"

export const RANGES = { "1m": { label: "近 1 个月", days: 30 }, "3m": { label: "近 3 个月", days: 91 }, "6m": { label: "近半年", days: 182 }, "1y": { label: "近 1 年", days: 365 }, all: { label: "全部", days: null } } as const
export type Range = keyof typeof RANGES
export const isRange = (value: string): value is Range => Object.hasOwn(RANGES, value)

export type SeriesPoint = { date: string; rate: string; source: string }
/** One rate for each day that has its own quotes, oldest first. Days without quotes are left out, not filled in. */
export function seriesFrom(points: RatePoint[], from: string, to: string): SeriesPoint[] {
  const byDay = new Map<string, RatePoint[]>()
  for (const point of points) byDay.set(point.date, [...byDay.get(point.date) ?? [], point])
  const coin = [from, to].find(isCrypto)
  const result: SeriesPoint[] = []
  for (const day of [...byDay.keys()].sort()) {
    const rows = byDay.get(day)!
    // A coin counts on the days it was priced; the fiat part of the way may come from an earlier day.
    if (coin && !rows.some(row => row.base === coin || row.quote === coin)) continue
    const near = coin ? points.filter(point => point.date <= day && point.date >= addDays(day, -10)) : rows
    const rate = resolveRate(near, day, from, to) ?? (coin ? resolveRate(points, day, from, to) : null)
    if (!rate) continue
    const own = rows.filter(row => (row.base === from && row.quote === to) || (row.base === to && row.quote === from))
    result.push({ date: day, rate, source: own.some(row => row.source === "手动") ? "手动" : own.length ? "自动" : "折算" })
  }
  return result
}

export async function rateSeries(from: string, to: string, range: Range, today: string) {
  const days = RANGES[range].days
  const start = days ? addDays(today, -days) : null
  const crypto = isCrypto(from) || isCrypto(to)
  const points = await db.exchangeRate.findMany({ where: {
    date: { lte: today, ...(start && !crypto ? { gte: start } : {}) },
    ...(crypto ? {} : { OR: [{ base: { in: [from, to] } }, { quote: { in: [from, to] } }] }),
  } })
  const series = seriesFrom(points, from, to).filter(point => !start || point.date >= start)
  return { series, incomplete: Boolean(days) && series.length < days! * 0.6 }
}

/** Decimals that suit the size of a rate, so that a column of them lines up. */
export function rateDigits(rate: string) {
  const value = new MoneyDecimal(rate)
  return value.gte(100) ? 2 : value.gte(1) ? 4 : value.gte("0.01") ? 6 : 8
}
export const showRate = (rate: string, digits = rateDigits(rate)) => new MoneyDecimal(rate).toFixed(digits)
/** The change in percent with its sign, or an empty string without an earlier rate. */
export function showChange(rate: string, earlier?: string) {
  if (!earlier) return ""
  const change = new MoneyDecimal(rate).div(earlier).sub(1).mul(100)
  const text = change.abs().toFixed(2)
  return text === "0.00" ? "0.00%" : (change.isPositive() ? "+" : "−") + text + "%"
}

export async function readBaseCurrency() {
  const saved = (await db.preference.findUnique({ where: { id: 1 } }))?.baseCurrency
  return saved && isCurrency(saved) ? saved : "USD"
}
export async function saveBaseCurrency(baseCurrency: string) {
  if (!isCurrency(baseCurrency)) throw Error("请选择基准货币")
  await db.preference.upsert({ where: { id: 1 }, create: { id: 1, baseCurrency }, update: { baseCurrency } })
}
