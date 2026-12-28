import Link from "next/link"
import { db } from "@/lib/db"
import { requireUser } from "@/lib/auth"
import { formatMoney } from "@/lib/money"
import { todayLocal } from "@/lib/calendar"
import { COMPANY_TYPES } from "@/lib/recurrence-dates"
import { DataTable } from "@/components/data-table"
import { Badge, PageHead, Tabs } from "@/components/page"
import { billTotals } from "@/lib/bill-terms"
import { readDraft } from "@/lib/bill-plans"
import { cycleName } from "@/lib/business-terms"
import { scheduleView } from "@/lib/term-view"
import { FilterForm } from "@/components/filter-form"
import { ITEM_SORTS, readSort, sortItems } from "@/lib/item-sorts"
import { ItemDrawers, toItemPage, type ItemQuery } from "./item-drawers"
import { isEnded, isWaiting, itemCells, listed } from "./item-table"
export default async function RecurringPage({ searchParams }: { searchParams: Promise<ItemQuery & { view?: string; owner?: string; sort?: string; q?: string }> }) {
  await requireUser()
  const q = await searchParams, today = todayLocal()
  await toItemPage(q, "/recurring")
  const text = (value: unknown) => typeof value === "string" ? value : "", asked = text(q.plan) || text(q.open), owner = text(q.owner), sort = readSort(q.sort), search = text(q.q).trim()
  const [all, plans] = await Promise.all([db.recurringItem.findMany({ where: { type: { notIn: [...COMPANY_TYPES] } }, include: listed }), db.billPlan.findMany({ include: { entity: true, contract: true } })])
  const opened = asked && !q.edit && !q.new && !q.manage ? await scheduleView(db, q.plan ? "plan" : "item", asked, today) : null
  const tab = q.ended === "1" ? "ended" : q.todo === "1" ? "todo" : q.view === "income" || q.view === "expense" ? q.view : ""
  const at = (to = "") => { const next = new URLSearchParams([["q", search], ["owner", owner], ["sort", sort === "due" ? "" : sort], ...(to === "ended" || to === "todo" ? [[to, "1"]] : [["view", to]])].filter(([, v]) => v)).toString(); return "/recurring" + (next && "?" + next) }
  const here = at(tab), keep = here.replace("/recurring", "").replace("?", "&")
  // Spending and income side by side, as the same kind of row.
  const rows = [
    ...all.map(i => ({ income: false, ended: isEnded(i), waiting: isWaiting(i, today), entityId: i.entityId, due: i.nextDue, owner: i.entity.name, title: i.title, type: i.type, contract: i.contract, cells: itemCells(i, { page: "/recurring", keep, today }) })),
    ...plans.map(p => { const d = readDraft(p), running = p.status === "进行中"; return { income: true, ended: !running, waiting: false, entityId: p.entityId, due: p.nextDue, owner: p.entity.name, title: d.otherName, type: "循环账单", contract: p.contract, cells: {
      title: <span key="title"><Link href={"/recurring?plan=" + p.id + keep} scroll={false}><strong>{d.otherName}</strong></Link><small>{p.contract?.title ?? "循环账单"}</small></span>, owner: p.entity.name, due: running ? p.nextDue : "—", cycle: cycleName(p.cycleMonths), status: <Badge key="status">{p.status}</Badge>,
      amount: `${formatMoney(billTotals(d.lines.map(l => ({ ...l, unitPrice: BigInt(l.unitPrice) })), d.taxRate).total, d.currency)} ${d.currency}`,
      actions: <span key="actions" className="row-actions"><Link href={"/recurring?plan=" + p.id + keep} scroll={false}>每期明细</Link><Link href={"/bills?view=plans&plan=" + p.id}>编辑</Link></span> } } }),
  ]
  const owners = [...new Map(rows.map(r => [r.entityId, r.owner]))].sort((a, b) => a[1].localeCompare(b[1], "zh")), wanted = search.toLowerCase()
  const matching = rows.filter(r => (!owner || r.entityId === owner) && (!wanted || [r.title, r.type, r.contract?.title ?? "", r.contract?.otherName ?? ""].some(t => t.toLowerCase().includes(wanted))))
  const tabs = { "": "全部", expense: "支出", income: "收入", todo: "待处理", ended: "已结束" }
  const within = (key: string) => matching.filter(r => key === "ended" ? r.ended : key === "todo" ? r.waiting : !key || (!r.ended && r.income === (key === "income")))
  // What has ended comes after everything that still goes on.
  const shown = [false, true].flatMap(ended => sortItems(within(tab).filter(r => r.ended === ended), sort, r => r))
  return <><PageHead title="周期事项" description={<>按期收付的合同、订阅等商业收支，点开可以看到每一期。公司的年审、报税和代理续费在<Link href="/compliance">合规日历</Link>。</>}><Link className="btn secondary" href="/bills?view=plans&plan=new">添加收入</Link><Link className="btn" href="/recurring?new=1" scroll={false}>添加支出</Link></PageHead>
    {q.error && !q.new && !q.edit && <p className="notice" role="alert">{q.error}</p>}
    {q.notice && !opened && <p className="notice" role="status">{q.notice}</p>}
    <ItemDrawers q={q} page="/recurring" opened={opened} closeHref={here} today={today}/>
    <Tabs label="周期事项" links={Object.entries(tabs).map(([key, name]) => ({ href: at(key), text: `${name} ${within(key).length}`, active: key === tab }))}/>
    <div className="toolbar"><FilterForm className="actions">{tab && <input type="hidden" name={tab === "ended" || tab === "todo" ? tab : "view"} value={tab === "ended" || tab === "todo" ? "1" : tab}/>}
      <select name="owner" aria-label="所属主体" defaultValue={owner} style={{ width: 190 }}><option value="">全部主体</option>{owners.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>
      <select name="sort" aria-label="排序" defaultValue={sort} style={{ width: 160 }}>{Object.entries(ITEM_SORTS).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select>
      <input type="search" name="q" aria-label="查找事项" defaultValue={search} placeholder="事项、合同或对方名称" style={{ width: 200 }}/></FilterForm></div>
    <section className="panel flush"><DataTable headers={["事项","收支","所属主体","下次到期","周期","状态","预计金额","操作"]} numeric={[6]} fit={[1, 4]} empty={owner || search ? "没有符合条件的事项" : tab === "todo" ? "没有逾期或漏登记支出的事项" : tab === "ended" ? "没有已结束的事项" : "还没有周期事项。点「添加收入」建一份循环账单，或点「添加支出」登记合同和订阅。"}
      rows={shown.map(r => [r.cells.title, r.income ? "收入" : "支出", r.cells.owner, r.cells.due, r.cells.cycle, r.cells.status, r.cells.amount, r.cells.actions])}/></section>
  </>
}
