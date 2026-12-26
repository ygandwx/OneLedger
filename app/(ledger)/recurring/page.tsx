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
import { ItemHandling } from "./item-handling"
import { CurrencyFields } from "./currency-fields"
export default async function RecurringPage({ searchParams }: { searchParams: Promise<{ edit?: string; new?: string; error?: string; notice?: string; manage?: string; ended?: string }> }) {
  await requireUser()
  const q = await searchParams
  const items = await db.recurringItem.findMany({ include: { entity: true, card: true, logs: { where: { action: { in: ["取消", "完成"] } }, orderBy: { createdAt: "desc" }, take: 1 } }, orderBy: { nextDue: "asc" } })
  const edit = items.find(i => i.id === q.edit)
  const today = todayLocal()
  const managed = q.manage && !edit && !q.new ? await db.recurringItem.findUnique({ where: { id: q.manage },
    include: { logs: true, expenses: { where: { deleted: false } } } }) : null
  const isEnded = (i: { status: string }) => ENDED_STATUSES.includes(i.status)
  const ended = q.ended === "1", shown = items.filter(i => isEnded(i) === ended)
  const showForm = Boolean(q.new || edit)
  const options = showForm ? await Promise.all([
    db.entity.findMany({ where: { OR: [{archived:false}, {id: edit?.entityId ?? ""}] }, orderBy: {name:"asc"} }),
    db.website.findMany({ where: { OR: [{archived:false}, {id: edit?.websiteId ?? ""}] }, orderBy: {name:"asc"} }),
    db.account.findMany({ where: { OR: [{archived:false}, {id: edit?.accountId ?? ""}] }, include: { website:true }, orderBy: {identifier:"asc"} }),
    db.card.findMany({ where: { OR: [{archived:false}, {id: edit?.cardId ?? ""}] }, include: { bank: true }, orderBy: [{bank:{name:"asc"}}, {name:"asc"}] }),
  ]) : null
  return <><PageHead title="周期事项" description="订阅、年审、报税和续费，到期前会提醒；逾期后每天提醒，直到完成本期。"><Link className="btn" href="/recurring?new=1" scroll={false}>添加事项</Link></PageHead>
    {q.error && !options && <p className="notice" role="alert">{q.error}</p>}
    {q.notice && <p className="notice" role="status">{q.notice}</p>}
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
      <section className="form-section"><h3>扣款</h3><div className="grid">
        <label>网站<select name="websiteId" defaultValue={edit?.websiteId || ""}><option value="">未指定</option>{options[1].map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
        <label>账号<select name="accountId" defaultValue={edit?.accountId || ""}><option value="">未指定</option>{options[2].map(e => <option key={e.id} value={e.id}>{e.website.name} · {e.identifier}</option>)}</select></label>
        <label className="wide">支付账户<select name="cardId" defaultValue={edit?.cardId || ""}><option value="">未指定</option>{options[3].map(e => <option key={e.id} value={e.id}>{accountName(e)}{e.last4 && " · 尾号 " + e.last4} · {e.currency}</option>)}</select></label>
        <label className="wide"><input type="checkbox" name="autoGenerate" defaultChecked={edit?.autoGenerate}/>到期时自动生成一笔待确认支出</label>
        <NotesField initial={edit?.notes}/>
      </div></section>
      {edit && <p><Link href={"/files?recurringId="+edit.id}>查看事项文件</Link>　<Link href={"/recurring?manage="+edit.id} scroll={false}>暂停、取消与历史</Link></p>}
      <div className="form-foot"><button>保存事项</button><Link className="btn secondary" href="/recurring" scroll={false}>取消</Link></div>
    </form></Drawer>}
    <Tabs label="周期事项" links={[{ href: "/recurring", text: `进行中 ${items.filter(i => !isEnded(i)).length}`, active: !ended }, { href: "/recurring?ended=1", text: `已结束 ${items.filter(isEnded).length}`, active: ended }]}/>
    <section className="panel flush"><DataTable headers={["事项","所属主体",ended ? "结束日期" : "下次到期","周期","状态","预计金额","操作"]} numeric={[5]} empty={ended ? "没有已取消或已完成的事项" : "还没有进行中的周期事项"} rows={shown.map(i => [
      <span key="title">{i.title}<small>{i.type}</small></span>, i.entity.name,
      <span key="due">{ended ? i.logs[0]?.date ?? i.nextDue : i.nextDue}{i.status === "有效" && !i.autoGenerate && i.nextDue < today && <><br/><span className="badge bad">{dueLabel(daysBetween(today, i.nextDue))}</span></>}</span>,
      i.frequency === "每 N 月" ? `每 ${i.intervalMonths} 月` : i.frequency,
      <Badge key="status">{i.status}</Badge>, i.amount != null && i.currency ? formatMoney(i.amount,i.currency) + " " + i.currency : "—",
      <span key="actions" className="row-actions"><Link href={"/recurring?edit="+i.id} scroll={false}>编辑</Link><Link href={"/recurring?manage="+i.id} scroll={false}>{ended ? "历史" : i.status === "暂停" ? "恢复或取消" : "暂停或取消"}</Link>
        {i.status === "有效" && !i.autoGenerate && <form action={finishOccurrence}><input type="hidden" name="id" value={i.id}/><input type="hidden" name="priorDue" value={i.nextDue}/><button className="link">完成本期</button></form>}</span>,
    ])}/></section>
  </>
}
