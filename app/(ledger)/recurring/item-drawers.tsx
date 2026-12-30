import { Drawer } from "@/components/drawer"
import { redirect } from "next/navigation"
import { db } from "@/lib/db"
import { itemPage } from "@/lib/recurrence-dates"
import type { ScheduleView } from "@/lib/term-view"
import { ItemForm } from "./item-form"
import { ItemHandling } from "./item-handling"
import { ScheduleDrawer } from "./schedule-drawer"

export type ItemQuery = { edit?: string; new?: string; error?: string; notice?: string; manage?: string; ended?: string; todo?: string; open?: string; plan?: string; link?: string; files?: string; preview?: string; fileError?: string }

/** Sends a link to an item on to the page that lists its type, such as one in an older reminder. */
export async function toItemPage(q: ItemQuery, page: string) {
  const id = [q.edit, q.manage, q.open].find(v => typeof v === "string" && v)
  const item = id ? await db.recurringItem.findUnique({ where: { id }, select: { type: true } }) : null
  if (item && itemPage(item.type) !== page) redirect(itemPage(item.type) + "?" + new URLSearchParams(Object.entries(q).filter((e): e is [string, string] => typeof e[1] === "string")))
}

/** Whatever of an item is open beside the list: its form, its history or its periods. */
export async function ItemDrawers({ q, page, opened, closeHref, today }: { q: ItemQuery; page: string; opened: ScheduleView | null; closeHref: string; today: string }) {
  const edit = q.edit ? await db.recurringItem.findUnique({ where: { id: q.edit } }) : null
  if (edit || q.new) return <ItemForm edit={edit ?? undefined} page={page} closeHref={closeHref} error={q.error}/>
  const managed = q.manage ? await db.recurringItem.findUnique({ where: { id: q.manage }, include: { logs: true, expenses: { where: { deleted: false } } } }) : null
  if (managed) return <Drawer key={"manage" + managed.id} title="暂停、取消与历史" description={`${managed.title} · ${managed.status}`} closeHref={closeHref}><ItemHandling item={managed} today={today}/></Drawer>
  const text = (value: unknown) => typeof value === "string" ? value : ""
  if (opened) return <ScheduleDrawer view={opened} closeHref={closeHref} link={text(q.link)} notice={text(q.notice)} files={text(q.files)} preview={text(q.preview)} fileError={text(q.fileError)}/>
  return q.open || q.plan ? <Drawer title="找不到这个事项" closeHref={closeHref}><p>记录可能已被删除，请返回列表核对。</p></Drawer> : null
}
