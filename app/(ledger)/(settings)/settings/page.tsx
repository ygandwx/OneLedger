import Link from "next/link"
import { db } from "@/lib/db"
import { requireUser } from "@/lib/auth"
import { addDays } from "@/lib/calendar"
import { DataTable } from "@/components/data-table"
import { PageHead } from "@/components/page"
import { readCheck } from "@/lib/notify-settings"
import { readNotifications } from "./actions"
import { zone } from "./channel-state"

export default async function NoticesPage() {
  await requireUser()
  const { time } = await readCheck(), notices = await db.notification.findMany({ where: { channel: "站内" }, orderBy: [{ dueDate: "desc" }, { itemType: "asc" }] })
  const days = new Map<string, typeof notices>()
  for (const n of notices) {
    const day = addDays(n.dueDate, -n.daysBefore)
    const group = days.get(day)
    if (group) group.push(n)
    else days.set(day, [n])
  }
  return <><PageHead title="站内通知" description={<>每天 {time}（时区 {zone()}）检查到期事项，这里始终保留全部提醒。哪些发到 Telegram 和邮件，在<Link href="/settings/notify">通知设置</Link>里选择。</>}/>
    <section className="panel flush" id="notices"><DataTable headers={["提醒日期", "到期事项", "状态"]} rows={[...days.entries()].sort((a,b) => b[0].localeCompare(a[0])).map(([day,list]) => [
      day, <ul key="events">{list.map(n => <li key={n.id}>{n.message}</li>)}</ul>,
      list.every(n => n.read) ? "已读" : <form key="read" action={readNotifications}>{list.filter(n => !n.read).map(n => <input key={n.id} type="hidden" name="id" value={n.id}/>)}<button className="secondary">标为已读</button></form>,
    ])}/></section>
  </>
}
