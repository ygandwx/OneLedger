import { NotesField } from "@/components/notes-field";
import Link from "next/link"
import { db } from "@/lib/db"
import { requireUser } from "@/lib/auth"
import { formatMoney, fromMinor } from "@/lib/money"
import { accountName } from "@/lib/payment"
import { todayLocal } from "@/lib/calendar"
import { FREQUENCIES, ITEM_TYPES, daysBetween, dueLabel } from "@/lib/recurrence-dates"
import { DataTable } from "@/components/data-table"
import { Drawer } from "@/components/drawer"
import { Badge, PageHead, Tabs } from "@/components/page"
import { finishOccurrence, saveRecurring } from "./actions"
import { ENDED_STATUSES } from "@/lib/recurring-lifecycle"
import { billTotals } from "@/lib/bill-terms"
import { readDraft } from "@/lib/bill-plans"
import { cycleName } from "@/lib/business-terms"
import { SiteOptions } from "@/components/site-options"
import { endedBefore } from "@/lib/terms"
import { scheduleView } from "@/lib/term-view"
import { ScheduleDrawer } from "./schedule-drawer"
import { ItemHandling } from "./item-handling"
import { CurrencyFields } from "./currency-fields"
export default async function RecurringPage({ searchParams }: { searchParams: Promise<{ edit?: string; new?: string; error?: string; notice?: string; manage?: string; ended?: string; open?: string; plan?: string; link?: string; view?: string }> }) {
  await requireUser()
  const q = await searchParams
  const items = await db.recurringItem.findMany({ include: { entity: true, card: true, contract: true, logs: { where: { action: { in: ["取消", "完成"] } }, orderBy: { createdAt: "desc" }, take: 1 } }, orderBy: { nextDue: "asc" } })
  const edit = items.find(i => i.id === q.edit)
  const today = todayLocal()
  const plans = await db.billPlan.findMany({ include: { entity: true, contract: true }, orderBy: { nextDue: "asc" } })
  const text = (value: unknown) => typeof value === "string" ? value : "", asked = text(q.plan) || text(q.open)
  const opened = asked && !edit && !q.new && !q.manage ? await scheduleView(db, q.plan ? "plan" : "item", asked, today) : null
  const income = q.view === "income" || opened?.income === true
  const managed = q.manage && !edit && !q.new ? await db.recurringItem.findUnique({ where: { id: q.manage },
    include: { logs: true, expenses: { where: { deleted: false } } } }) : null
  const isOver = (i: typeof items[number]) => i.status === "有效" && endedBefore(i, i.nextDue), isEnded = (i: { id: string; status: string }) => ENDED_STATUSES.includes(i.status) || items.some(x => x.id === i.id && isOver(x))
  const ended = q.ended === "1" || Boolean(opened && !opened.income && [...ENDED_STATUSES, "已结束"].includes(opened.status)), shown = items.filter(i => isEnded(i) === ended)
  const showForm = Boolean(q.new || edit)
  const options = showForm ? await Promise.all([
    db.entity.findMany({ where: { OR: [{archived:false}, {id: edit?.entityId ?? ""}] }, orderBy: {name:"asc"} }),
    db.website.findMany({ where: { OR: [{archived:false}, {id: edit?.websiteId ?? ""}] }, orderBy: {name:"asc"} }),
    db.account.findMany({ where: { OR: [{archived:false}, {id: edit?.accountId ?? ""}] }, include: { website:true }, orderBy: {identifier:"asc"} }),
    db.card.findMany({ where: { OR: [{archived:false}, {id: edit?.cardId ?? ""}] }, include: { bank: true }, orderBy: [{bank:{name:"asc"}}, {name:"asc"}] }),
    db.contract.findMany({ where: { OR: [{archived:false}, {id: edit?.contractId ?? ""}] }, include: { entity: true }, orderBy: {title:"asc"} }),
  ]) : null
  const listHref = income ? "/recurring?view=income" : ended ? "/recurring?ended=1" : "/recurring"
  return <><PageHead title="周期事项" description="按期收付的合同、订阅、年审和续费。点开可以看到每一期的账单和收支。"><Link className="btn secondary" href="/bills?view=plans&plan=new">添加收入</Link><Link className="btn" href="/recurring?new=1" scroll={false}>添加支出或提醒</Link></PageHead>
    {q.error && !options && <p className="notice" role="alert">{q.error}</p>}
    {q.notice && !opened && <p className="notice" role="status">{q.notice}</p>}
    {opened && <ScheduleDrawer view={opened} closeHref={listHref} link={text(q.link)} notice={text(q.notice)}/>}
    {asked && !opened && !managed && !options && <Drawer title="找不到这个事项" closeHref="/recurring"><p>记录可能已被删除，请返回列表核对。</p></Drawer>}
    {managed && <Drawer key={"manage" + managed.id} title="暂停、取消与历史" description={`${managed.title} · ${managed.status}`} closeHref={isEnded(managed) ? "/recurring?ended=1" : "/recurring"}><ItemHandling item={managed} today={today}/></Drawer>}
    {options && <Drawer key={edit?.id ?? "new"} title={edit ? "编辑周期事项" : "添加周期事项"} description={edit?.title} closeHref="/recurring">
      {q.error && <p className="notice" role="alert">{q.error}</p>}
      <form action={saveRecurring}>
      <input type="hidden" name="id" value={edit?.id ?? ""}/><input type="hidden" name="priorDue" value={edit?.nextDue ?? ""}/>
      <section className="form-section"><h3>事项</h3><div className="grid">
        <label className="wide"><span className="required">标题</span><input name="title" required maxLength={200} defaultValue={edit?.title} placeholder="例如 香港公司年审"/></label>
        <label>类型<select name="type" defaultValue={edit?.type}>{ITEM_TYPES.map(v => <option key={v}>{v}</option>)}</select></label>
        <CurrencyFields subjects={options[0].map(({ id, name, currency, extraCurrencies }) => ({ id, name, currency, extraCurrencies }))}
          initialSubject={edit?.entityId ?? ""} initialCurrency={edit?.currency ?? ""}
          initialAmount={edit?.amount != null && edit.currency ? fromMinor(edit.amount, edit.currency) : ""} />
      </div></section>
      <section className="form-section"><h3>到期与提醒</h3><div className="grid">
        <label><span className="required">下次到期日</span><input type="date" required name="nextDue" defaultValue={edit?.nextDue || todayLocal()}/></label>
        <label>重复周期<select name="frequency" defaultValue={edit?.frequency || "每月"}>{FREQUENCIES.map(v => <option key={v}>{v}</option>)}</select></label>
        <label>间隔月数<input type="number" min="1" max="1200" name="intervalMonths" defaultValue={edit?.intervalMonths ?? 1}/><small>只在周期选“每 N 月”时使用。</small></label>
        <label><span className="required">提前几天提醒</span><input required name="reminderDays" defaultValue={edit?.reminderDays ?? "7,1"}/><small>可填多个，用逗号分隔。到期当天和逾期后每天也会提醒。</small></label>
      </div></section>
      <section className="form-section"><h3>合同与期次</h3><div className="grid">
        <label className="wide">关联合同<select name="contractId" defaultValue={edit?.contractId || ""}><option value="">不关联</option>{options[4].map(c => <option key={c.id} value={c.id}>{c.title} · {c.entity.name}</option>)}</select><small>关联后按合同到期日列出每一期，押金和安装费在合同里登记。</small></label>
        <label>首期付款日<input type="date" name="firstDue" defaultValue={edit?.firstDue ?? ""}/><small>合同第一期的付款日，已过去的也可以填。留空则从下次到期日算起。</small></label>
        <label>首期从哪天起算<input type="date" name="coversFrom" defaultValue={edit?.coversFrom ?? ""}/><small>例如 8 月 1 日付 7 月的费用，首期就填 7 月 1 日。</small></label>
        <label>从哪天起调价<input type="date" name="laterFrom" defaultValue={edit?.laterFrom ?? ""}/><small>选填，例如合同约定满 12 个月后涨价。</small></label>
        <label>调整后的金额<input name="laterAmount" inputMode="decimal" defaultValue={edit?.laterAmount != null && edit.currency ? fromMinor(edit.laterAmount, edit.currency) : ""}/></label>
      </div></section>
      <section className="form-section"><h3>扣款</h3><div className="grid">
        <label>网站<select name="websiteId" defaultValue={edit?.websiteId || ""}><option value="">未指定</option><SiteOptions sites={options[1]}/></select></label>
        <label>账号<select name="accountId" defaultValue={edit?.accountId || ""}><option value="">未指定</option>{options[2].map(e => <option key={e.id} value={e.id}>{e.website.name} · {e.identifier}</option>)}</select></label>
        <label className="wide">支付账户<select name="cardId" defaultValue={edit?.cardId || ""}><option value="">未指定</option>{options[3].map(e => <option key={e.id} value={e.id}>{accountName(e)}{e.last4 && " · 尾号 " + e.last4} · {e.currency}</option>)}</select></label>
        <label className="wide"><input type="checkbox" name="autoGenerate" defaultChecked={edit?.autoGenerate}/>到期时自动生成一笔待确认支出</label>
        <NotesField initial={edit?.notes}/>
      </div></section>
      {edit && <p><Link href={"/files?recurringId="+edit.id}>查看事项文件</Link>　<Link href={"/recurring?manage="+edit.id} scroll={false}>暂停、取消与历史</Link></p>}
      <div className="form-foot"><button>保存事项</button><Link className="btn secondary" href="/recurring" scroll={false}>取消</Link></div>
    </form></Drawer>}
    <Tabs label="周期事项" links={[{ href: "/recurring", text: `支出与提醒 ${items.filter(i => !isEnded(i)).length}`, active: !ended && !income }, { href: "/recurring?view=income", text: `收入 ${plans.length}`, active: income }, { href: "/recurring?ended=1", text: `已结束的支出 ${items.filter(isEnded).length}`, active: ended && !income }]}/>
    {income ? <section className="panel flush"><DataTable headers={["事项","所属主体","下次收款","周期","状态","每期金额","操作"]} numeric={[5]} empty="还没有按期收款的合同。点「添加收入」建一份循环账单，到时会自动生成账单并提醒。" rows={plans.map(p => { const d = readDraft(p); return [
      <span key="title"><Link href={"/recurring?plan=" + p.id} scroll={false}><strong>{d.otherName}</strong></Link><small>{p.contract?.title ?? "循环账单"}</small></span>, p.entity.name, p.status === "进行中" ? p.nextDue : "—", cycleName(p.cycleMonths), <Badge key="status">{p.status}</Badge>,
      `${formatMoney(billTotals(d.lines.map(l => ({ ...l, unitPrice: BigInt(l.unitPrice) })), d.taxRate).total, d.currency)} ${d.currency}`,
      <span key="actions" className="row-actions"><Link href={"/recurring?plan=" + p.id} scroll={false}>每期明细</Link><Link href={"/bills?view=plans&plan=" + p.id}>编辑</Link></span>]; })}/></section>
    : <section className="panel flush"><DataTable headers={["事项","所属主体",ended ? "结束日期" : "下次到期","周期","状态","预计金额","操作"]} numeric={[5]} empty={ended ? "没有已取消或已完成的事项" : "还没有进行中的周期事项"} rows={shown.map(i => [
      <span key="title"><Link href={"/recurring?open=" + i.id} scroll={false}><strong>{i.title}</strong></Link><small>{i.contract?.title ?? i.type}</small></span>, i.entity.name,
      <span key="due">{isOver(i) ? i.contract!.endedOn : ended ? i.logs[0]?.date ?? i.nextDue : i.nextDue}{i.status === "有效" && !isOver(i) && !i.autoGenerate && i.nextDue < today && <><br/><span className="badge bad">{dueLabel(daysBetween(today, i.nextDue))}</span></>}</span>,
      i.frequency === "每 N 月" ? `每 ${i.intervalMonths} 月` : i.frequency,
      <span key="status"><Badge>{isOver(i) ? "已结束" : i.status}</Badge>{isOver(i) && <small>合同已终止</small>}</span>, i.amount != null && i.currency ? formatMoney(i.amount,i.currency) + " " + i.currency : "—",
      <span key="actions" className="row-actions"><Link href={"/recurring?open="+i.id} scroll={false}>每期明细</Link><Link href={"/recurring?edit="+i.id} scroll={false}>编辑</Link><Link href={"/recurring?manage="+i.id} scroll={false}>{ended && !isOver(i) ? "历史" : i.status === "暂停" ? "恢复或取消" : "暂停或取消"}</Link>
        {i.status === "有效" && !isOver(i) && !i.autoGenerate && <form action={finishOccurrence}><input type="hidden" name="id" value={i.id}/><input type="hidden" name="priorDue" value={i.nextDue}/><button className="link">完成本期</button></form>}</span>,
    ])}/></section>}
  </>
}
