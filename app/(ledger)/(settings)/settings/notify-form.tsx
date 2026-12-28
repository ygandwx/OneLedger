"use client"
import { startTransition, useActionState, type ReactNode } from "react"
import type { ChannelResult } from "./actions"

type Action = (form: FormData) => Promise<ChannelResult>
/** Keeps what was typed, whether saving fails or something else is done in the meantime, and says beside the buttons how it went. */
export function NotifyForm({ save, check, foot, padded, children }: { save: Action; check?: Action; foot?: ReactNode; padded?: boolean; children: ReactNode }) {
  const [result, run, pending] = useActionState((_: ChannelResult | null, [action, form]: [Action, FormData]) => action(form), null)
  return <form onSubmit={event => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    startTransition(() => run([save, form]))
  }}>
    {children}
    <div className={padded ? "panel-pad" : undefined}>
      {result && !pending && <p className={"notice" + (result.ok ? "" : " error")} role={result.ok ? "status" : "alert"}>{result.message}</p>}
      <div className="channel-foot"><button disabled={pending}>{pending ? "处理中…" : "保存"}</button>
        {check && <button type="button" className="secondary" disabled={pending} onClick={() => startTransition(() => run([check, new FormData()]))}>现在检查并发送</button>}{foot}</div></div>
  </form>
}
