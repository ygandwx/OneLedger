import { convertMinor, MoneyDecimal } from "./money"
import { entryNet } from "./expense-form"

export type Dimension = { id: string; label: string }
export type Total = Dimension & { currency: string; amount: bigint }
export type ReportRow = {
  kind?: string;
  status: string; deleted: boolean; bookedAmount: bigint; fee: bigint; settled: boolean;
  payer: Dimension; owner: Dimension; group: Dimension; date: string; bookedCurrency: string; originalCurrency?: string; rateOverride?: string | null; deposit?: bigint
}

const DEPOSITS = "押金"

export function includedInReport(row: Pick<ReportRow, "status" | "deleted">) {
  return !row.deleted && (row.status === "已入账" || row.status === "已退款")
}

function add(map: Map<string, Total>, dim: Dimension, currency: string, amount: bigint) {
  const key = JSON.stringify([dim.id, currency])
  const prior = map.get(key)
  if (prior) prior.amount += amount
  else map.set(key, { ...dim, currency, amount })
}

/** All conversion and rounding is done once per posted line, on the net amount after its fee. */
export async function calculateReport(
  rows: ReportRow[],
  by: "owner" | "payer",
  split: boolean,
  target: string | null,
  exchange: (amount: bigint, date: string, from: string, to: string) => Promise<bigint | null>,
) {
  const totals = new Map<string, Total>()
  const breakdown = new Map<string, Total & { group: Dimension; subject: Dimension }>()
  const trend = new Map<string, Total & { month: string; subject: Dimension }>()
  const advances = new Map<string, Total>()
  const deposits = new Map<string, Total>()
  const missing = new Set<string>()
  for (const row of rows) {
    if (!includedInReport(row)) continue
    const currency = target || row.bookedCurrency
    const convert = async (sum: bigint) => {
      if (currency === row.bookedCurrency) return sum
      if (currency !== row.originalCurrency || !row.rateOverride) return exchange(sum, row.date, row.bookedCurrency, currency)
      return convertMinor(sum, row.bookedCurrency, currency, new MoneyDecimal(1).div(row.rateOverride).toFixed())
    }
    // A deposit is owed back, so it is neither income nor spending. Whoever advanced one is still owed it in full.
    const net = entryNet(row), deposit = row.deposit ?? 0n
    const full = await convert(net), amount = deposit ? await convert(net - deposit) : full
    if (amount === null || full === null) {
      missing.add(`${row.date}  ${row.bookedCurrency} → ${currency}`)
      continue
    }
    const subject = split ? row[by] : { id: "*", label: "合计" }
    if (!row.settled && row.payer.id !== row.owner.id) {
      // The payer is owed for spending it advanced. For income, whoever received the money owes its owner.
      const [creditor, debtor] = row.kind === "收入" ? [row.owner, row.payer] : [row.payer, row.owner]
      const pair = { id: JSON.stringify([creditor.id, debtor.id]), label: `${creditor.label} → ${debtor.label}` }
      add(advances, pair, currency, full)
    }
    if (deposit) add(deposits, { id: "*", label: DEPOSITS }, row.bookedCurrency, deposit)
    if (deposit && net === deposit) continue
    add(totals, subject, currency, amount)
    const grouped = JSON.stringify([row.group.id, subject.id, currency])
    const group = breakdown.get(grouped)
    if (group) group.amount += amount
    else breakdown.set(grouped, { ...row.group, group: row.group, subject, currency, amount })
    const month = row.date.slice(0, 7)
    const trendKey = JSON.stringify([month, subject.id, currency])
    const point = trend.get(trendKey)
    if (point) point.amount += amount
    else trend.set(trendKey, { id: month, label: month, month, subject, currency, amount })
  }
  return { totals: [...totals.values()], breakdown: [...breakdown.values()], trend: [...trend.values()],
    advances: [...advances.values()], deposits: [...deposits.values()], missing: [...missing].sort() }
}

export type Balance = Dimension & { currency: string; income: bigint; expense: bigint }

/** Income and spending are calculated separately and only meet in the balance of each subject and currency. */
export function combineTotals(income: Total[], expense: Total[]) {
  const map = new Map<string, Balance>()
  for (const [side, totals] of [["income", income], ["expense", expense]] as const) for (const total of totals) {
    const key = JSON.stringify([total.id, total.currency])
    const row = map.get(key) ?? { id: total.id, label: total.label, currency: total.currency, income: 0n, expense: 0n }
    row[side] += total.amount
    map.set(key, row)
  }
  return [...map.values()]
}
