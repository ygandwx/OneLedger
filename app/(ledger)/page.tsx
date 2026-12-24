import { db } from "@/lib/db"
import { requireUser } from "@/lib/auth"
import { fromMinor } from "@/lib/money"
import { entryNet } from "@/lib/expense-form"
import { todayLocal } from "@/lib/calendar"
import { dueEvents } from "@/lib/due-items"
import { DataTable } from "@/components/data-table"
import { reviewCharge } from "./dashboard-actions"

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
      {bindings: { some: { endDate: null } }}, {recurringItems: { some: { status: "有效", type:"订阅" } }}
    ] }] }, include: {entity:true, _count:{select:{bindings:{where:{endDate:null}}, recurringItems:{where:{status:"有效", type:"订阅"}}}}} }),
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
  return <><header className="actions"><h1>账本总览</h1><span className="actions"><a className="btn" href="/expenses/new">记一笔支出</a><a className="btn" href="/expenses/new?kind=收入">记一笔收入</a><a className="btn secondary" href="/transfers?new=1">记一笔转账</a></span></header>
    {notice && <p role="alert" className="panel">{notice}</p>}
    {unread > 0 && <p><a href="/settings">查看 {unread} 项未读提醒</a></p>}
    <div className="grid">{([["本月收支",months],["本年收支",years]] as const).map(([label, bucket]) => <article className="panel" key={label}>
      <h2>{label}</h2>{bucket.size ? <DataTable headers={["币种","收入","支出","结余"]} rows={[...bucket].map(([c, s]) => [c, fromMinor(s.income,c), fromMinor(s.expense,c), fromMinor(s.income - s.expense,c)])}/> : <p>暂无已入账的收支</p>}
    </article>)}</div>
    <section className="panel"><h2>待确认收支 · {charges.length}</h2>
      <DataTable headers={["交易日期","收支项目","归属主体","实际入账金额与操作"]} rows={charges.map(e => [
        e.date, <a key="expense" href={"/expenses/"+e.id}>{e.kind} · {e.recurring?.title || e.website?.name || e.counterparty || e.notes || "明细"}</a>, e.owner.name,
        <form key="review" action={reviewCharge} className="actions"><input type="hidden" name="id" value={e.id}/>
          <input type="hidden" name="bookedCurrency" value={e.bookedCurrency}/>
          <label>入账金额（{e.bookedCurrency}）<input aria-label="实际入账金额" size={9} inputMode="decimal" name="amount" defaultValue={fromMinor(e.bookedAmount,e.bookedCurrency)}/></label>
          <button name="result" value="confirm">确认入账</button><button name="result" value="skip" className="secondary">{e.kind === "收入" ? "未到账" : "未扣款"}</button><a href={"/expenses/"+e.id}>调整币种与手续费</a></form>,
      ])}/></section>
    <section className="panel"><h2>未来 30 天到期</h2><DataTable headers={["到期日","事项","所属主体","类型"]} rows={due.map(e => [e.date,
      <a key="open" href={e.href}>{e.title}</a>, e.entity, e.kind === "卡片到期" ? "支付工具到期" : e.kind])}/></section>
    <section className="panel"><h2>仍有绑定的异常支付工具</h2><DataTable headers={["支付工具","所属主体","状态","当前账号","有效订阅"]} rows={cards.map(c => [
      <a key="replace" href={"/records?tab=cards&edit="+c.id}>{c.name}</a>,c.entity.name,c.archived ? "已归档" : c.status,c._count.bindings,c._count.recurringItems])}/></section>
  </>
}
