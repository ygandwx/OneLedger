"use client"
import { finishOccurrence } from "./actions"

/** Finishes the current period after asking, since it moves the item on to the next one. */
export function FinishButton({ id, title, due, next, costs, from, keep = "" }: { id: string; title: string; due: string; next: string | null; costs: boolean; from?: string; keep?: string }) {
  const question = `确认「${title}」${due} 这一期已经办好？\n\n${next ? `下次到期会改为 ${next}。` : "这个事项会结束。"}${costs ? "\n如果已经付款，也可以在「每期明细」里录入账单，录入后会自动完成这一期。" : ""}`
  return <form action={finishOccurrence} onSubmit={event => { if (!window.confirm(question)) event.preventDefault() }}><input type="hidden" name="id" value={id}/><input type="hidden" name="priorDue" value={due}/>
    {from && <input type="hidden" name="from" value={from}/>}<input type="hidden" name="keep" value={keep}/><button className="link" aria-label={`完成本期：${title}`}>完成本期</button></form>
}
