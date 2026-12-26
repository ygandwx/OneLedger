import type { CSSProperties } from "react"
import { noteTitle } from "@/lib/notes";
import { db } from "@/lib/db"
import { requireUser } from "@/lib/auth"
import { CURRENCIES, formatMoney, fromMinor } from "@/lib/money"
import { accountName } from "@/lib/payment"
import { entryNet } from "@/lib/expense-form"
import { todayLocal } from "@/lib/calendar"
import { dueEvents } from "@/lib/due-items"
import { dueLabel } from "@/lib/recurrence-dates"
import { DataTable } from "@/components/data-table"
import { Digits, DigitUnits } from "@/components/digits"
import { wholeColumns } from "@/lib/digit-columns"
import { PageHead } from "@/components/page"
import { reviewCharge } from "./dashboard-actions"
import { finishOccurrence } from "./recurring/actions"

export default async function Dashboard({ searchParams }: { searchParams: Promise<{ notice?: string }> }) {
  await requireUser()
  const { notice } = await searchParams
  const today = todayLocal()
  const [entries, transfers, due, charges, cards, unread, subjects] = await Promise.all([
    db.expense.findMany({ where: { deleted: false, status: { in: ["已入账","已退款"] }, date: { gte: today.slice(0,4)+"-01-01", lte: today } },
      select: { kind: true, date: true, bookedCurrency: true, bookedAmount: true, fee: true } }),
    db.transfer.findMany({ where: { deleted: false, fee: { gt: 0 }, date: { gte: today.slice(0,4)+"-01-01", lte: today } }, select: { date: true, fromCurrency: true, fee: true } }),
    dueEvents(today, 30),
    db.expense.findMany({ where: { status: "待确认", deleted: false }, include: { owner: true, website: true, recurring: true }, orderBy: { date: "asc" } }),
    db.card.findMany({ where: { OR: [{ status: {not: "正常"} }, {archived:true}], AND: [{ OR: [
      {bindings: { some: { endDate: null } }}, {recurringItems: { some: { status: "有效" } }}
    ] }] }, include: {entity:true, bank:true, _count:{select:{bindings:{where:{endDate:null}}, recurringItems:{where:{status:"有效"}}}}} }),
    db.notification.count({ where:{ channel:"站内", read:false } }),
    db.entity.findMany({ where: { archived: false }, select: { currency: true } }),
  ])
  type Sums = Map<string, { income: bigint; expense: bigint }>
  const months: Sums = new Map(), years: Sums = new Map()
  function add(bucket: Sums, currency: string, side: "income" | "expense", amount: bigint) {
    const sums = bucket.get(currency) ?? { income: 0n, expense: 0n }
    sums[side] += amount
    bucket.set(currency, sums)
  }
  const posted = [...entries.map(e => ({ date: e.date, currency: e.bookedCurrency, side: e.kind === "收入" ? "income" as const : "expense" as const, amount: entryNet(e) })),
    ...transfers.map(t => ({ date: t.date, currency: t.fromCurrency, side: "expense" as const, amount: t.fee }))]
  for (const p of posted) {
    add(years, p.currency, p.side, p.amount)
    if (p.date.slice(0,7) === today.slice(0,7)) add(months, p.currency, p.side, p.amount)
  }
  // A subject's main currency keeps its line before anything is posted in it.
  const used = new Set([...years.keys(), ...subjects.map(s => s.currency)])
  const currencies = CURRENCIES.filter(c => used.has(c))
  if (!currencies.length) currencies.push("CNY")
  const periods = ([[`${Number(today.slice(5,7))} 月`, months], ["今年以来", years]] as const).map(([label, bucket]) => ({ label,
    lines: currencies.map(currency => ({ currency, ...(bucket.get(currency) ?? { income: 0n, expense: 0n }) })) }))
  const whole = wholeColumns(periods.flatMap(p => p.lines.map(l => ({ amount: l.income - l.expense, currency: l.currency }))))
  const overdue = due.filter(e => e.daysBefore < 0).length
  return <><PageHead title="总览" description={`截至 ${today}，各币种分开计算`}>
      <a className="btn secondary" href="/transfers?new=1">记转账</a><a className="btn secondary" href="/expenses/new?kind=收入">记收入</a><a className="btn" href="/expenses/new">记支出</a></PageHead>
    {notice && <p role="alert" className="notice">{notice}</p>}
    {unread > 0 && <p className="notice">有 {unread} 项未读提醒。<a href="/settings#notices">查看提醒</a></p>}
    {cards.length > 0 && <section className="notice warning"><strong>{cards.length} 个支付账户已不可用，但仍在扣款</strong>
      {cards.map(c => <div key={c.id}>{accountName(c)}（{c.entity.name}，{c.archived ? "已归档" : c.status}）：{[c._count.bindings && `${c._count.bindings} 个账号`, c._count.recurringItems && `${c._count.recurringItems} 个周期付款`].filter(Boolean).join("、")}在用。<a href={"/records?tab=cards&edit="+c.id}>更换扣款账户</a></div>)}</section>}
    <section className="panel flush book" aria-label="收支结余"><table style={{ "--places": whole + 2 } as CSSProperties}>
      <thead><tr><th scope="col">币种</th><th scope="col" className="num">收入</th><th scope="col" className="num">支出</th><th scope="col" className="balance"><span>结余</span><DigitUnits whole={whole}/></th></tr></thead>
      {periods.map(p => <tbody key={p.label}><tr className="period"><th scope="rowgroup" colSpan={4}>{p.label}</th></tr>
        {p.lines.map(l => <tr key={l.currency}><th scope="row">{l.currency}</th><td className="num" data-label="收入">{formatMoney(l.income, l.currency)}</td><td className="num" data-label="支出">{formatMoney(l.expense, l.currency)}</td>
          <td className="balance"><Digits amount={l.income - l.expense} currency={l.currency} whole={whole}/></td></tr>)}</tbody>)}
    </table>{!posted.length && <p className="table-note muted">还没有入账的收支。<a href="/expenses/new">记下第一笔</a>后，这里会按币种算出结余。</p>}</section>
    <div className="columns desk"><section className="panel flush"><h2>待确认 <small>{charges.length} 笔</small></h2>
      <DataTable headers={["项目","实际入账金额","操作"]} empty="没有需要确认的收支" rows={charges.map(e => { const form = "review-" + e.id; return [
        <a key="expense" href={"/expenses/"+e.id}>{e.recurring?.title || e.website?.name || e.counterparty || noteTitle(e.notes) || "明细"}<small>{e.date}，{e.owner.name}</small></a>,
        <span key="amount" className="actions"><input form={form} aria-label={`实际入账金额（${e.bookedCurrency}）`} style={{ width: 92 }} inputMode="decimal" name="amount" defaultValue={fromMinor(e.bookedAmount,e.bookedCurrency)}/>{e.bookedCurrency}</span>,
        <form key="review" id={form} action={reviewCharge} className="actions"><input type="hidden" name="id" value={e.id}/>
          <input type="hidden" name="bookedCurrency" value={e.bookedCurrency}/>
          <button name="result" value="confirm">确认入账</button><button name="result" value="skip" className="secondary">{e.kind === "收入" ? "未到账" : "未扣款"}</button></form>,
      ] })}/></section>
    <section className="panel flush"><h2>逾期与未来 30 天到期{overdue > 0 && <> <span className="badge bad">{overdue} 项逾期</span></>}</h2><DataTable headers={["到期日","事项","操作"]} empty="没有逾期事项，未来 30 天也没有到期事项" rows={due.map(e => [
      <span key="date" className="due">{e.date}{e.daysBefore < 0 ? <><span className="badge bad">{dueLabel(e.daysBefore)}</span></> : <small>{dueLabel(e.daysBefore)}</small>}</span>,
      <a key="open" href={e.href}>{e.title}<small>{e.entity}，{e.kind === "卡片到期" ? "支付账户到期" : e.kind}</small></a>,
      e.awaitingFinish ? <form key="finish" action={finishOccurrence}><input type="hidden" name="id" value={e.id}/><input type="hidden" name="priorDue" value={e.date}/><input type="hidden" name="from" value="home"/><button className="link" aria-label={`完成本期：${e.title}`}>完成本期</button></form> : e.handle ? <a key="handle" href={e.href} aria-label={`处理：${e.title}`}>处理</a> : null])}/></section></div>
  </>
}
