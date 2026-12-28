import Link from "next/link"
import { db } from "@/lib/db"
import { requireUser } from "@/lib/auth"
import { formatMoney } from "@/lib/money"
import { todayLocal } from "@/lib/calendar"
import { COMPANY_TYPES } from "@/lib/recurrence-dates"
import { DataTable } from "@/components/data-table"
import { Badge, PageHead, Tabs } from "@/components/page"
import { ENDED_STATUSES } from "@/lib/recurring-lifecycle"
import { billTotals } from "@/lib/bill-terms"
import { readDraft } from "@/lib/bill-plans"
import { cycleName } from "@/lib/business-terms"
import { scheduleView } from "@/lib/term-view"
import { FilterForm } from "@/components/filter-form"
import { ITEM_SORTS, readSort, sortItems } from "@/lib/item-sorts"
import { ItemDrawers, toItemPage, type ItemQuery } from "./item-drawers"
import { isEnded, isWaiting, ItemTable, listed } from "./item-table"
export default async function RecurringPage({ searchParams }: { searchParams: Promise<ItemQuery & { view?: string; owner?: string; sort?: string }> }) {
  await requireUser()
  const q = await searchParams, today = todayLocal()
  await toItemPage(q, "/recurring")
  const text = (value: unknown) => typeof value === "string" ? value : "", asked = text(q.plan) || text(q.open), owner = text(q.owner), sort = readSort(q.sort)
  const all = await db.recurringItem.findMany({ where: { type: { notIn: [...COMPANY_TYPES] } }, include: listed, orderBy: { nextDue: "asc" } })
  const allPlans = await db.billPlan.findMany({ include: { entity: true, contract: true }, orderBy: { nextDue: "asc" } })
  const owners = [...new Map([...all, ...allPlans].map(i => [i.entityId, i.entity.name]))].sort((a, b) => a[1].localeCompare(b[1], "zh"))
  const items = sortItems(all.filter(i => !owner || i.entityId === owner), sort, i => ({ due: i.nextDue, owner: i.entity.name, title: i.title, type: i.type }))
  const plans = sortItems(allPlans.filter(p => !owner || p.entityId === owner), sort, p => ({ due: p.nextDue, owner: p.entity.name, title: readDraft(p).otherName, type: "" }))
  const opened = asked && !q.edit && !q.new && !q.manage ? await scheduleView(db, q.plan ? "plan" : "item", asked, today) : null
  const income = q.view === "income" || opened?.income === true
  const ended = q.ended === "1" || Boolean(opened && !opened.income && [...ENDED_STATUSES, "已结束"].includes(opened.status))
  const todo = q.todo === "1" && !income && !ended, waiting = items.filter(i => isWaiting(i, today))
  const kept = [...(owner ? [["owner", owner]] : []), ...(sort !== "due" ? [["sort", sort]] : [])], at = (key = "", value = "1") => { const next = new URLSearchParams([...kept, ...(key ? [[key, value]] : [])]).toString(); return "/recurring" + (next && "?" + next) }
  const listHref = income ? at("view", "income") : ended ? at("ended") : todo ? at("todo") : at(), keep = listHref.replace("/recurring", "").replace("?", "&")
  return <><PageHead title="周期事项" description={<>按期收付的合同、订阅等商业收支，点开可以看到每一期。公司的年审、报税和代理续费在<Link href="/compliance">合规日历</Link>。</>}><Link className="btn secondary" href="/bills?view=plans&plan=new">添加收入</Link><Link className="btn" href="/recurring?new=1" scroll={false}>添加支出</Link></PageHead>
    {q.error && !q.new && !q.edit && <p className="notice" role="alert">{q.error}</p>}
    {q.notice && !opened && <p className="notice" role="status">{q.notice}</p>}
    <ItemDrawers q={q} page="/recurring" opened={opened} closeHref={listHref} today={today}/>
    <Tabs label="周期事项" links={[{ href: at(), text: `支出 ${items.filter(i => !isEnded(i)).length}`, active: !ended && !income && !todo }, { href: at("todo"), text: `待处理 ${waiting.length}`, active: todo }, { href: at("view", "income"), text: `收入 ${plans.length}`, active: income }, { href: at("ended"), text: `已结束的支出 ${items.filter(isEnded).length}`, active: ended && !income }]}/>
    <div className="toolbar"><FilterForm className="actions">{income && <input type="hidden" name="view" value="income"/>}{ended && !income && <input type="hidden" name="ended" value="1"/>}{todo && <input type="hidden" name="todo" value="1"/>}
      <select name="owner" aria-label="所属主体" defaultValue={owner} style={{ width: 190 }}><option value="">全部主体</option>{owners.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>
      <select name="sort" aria-label="排序" defaultValue={sort} style={{ width: 160 }}>{Object.entries(ITEM_SORTS).filter(([key]) => key !== "type" || !income).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></FilterForm></div>
    {income ? <section className="panel flush"><DataTable headers={["事项","所属主体","下次收款","周期","状态","每期金额","操作"]} numeric={[5]} empty="还没有按期收款的合同。点「添加收入」建一份循环账单，到时会自动生成账单并提醒。" rows={plans.map(p => { const d = readDraft(p); return [
      <span key="title"><Link href={"/recurring?plan=" + p.id + keep} scroll={false}><strong>{d.otherName}</strong></Link><small>{p.contract?.title ?? "循环账单"}</small></span>, p.entity.name, p.status === "进行中" ? p.nextDue : "—", cycleName(p.cycleMonths), <Badge key="status">{p.status}</Badge>,
      `${formatMoney(billTotals(d.lines.map(l => ({ ...l, unitPrice: BigInt(l.unitPrice) })), d.taxRate).total, d.currency)} ${d.currency}`,
      <span key="actions" className="row-actions"><Link href={"/recurring?plan=" + p.id + keep} scroll={false}>每期明细</Link><Link href={"/bills?view=plans&plan=" + p.id}>编辑</Link></span>]; })}/></section>
    : <section className="panel flush"><ItemTable items={todo ? waiting : items.filter(i => isEnded(i) === ended)} page="/recurring" keep={keep} ended={ended} today={today} empty={owner ? "没有符合条件的事项" : todo ? "没有逾期或漏登记支出的事项" : "还没有进行中的周期支出"}/></section>}
  </>
}
