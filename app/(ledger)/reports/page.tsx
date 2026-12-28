import type { CSSProperties } from "react"
import { db } from "@/lib/db"
import { requireUser } from "@/lib/auth"
import { CURRENCIES, formatMoney, fromMinor, groupDigits } from "@/lib/money"
import { dateInMonth } from "@/lib/calendar"
import { DataTable } from "@/components/data-table"
import { FilterForm } from "@/components/filter-form"
import { PageHead } from "@/components/page"
import { GROUPS, getReport, paramsToSearch, pivotReport, reportOptions, type ReportParams } from "@/lib/reports"
import { Trend } from "./trend"

export default async function ReportsPage({ searchParams }: { searchParams: Promise<ReportParams> }) {
  await requireUser()
  const params = await searchParams
  let options
  try { options = reportOptions(params) } catch (error) {
    return <section className="panel"><h1>收支报表</h1><p>{(error as Error).message}</p><a href="/reports">重选期间</a></section>
  }
  const opt = options
  const [entities, report] = await Promise.all([db.entity.findMany({ orderBy: { name: "asc" } }), getReport(opt)])
  const selected = opt.split ? entities.filter(e => opt.subjects.includes(e.id)).map(e => ({ id: e.id, label: e.name })) : []
  const groups = ([["收入", report.income], ["支出", report.expense]] as const).map(([kind, side]) => ({ kind, ...pivotReport(side, selected) }))
  const currencies = [...new Set(report.totals.map(t => t.currency))]
  const months: string[] = []
  // A custom range may span centuries; the chart then shows only the months that have entries.
  const span = (Number(opt.end.slice(0,4)) - Number(opt.start.slice(0,4))) * 12 + Number(opt.end.slice(5,7)) - Number(opt.start.slice(5,7))
  if (span < 1200) for (let i = 0; i <= span; i++) months.push(dateInMonth(Number(opt.start.slice(0,4)), Number(opt.start.slice(5,7)) + i, 1).slice(0,7))
  const trends = currencies.flatMap(currency => {
    const values = ([["income", report.income], ["expense", report.expense]] as const).flatMap(([side, r]) => r.trend.filter(t => t.currency === currency).map(t => ({ ...t, side })))
    return [...new Map(values.map(t => [t.subject.id, t.subject.label]))].map(([id, label]) => {
      const own = values.filter(t => t.subject.id === id)
      const points = [...new Set([...months, ...own.map(t => t.month)])].sort().map(month => {
        const at = (side: string) => Number(fromMinor(own.find(t => t.month === month && t.side === side)?.amount ?? 0n, currency))
        return { month, income: at("income"), expense: at("expense") }
      })
      return { id: id + currency, title: opt.split ? `${label} · ${currency}` : currency, currency, points }
    })
  })
  const numbered = (row: string[], from: number) => row.map((cell, i) => i < from ? cell : groupDigits(cell))
  return <><PageHead title="收支报表" description={`${opt.start} 至 ${opt.end}，按${opt.by === "owner" ? "归属" : "收付款"}主体统计`}>
      <a className="btn secondary" href={`/api/reports/csv?${paramsToSearch(params)}`}>导出 CSV</a></PageHead>
    <FilterForm className="panel" derived><div className="grid tight">
      <label>统计期间<select name="period" defaultValue={opt.period}>{["月","季","年","自定义"].map(v => <option key={v} value={v}>{v === "自定义" ? v : "按" + v}</option>)}</select></label>
      <label>期间内任一天<input type="date" name="anchor" defaultValue={opt.anchor} required /></label>
      <label>展示方式<select name="split" defaultValue={opt.split ? "1" : "0"}><option value="0">合并汇总</option><option value="1">分主体对比</option></select></label>
      <label>显示币种<select name="currency" defaultValue={opt.target || ""}><option value="">各币种分别统计</option>{CURRENCIES.map(c => <option key={c} value={c}>折算为 {c}</option>)}</select></label>
      <label>汇总方式<select name="group" defaultValue={opt.group}>{Object.entries(GROUPS).map(([k,v]) => <option key={k} value={k}>按{v}</option>)}</select></label>
    </div><details style={{ marginTop: 14 }} open={opt.period === "自定义" || opt.by === "payer" || opt.subjects.length > 0}><summary>更多条件</summary><div className="grid" style={{ marginTop: 12 }}>
      <label>自定义开始<input type="date" name="start" defaultValue={opt.start} /></label>
      <label>自定义结束<input type="date" name="end" defaultValue={opt.end} /></label>
      <label>主体口径<select name="by" defaultValue={opt.by}><option value="owner">归属主体</option><option value="payer">收付款主体</option></select></label>
      {entities.length > 0 && <fieldset className="wide"><legend>只看以下主体（不选即全部）</legend><div className="actions" style={{ gap: "8px 20px" }}>
      {entities.map(entity => <label key={entity.id}><input type="checkbox" name="subject" value={entity.id} defaultChecked={opt.subjects.includes(entity.id)} />{entity.name}</label>)}</div></fieldset>}
      </div></details>
    </FilterForm>
    {report.missing.length ? <section className="notice" role="alert"><strong>缺少折算汇率</strong><p>补录以下汇率后，才能显示完整合计。</p><ul>{report.missing.map(m => <li key={m}>{m}</li>)}</ul><a href="/rates">去补录汇率</a></section> : <>
      <section className="panel flush"><h2>合计</h2><DataTable compact headers={["主体", "币种", "收入", "支出", "结余"]} numeric={[2,3,4]} empty="这段期间没有已入账的收支" rows={report.totals.map(t => [t.label, t.currency, formatMoney(t.income, t.currency), formatMoney(t.expense, t.currency), <strong key="net">{formatMoney(t.income - t.expense, t.currency)}</strong>])}/>
        <p className="muted table-note">收入已扣手续费，支出含手续费。转账只计手续费。{report.deposits.received.length + report.deposits.paid.length > 0 && `押金不计入收支，这段期间${([["收到", report.deposits.received], ["付出", report.deposits.paid]] as const).filter(([, list]) => list.length).map(([word, list]) => word + "押金 " + list.map(d => `${formatMoney(d.amount, d.currency)} ${d.currency}`).join("、")).join("，")}。`}</p></section>
      {trends.length > 0 && <section className="panel"><div className="panel-head"><h2>月度趋势</h2><div className="legend"><span style={{ "--key": "var(--income)" } as CSSProperties}>收入</span><span style={{ "--key": "var(--expense)" } as CSSProperties}>支出</span></div></div>
        <div className="columns charts">{trends.map(t => <figure key={t.id}><figcaption>{t.title}</figcaption><Trend points={t.points} currency={t.currency}/></figure>)}</div></section>}
      <div className={opt.split ? undefined : "columns"}>{groups.map(pivot => <section className="panel flush" key={pivot.kind}><h2>{pivot.kind}，按{GROUPS[opt.group]}</h2><DataTable headers={[GROUPS[opt.group], "币种", ...pivot.subjects.map(s => s.label)]} numeric={pivot.subjects.map((_, i) => i + 2)} empty={`没有${pivot.kind}`} rows={pivot.rows.map(row => numbered(row, 2))}/></section>)}</div>
      <section className="panel flush"><h2>未结清的垫付与代收</h2><DataTable compact headers={["应收回方 → 应归还方", "币种", "金额"]} numeric={[2]} empty="没有未结清的款项" rows={report.advances.map(a => [a.label, a.currency, formatMoney(a.amount, a.currency)])}/></section>
    </>}
  </>
}
