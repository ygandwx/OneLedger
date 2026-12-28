import Link from "next/link"
import type { Contract, Entity, Prisma, RecurringItem, RecurringLog } from "@prisma/client"
import { DataTable } from "@/components/data-table"
import { Badge } from "@/components/page"
import { formatMoney } from "@/lib/money"
import { daysBetween, dueLabel, followingDue } from "@/lib/recurrence-dates"
import { costs, ENDED_STATUSES, unrecorded } from "@/lib/recurring-lifecycle"
import { endedBefore, inLedger } from "@/lib/terms"
import { FinishButton } from "./finish-button"

export type ListedItem = RecurringItem & { entity: Entity; contract: Contract | null; logs: RecurringLog[]; payments: { due: string | null }[]; expenses: { occurrenceDate: string | null; terms: { id: string }[] }[] }
/** What the lists need besides the item itself: its contract, and the day it ended, and what was paid for each period. */
export const listed = { entity: true, contract: true, logs: { where: { action: { in: ["取消", "完成"] } }, orderBy: { createdAt: "desc" } }, payments: { where: inLedger, select: { due: true } }, expenses: { where: inLedger.expense, select: { occurrenceDate: true, terms: { select: { id: true } } } } } satisfies Prisma.RecurringItemInclude
const isOver = (i: ListedItem) => i.status === "有效" && endedBefore(i, i.nextDue)
export const isEnded = (i: ListedItem) => ENDED_STATUSES.includes(i.status) || isOver(i)
const isLate = (i: ListedItem, today: string) => i.status === "有效" && !isOver(i) && !i.autoGenerate && i.nextDue < today
/** Whether someone still has to do something: a period is overdue, or was finished without its payment. */
export const isWaiting = (i: ListedItem, today: string) => isLate(i, today) || unrecorded(i).length > 0

/** One item as cells. `keep` holds the filters to stay in place, and `soon` also marks what is due within that many days. */
export function itemCells(i: ListedItem, { page, keep = "", today, soon = -1 }: { page: string; keep?: string; today: string; soon?: number }) {
  const days = daysBetween(today, i.nextDue), ended = isEnded(i), running = i.status === "有效" && !isOver(i), missing = unrecorded(i), loose = i.expenses.filter(e => !e.occurrenceDate && !e.terms.length).length
  return {
    title: <span key="title"><Link href={page + "?open=" + i.id + keep} scroll={false}><strong>{i.title}</strong></Link><small>{i.contract?.title ?? i.type}</small></span>, owner: i.entity.name,
    due: <span key="due">{isOver(i) ? i.contract!.endedOn : ended ? i.logs[0]?.date ?? i.nextDue : i.nextDue}{ended && <small>结束</small>}{running && (days < 0 ? !i.autoGenerate : days <= soon) && <><br/><span className={"badge " + (days < 0 ? "bad" : "warn")}>{dueLabel(days)}</span></>}</span>,
    cycle: i.frequency === "每 N 月" ? `每 ${i.intervalMonths} 月` : i.frequency,
    status: <span key="status">{!(running && missing.length) && <Badge>{isOver(i) ? "已结束" : isLate(i, today) ? "待处理" : i.status}</Badge>}{missing.length > 0 && <Link href={page + "?open=" + i.id + keep} scroll={false}><span className="badge warn">{missing.length > 1 ? `${missing.length} 期` : missing[0]} 未登记支出</span></Link>}{missing.length > 0 && loose > 0 && <small>有 {loose} 笔支出没选期次，请在每期明细里关联</small>}{isOver(i) && <small>合同已终止</small>}</span>,
    amount: i.amount != null && i.currency ? formatMoney(i.amount,i.currency) + " " + i.currency : "—",
    actions: <span key="actions" className="row-actions"><Link href={page + "?open=" + i.id + keep} scroll={false}>每期明细</Link><Link href={page + "?edit=" + i.id + keep} scroll={false}>编辑</Link><Link href={page + "?manage=" + i.id + keep} scroll={false}>{ended && !isOver(i) ? "历史" : i.status === "暂停" ? "恢复或取消" : "暂停或取消"}</Link>
        {running && !i.autoGenerate && <FinishButton id={i.id} title={i.title} due={i.nextDue} next={followingDue(i.nextDue, i.frequency, i.intervalMonths, i.anchorDay)} costs={costs(i)} keep={keep}/>}</span>,
  }
}

/** The items of one page. */
export function ItemTable({ items, page, keep, today, soon, empty }: { items: ListedItem[]; page: string; keep?: string; today: string; soon?: number; empty: string }) {
  return <DataTable headers={["事项","所属主体","下次到期","周期","状态","预计金额","操作"]} numeric={[5]} fit={[3]} empty={empty} rows={items.map(i => { const c = itemCells(i, { page, keep, today, soon }); return [c.title, c.owner, c.due, c.cycle, c.status, c.amount, c.actions] })}/>
}
