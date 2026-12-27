import { noteTitle } from "@/lib/notes";
import { db } from "@/lib/db"
import { requireUser } from "@/lib/auth"
import { CURRENCIES, formatMoney, fromMinor, type Currency } from "@/lib/money"
import { accountName } from "@/lib/payment"
import { entryNet } from "@/lib/expense-form"
import { todayLocal } from "@/lib/calendar"
import { dueEvents } from "@/lib/due-items"
import { dueLabel } from "@/lib/recurrence-dates"
import { DataTable } from "@/components/data-table"
import { PageHead } from "@/components/page"
import { reviewCharge } from "./dashboard-actions"
import { finishOccurrence } from "./recurring/actions"

export default async function Dashboard({ searchParams }: { searchParams: Promise<{ notice?: string }> }) {
  await requireUser()
  const { notice } = await searchParams
  const today = todayLocal()
  const [entries, transfers, due, charges, cards, unread] = await Promise.all([
    db.expense.findMany({ where: { deleted: false, status: { in: ["已入账","已退款"] }, date: { gte: today.slice(0,4)+"-01-01", lte: today } },
      select: { kind: true, date: true, bookedCurrency: true, bookedAmount: true, fee: true } }),
    db.transfer.findMany({ where: { deleted: false, fee: { gt: 0 }, date: { gte: today.slice(0,4)+"-01-01", lte: today } }, select: { date: true, fromCurrency: true, fee: true } }),
    dueEvents(today, 30),
    db.expense.findMany({ where: { status: "待确认", deleted: false }, include: { owner: true, website: true, recurring: true }, orderBy: { date: "asc" } }),
    db.card.findMany({ where: { OR: [{ status: {not: "正常"} }, {archived:true}], AND: [{ OR: [
      {bindings: { some: { endDate: null } }}, {recurringItems: { some: { status: "有效" } }}
    ] }] }, include: {entity:true, bank:true, _count:{select:{bindings:{where:{endDate:null}}, recurringItems:{where:{status:"有效"}}}}} }),
    db.notification.count({ where:{ channel:"站内", read:false } }),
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
  const sides = [["本月", months], ["今年以来", years]] as const
  const overdue = due.filter(e => e.daysBefore < 0).length
  return <><PageHead title="总览" description={`截至 ${today}，各币种分别统计`}>
      <a className="btn secondary" href="/transfers?new=1">记转账</a><a className="btn secondary" href="/expenses/new?kind=收入">记收入</a><a className="btn" href="/expenses/new">记支出</a></PageHead>
    {notice && <p role="alert" className="notice">{notice}</p>}
    {unread > 0 && <p className="notice">有 {unread} 项未读提醒。<a href="/settings#notices">查看提醒</a></p>}
    {cards.length > 0 && <section className="notice warning"><strong>{cards.length} 个支付账户已不可用，但仍在扣款</strong>
      {cards.map(c => <div key={c.id}>{accountName(c)}（{c.entity.name}，{c.archived ? "已归档" : c.status}）：{[c._count.bindings && `${c._count.bindings} 个账号`, c._count.recurringItems && `${c._count.recurringItems} 个周期付款`].filter(Boolean).join("、")}在用。<a href={"/records?tab=cards&edit="+c.id}>更换扣款账户</a></div>)}</section>}
    <div className="columns">{sides.map(([label, bucket]) => <article className="panel flush" key={label}>
      <h2>{label}收支</h2><DataTable compact headers={["币种","收入","支出","结余"]} numeric={[1,2,3]} empty="暂无已入账的收支" rows={[...bucket].sort(([a],[b]) => CURRENCIES.indexOf(a as Currency) - CURRENCIES.indexOf(b as Currency)).map(([c, s]) => [c, formatMoney(s.income,c), formatMoney(s.expense,c), <strong key="net">{formatMoney(s.income - s.expense,c)}</strong>])}/>
    </article>)}</div>
    <section className="panel flush"><h2>待确认 <small>{charges.length} 笔</small></h2>
      <DataTable headers={["交易日期","项目","归属主体","实际入账金额","操作"]} empty="没有需要确认的收支" rows={charges.map(e => { const form = "review-" + e.id; return [
        e.date, <a key="expense" href={"/expenses/"+e.id}>{e.recurring?.title || e.website?.name || e.counterparty || noteTitle(e.notes) || "明细"}<small>{e.kind}</small></a>, e.owner.name,
        <span key="amount" className="actions"><input form={form} aria-label={`实际入账金额（${e.bookedCurrency}）`} style={{ width: 120 }} inputMode="decimal" name="amount" defaultValue={fromMinor(e.bookedAmount,e.bookedCurrency)}/>{e.bookedCurrency}</span>,
        <form key="review" id={form} action={reviewCharge} className="actions"><input type="hidden" name="id" value={e.id}/>
          <input type="hidden" name="bookedCurrency" value={e.bookedCurrency}/>
          <button name="result" value="confirm">确认入账</button><button name="result" value="skip" className="secondary">{e.kind === "收入" ? "未到账" : "未扣款"}</button></form>,
      ] })}/></section>
    <section className="panel flush"><h2>逾期与未来 30 天到期{overdue > 0 && <> <span className="badge bad">{overdue} 项逾期</span></>}</h2><DataTable headers={["到期日","事项","所属主体","类型","操作"]} empty="没有逾期事项，未来 30 天也没有到期事项" rows={due.map(e => [
      <span key="date">{e.date}{e.daysBefore < 0 ? <><br/><span className="badge bad">{dueLabel(e.daysBefore)}</span></> : <small>{dueLabel(e.daysBefore)}</small>}</span>,
      <a key="open" href={e.href}>{e.title}</a>, e.entity, e.kind === "卡片到期" ? "支付账户到期" : e.kind,
      e.awaitingFinish ? <form key="finish" action={finishOccurrence}><input type="hidden" name="id" value={e.id}/><input type="hidden" name="priorDue" value={e.date}/><input type="hidden" name="from" value="home"/><button className="link" aria-label={`完成本期：${e.title}`}>完成本期</button></form> : e.handle ? <a key="handle" href={e.href} aria-label={`处理：${e.title}`}>处理</a> : null])}/></section>
  </>
}
