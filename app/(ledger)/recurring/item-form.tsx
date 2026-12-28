import Link from "next/link"
import type { RecurringItem } from "@prisma/client"
import { Drawer } from "@/components/drawer"
import { NotesField } from "@/components/notes-field"
import { SiteOptions } from "@/components/site-options"
import { db } from "@/lib/db"
import { todayLocal } from "@/lib/calendar"
import { fromMinor } from "@/lib/money"
import { accountName } from "@/lib/payment"
import { BUSINESS_TYPES, COMPANY_TYPES, FREQUENCIES } from "@/lib/recurrence-dates"
import { saveRecurring } from "./actions"
import { CurrencyFields } from "./currency-fields"

/** Adds or edits an item, from the page that lists its type. The type decides where it is listed afterwards. */
export async function ItemForm({ edit, page, closeHref, error }: { edit?: RecurringItem; page: string; closeHref: string; error?: string }) {
  const company = page === "/compliance", business = ["商业收支，列在周期事项", BUSINESS_TYPES] as const, filings = ["公司事项，列在合规日历", COMPANY_TYPES] as const
  const groups = company ? [filings, business] : [business, filings]
  const options = await Promise.all([
    db.entity.findMany({ where: { OR: [{archived:false}, {id: edit?.entityId ?? ""}] }, orderBy: {name:"asc"} }),
    db.website.findMany({ where: { OR: [{archived:false}, {id: edit?.websiteId ?? ""}] }, orderBy: {name:"asc"} }),
    db.account.findMany({ where: { OR: [{archived:false}, {id: edit?.accountId ?? ""}] }, include: { website:true }, orderBy: {identifier:"asc"} }),
    db.card.findMany({ where: { OR: [{archived:false}, {id: edit?.cardId ?? ""}] }, include: { bank: true }, orderBy: [{bank:{name:"asc"}}, {name:"asc"}] }),
    db.contract.findMany({ where: { OR: [{archived:false}, {id: edit?.contractId ?? ""}] }, include: { entity: true }, orderBy: {title:"asc"} }),
  ])
  return <Drawer key={edit?.id ?? "new"} title={edit ? "编辑事项" : company ? "添加合规事项" : "添加周期支出"} description={edit?.title} closeHref={closeHref}>
      {error && <p className="notice" role="alert">{error}</p>}
      <form action={saveRecurring}>
      <input type="hidden" name="id" value={edit?.id ?? ""}/><input type="hidden" name="priorDue" value={edit?.nextDue ?? ""}/>
      <section className="form-section"><h3>事项</h3><div className="grid">
        <label className="wide"><span className="required">标题</span><input name="title" required maxLength={200} defaultValue={edit?.title} placeholder={company ? "例如 香港公司年审" : "例如 服务器月费"}/></label>
        <label>类型<select name="type" defaultValue={edit?.type ?? groups[0][1][0]}>{groups.map(([label, types]) => <optgroup key={label} label={label}>{types.map(v => <option key={v}>{v}</option>)}</optgroup>)}</select></label>
        <CurrencyFields subjects={options[0].map(({ id, name, currency, extraCurrencies }) => ({ id, name, currency, extraCurrencies }))}
          initialSubject={edit?.entityId ?? ""} initialCurrency={edit?.currency ?? ""}
          initialAmount={edit?.amount != null && edit.currency ? fromMinor(edit.amount, edit.currency) : ""} />
      </div></section>
      <section className="form-section"><h3>到期与提醒</h3><div className="grid">
        <label><span className="required">下次到期日</span><input type="date" required name="nextDue" defaultValue={edit?.nextDue || todayLocal()}/></label>
        <label>重复周期<select name="frequency" defaultValue={edit?.frequency || (company ? "每年" : "每月")}>{FREQUENCIES.map(v => <option key={v}>{v}</option>)}</select></label>
        <label>间隔月数<input type="number" min="1" max="1200" name="intervalMonths" defaultValue={edit?.intervalMonths ?? 1}/><small>只在周期选“每 N 月”时使用。</small></label>
        <label><span className="required">提前几天提醒</span><input required name="reminderDays" defaultValue={edit?.reminderDays ?? (company ? "30,7,1" : "7,1")}/><small>可填多个，用逗号分隔。到期当天和逾期后每天也会提醒。</small></label>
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
      {edit && <p><Link href={"/files?recurringId="+edit.id}>查看事项文件</Link>　<Link href={page + "?manage=" + edit.id} scroll={false}>暂停、取消与历史</Link></p>}
      <div className="form-foot"><button>保存事项</button><Link className="btn secondary" href={closeHref} scroll={false}>取消</Link></div>
    </form></Drawer>
}
