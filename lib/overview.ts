import { dateInMonth, todayLocal } from "./calendar";
import { db } from "./db";
import { isCurrency } from "./money";
import { readBaseCurrency } from "./rate-series";
import { getReport, reportOptions } from "./reports";

export type OverviewQuery = { subject?: string; by?: string; year?: string; currency?: string };
type Side = { income: bigint; expense: bigint };
export type Bucket = Side & { key: string };

/**
 * Income and spending for the chart: by month for the last twelve months or one year, or by year since the first entry.
 * Everything is brought into one currency, the base currency unless another is chosen; "each" keeps the currencies apart.
 */
export async function overview(query: OverviewQuery, entityIds: string[], today = todayLocal()) {
  const subject = entityIds.find(id => id === query.subject), by = query.by === "year" ? "year" as const : "month" as const;
  const range = await db.expense.aggregate({ where: { deleted: false, status: { in: ["已入账", "已退款"] }, ...(subject && { ownerId: subject }), date: { lte: today } }, _min: { date: true } });
  const now = Number(today.slice(0, 4)), first = Math.min(now, Number(range._min.date?.slice(0, 4) ?? now));
  const years = Array.from({ length: now - first + 1 }, (_, i) => String(now - i)), year = by === "month" ? years.find(y => y === query.year) : undefined;
  const month = Number(today.slice(5, 7)), start = by === "year" ? `${first}-01-01` : year ? `${year}-01-01` : dateInMonth(now, month - 11, 1);
  const lastDay = year ? `${year}-12-31` : today, end = lastDay < today ? lastDay : today;
  const currency = query.currency === "each" || (query.currency && isCurrency(query.currency)) ? query.currency : await readBaseCurrency();
  const report = await getReport(reportOptions({ period: "自定义", start, end, split: "1", ...(currency !== "each" && { currency }), ...(subject && { subject }) }));

  const keys = by === "year" ? [...years].reverse() : Array.from({ length: 12 }, (_, i) => dateInMonth(year ? Number(year) : now, year ? i + 1 : month - 11 + i, 1).slice(0, 7));
  const charts = new Map<string, Map<string, Side>>(), subjects = new Map<string, Side & { id: string; label: string; currency: string }>();
  for (const side of ["income", "expense"] as const) for (const point of report[side].trend) {
    const buckets = charts.get(point.currency) ?? new Map(keys.map(key => [key, { income: 0n, expense: 0n }]));
    charts.set(point.currency, buckets);
    const bucket = buckets.get(by === "year" ? point.month.slice(0, 4) : point.month);
    if (bucket) bucket[side] += point.amount;
    const id = point.subject.id + " " + point.currency, sums = subjects.get(id) ?? { ...point.subject, currency: point.currency, income: 0n, expense: 0n };
    sums[side] += point.amount;
    subjects.set(id, sums);
  }
  return { subject, by, year, years, currency, start, end, missing: report.missing,
    charts: [...charts].map(([currency, buckets]) => ({ currency, buckets: [...buckets].map(([key, sums]): Bucket => ({ key, ...sums })) })),
    subjects: [...subjects.values()].sort((a, b) => a.label.localeCompare(b.label, "zh") || a.currency.localeCompare(b.currency)) };
}
