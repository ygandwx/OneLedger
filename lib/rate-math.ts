import { MoneyDecimal, isCrypto, isCurrency } from "./money";

export type RatePoint = { date: string; base: string; quote: string; rate: string; source: string };

// Each cross rate uses quotes from a single observation day. A weekend never
// borrows a later business day's observation.
export function resolveRate(points: RatePoint[], date: string, from: string, to: string): string | null {
  if (!isCurrency(from) || !isCurrency(to)) throw new Error("不支持该币种");
  if (from === to) return "1";
  if (isCrypto(from)) return resolveCrypto(points, date, from, to);
  if (isCrypto(to)) {
    const rate = resolveCrypto(points, date, to, from);
    return rate && new MoneyDecimal(1).div(rate).toFixed();
  }
  const byDay = new Map<string, RatePoint[]>();
  for (const point of points) {
    // Exchange prices of a coin never stand in for a rate between two fiat currencies.
    if (point.date > date || isCrypto(point.base) || isCrypto(point.quote)) continue;
    const group = byDay.get(point.date) ?? [];
    group.push(point);
    byDay.set(point.date, group);
  }
  for (const day of [...byDay.keys()].sort().reverse()) {
    const rows = byDay.get(day)!;
    const edge = (a: string, b: string) => {
      for (const source of ["手动", "自动"]) {
        const exact = rows.find(r => r.source === source && r.base === a && r.quote === b);
        if (exact) return new MoneyDecimal(exact.rate);
        const inverse = rows.find(r => r.source === source && r.quote === a && r.base === b);
        if (inverse) return new MoneyDecimal(1).div(inverse.rate);
      }
      return null;
    };
    const direct = edge(from, to);
    if (direct) return direct.toFixed();
    for (const via of new Set(["EUR", ...rows.map(r => r.base), ...rows.map(r => r.quote)])) {
      if (via === from || via === to) continue;
      const first = edge(from, via);
      const second = edge(via, to);
      if (first && second) return first.mul(second).toFixed();
    }
  }
  return null;
}

/**
 * Coins are quoted by hand, often against a single currency. The latest day with a usable quote sets the price;
 * the rest of the way uses the fiat rate for the requested date, which may be a different day.
 */
function resolveCrypto(points: RatePoint[], date: string, coin: string, to: string): string | null {
  const prices = points.filter(p => p.date <= date && (p.base === coin || p.quote === coin))
    .map(p => ({ date: p.date, against: p.base === coin ? p.quote : p.base,
      rate: p.base === coin ? new MoneyDecimal(p.rate) : new MoneyDecimal(1).div(p.rate) }))
    // On one day a quote in the wanted currency comes first, then USD.
    .sort((a, b) => b.date.localeCompare(a.date) || Number(b.against === to) - Number(a.against === to)
      || Number(b.against === "USD") - Number(a.against === "USD"));
  for (const price of prices) {
    if (price.against === to) return price.rate.toFixed();
    if (isCrypto(price.against)) continue;
    const rest = resolveRate(points, date, price.against, to);
    if (rest) return price.rate.mul(rest).toFixed();
  }
  return null;
}
