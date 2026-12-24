import Link from "next/link"
import type { Expense, RecurringItem, RecurringLog } from "@prisma/client"
import { ActionForm } from "@/components/action-form"
import { DataTable } from "@/components/data-table"
import { formatMoney } from "@/lib/money"
import { resumeDue } from "@/lib/recurring-lifecycle"
import { handleItem } from "./actions"

/** Pausing, resuming and cancelling, with everything that happened to the item so far. */
export function ItemHandling({ item, today }: { item: RecurringItem & { logs: RecurringLog[]; expenses: Expense[] }; today: string }) {
  const active = item.status === "有效", open = active || item.status === "暂停"
  const hidden = (op: string) => <><input type="hidden" name="id" value={item.id}/><input type="hidden" name="op" value={op}/></>
  const history = [
    ...item.logs.map(l => ({ id: l.id, date: l.date, order: l.createdAt.getTime(), what: l.action === "完成" ? `完成 ${l.occurrence} 这一期` : l.action,
      note: [l.action === "恢复" && l.occurrence && "下次到期 " + l.occurrence, l.reason, l.serviceUntil && "服务可用到 " + l.serviceUntil].filter(Boolean).join("；") || "—" })),
    ...item.expenses.map(e => ({ id: e.id, date: e.date, order: e.createdAt.getTime(), what: <Link href={"/expenses/" + e.id}>{e.status === "已退款" ? "退款" : "付款"} {formatMoney(e.bookedAmount, e.bookedCurrency)} {e.bookedCurrency}</Link>, note: e.status })),
  ].sort((a, b) => b.date.localeCompare(a.date) || b.order - a.order)
  return <>
    {!active && <section><h3>{open ? "恢复" : "重新启用"}</h3>
      <ActionForm action={handleItem} submitLabel={open ? "恢复" : "重新启用"} inline>{hidden("resume")}
        <div className="grid"><label><span className="required">下次到期日</span><input type="date" name="nextDue" required min={today} defaultValue={resumeDue(item, today)}/><small>从这一天开始提醒和记账，不补记之前的各期。</small></label></div></ActionForm></section>}
    {active && <section><h3>暂停</h3>
      <ActionForm action={handleItem} submitLabel="暂停" inline>{hidden("pause")}
        <div className="grid"><label className="wide">备注<input name="reason" maxLength={200} placeholder="选填"/><small>暂停期间不提醒，也不自动记账。</small></label></div></ActionForm></section>}
    {open && <section className="form-divider"><h3>取消</h3>
      <ActionForm action={handleItem} submitLabel="确认取消" inline>{hidden("cancel")}
        <div className="grid">
          <label><span className="required">取消日期</span><input type="date" name="on" required max={today} defaultValue={today}/></label>
          <label>服务可用到<input type="date" name="serviceUntil"/><small>选填，只作记录。</small></label>
          <label className="wide">原因<input name="reason" maxLength={200} placeholder="选填"/><small>立即停止提醒和自动记账，过往付款仍可查看。</small></label>
        </div></ActionForm></section>}
    <section className="form-divider"><h3>历史记录</h3><DataTable headers={["日期", "事项", "说明"]} rows={history.map(h => [h.date, h.what, h.note])} empty="还没有记录"/></section>
  </>
}
