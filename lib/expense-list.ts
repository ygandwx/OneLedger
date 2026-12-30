import { entryNet } from "./expense-form";

/** Words apart from each other must all be found, each in any of the texts. Capitals and full-width letters make no difference. */
export function findWords(search: string) {
  const plain = (text: string) => text.normalize("NFKC").toLowerCase(), words = plain(search).split(/\s+/).filter(Boolean);
  return (texts: (string | null | undefined)[]) => { const all = texts.map(text => plain(text ?? "")); return words.every(word => all.some(text => text.includes(word))); };
}

type Entry = { id: string; date: string; kind: string; status: string; bookedAmount: bigint; bookedCurrency: string; fee: bigint };
export type MonthOfEntries = { month: string; ids: string[]; open: number; sums: { currency: string; income: bigint; spending: bigint }[] };
/** Months in the order their entries come. As in the reports, only what is booked or refunded adds up; `open` counts the rest. */
export function entriesByMonth(entries: Entry[]): MonthOfEntries[] {
  const months = new Map<string, MonthOfEntries>();
  for (const e of entries) {
    const key = e.date.slice(0, 7), month = months.get(key) ?? { month: key, ids: [], open: 0, sums: [] };
    months.set(key, month); month.ids.push(e.id);
    if (e.status !== "已入账" && e.status !== "已退款") { month.open++; continue; }
    let sum = month.sums.find(s => s.currency === e.bookedCurrency);
    if (!sum) month.sums.push(sum = { currency: e.bookedCurrency, income: 0n, spending: 0n });
    sum[e.kind === "收入" ? "income" : "spending"] += entryNet(e);
  }
  for (const m of months.values()) m.sums.sort((a, b) => a.currency.localeCompare(b.currency));
  return [...months.values()];
}

/** The most entries a search may find for every month to start unfolded. */
const FEW = 50;
/** Which months are unfolded: those the address names, "none", or at first the latest one, or all of them after a search that found few. */
export function openMonths(months: MonthOfEntries[], named: string, searching: boolean) {
  if (named) return new Set(named.split(",").filter(name => months.some(m => m.month === name)));
  const few = searching && months.reduce((sum, m) => sum + m.ids.length, 0) <= FEW;
  return new Set((few ? months : months.slice(0, 1)).map(m => m.month));
}
