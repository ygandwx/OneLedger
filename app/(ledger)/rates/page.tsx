import Link from "next/link";
import { DataTable } from "@/components/data-table";
import { PageHead } from "@/components/page";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { ledgerToday } from "@/lib/expense-date";
import { CURRENCIES, isCrypto } from "@/lib/money";
import { lookupRate } from "@/lib/rates";
import { RANGES, isRange, rateDigits, rateSeries, readBaseCurrency, showChange, showRate, type Range } from "@/lib/rate-series";
import { RateChart } from "./chart";
import { BaseCurrency, FillHistory } from "./controls";
import { RateForms } from "./forms";

const PAGE = 10;
type Query = { currency?: string; range?: string; flip?: string; page?: string };

export default async function Rates({ searchParams }: { searchParams: Promise<Query> }) {
  await requireUser();
  const query = await searchParams;
  const today = ledgerToday();
  const [base, quoted] = await Promise.all([readBaseCurrency(), db.exchangeRate.findMany({ distinct: ["base", "quote"], select: { base: true, quote: true } })]);
  const known = new Set(quoted.flatMap(pair => [pair.base, pair.quote]));
  // Coins are priced by hand, so they appear once they have a price.
  const others = CURRENCIES.filter(currency => currency !== base && (!isCrypto(currency) || known.has(currency)));
  const currency = others.find(other => other === query.currency) ?? (base === "CNY" ? "USD" : "CNY");
  const range: Range = isRange(query.range ?? "") ? query.range as Range : "3m";
  const flip = query.flip === "1";
  const [from, to] = flip ? [currency, base] : [base, currency];
  const [latest, { series, incomplete }] = await Promise.all([
    Promise.all(others.map(async other => ({ currency: other, rate: flip ? await lookupRate(today, other, base) : await lookupRate(today, base, other) }))),
    rateSeries(from, to, range, today),
  ]);
  const href = (change: Partial<Record<keyof Query, string>>) => "?" + new URLSearchParams({ currency, range, ...(flip ? { flip: "1" } : {}), ...change });

  const last = series.at(-1), first = series[0];
  const digits = last ? rateDigits(last.rate) : 4;
  const values = series.map(point => Number(point.rate));
  const pages = Math.max(1, Math.ceil(series.length / PAGE));
  const page = Math.min(pages, Math.max(1, Number.parseInt(query.page ?? "", 10) || 1));
  const rows = series.map((point, i) => [point.date, showRate(point.rate, digits), showChange(point.rate, series[i - 1]?.rate) || "—", point.source]).reverse().slice((page - 1) * PAGE, page * PAGE);

  return <><PageHead title="汇率" description="折算报表时使用交易日当天或之前最近的报价。"/>
    <div className="rate-controls"><BaseCurrency key={base} value={base}/>
      <div className="chips" role="group" aria-label="时间范围">{Object.entries(RANGES).map(([key, { label }]) => <Link key={key} href={href({ range: key })} scroll={false} aria-current={key === range}>{label}</Link>)}</div></div>
    <nav className="rate-tiles" aria-label="选择货币">{latest.map(({ currency: other, rate }) =>
      <Link key={other} href={href({ currency: other })} scroll={false} aria-current={other === currency}><span>{flip ? `1 ${other} 兑 ${base}` : other}</span><strong>{rate ? showRate(rate) : "暂无"}</strong></Link>)}</nav>
    <section className="panel" id="chart"><div className="rate-head"><div><h2>1 {from} 兑 {to}</h2>
      {last ? <><div className="rate-now">{showRate(last.rate, digits)}</div>
        <p className="muted">{last.date}{series.length > 1 && <> · {first.date} 以来 {showChange(last.rate, first.rate)} · 最低 {Math.min(...values).toFixed(digits)} · 最高 {Math.max(...values).toFixed(digits)}</>}</p></> : null}</div>
      <Link className="btn secondary" href={href(flip ? { flip: "0" } : { flip: "1" })} scroll={false}>改看 1 {to} 兑 {from}</Link></div>
      {last ? <RateChart key={[from, to, range, series.length].join()} points={series.map(point => ({ date: point.date, rate: Number(point.rate), source: point.source }))} digits={digits} label={`1 ${from} 兑 ${to}`}/> : <p className="empty">这段时间没有 {from} 与 {to} 的报价。</p>}
      {incomplete && <FillHistory key={range} range={range} note={`${RANGES[range].label}只有 ${series.length} 天的报价。`}/>}
    </section>
    <section className="panel flush" id="records"><h2>报价记录 · 1 {from} 兑 {to}</h2>
      {series.some(point => point.source === "折算") && <p className="muted note">来源为「折算」的，由当天其他币种的报价换算得出。</p>}
      <DataTable headers={["报价日期", "汇率", "较上一条", "来源"]} numeric={[1, 2]} rows={rows}/>
      {pages > 1 && <div className="actions pager">{page > 1 && <Link className="btn secondary" href={href({ page: String(page - 1) })} scroll={false}>上一页</Link>}<span>{page} / {pages}</span>{page < pages && <Link className="btn secondary" href={href({ page: String(page + 1) })} scroll={false}>下一页</Link>}</div>}
    </section>
    <RateForms key={base + currency} today={today} base={base} quote={currency}/></>;
}
