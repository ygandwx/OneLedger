"use server"
import { refresh } from "next/cache"
import { redirect } from "next/navigation"
import { requireUser } from "@/lib/auth"
import { db } from "@/lib/db"
import { CHANNELS, deliver, readChannel, readChannelForm, saveChannel, type ChannelId } from "@/lib/notify-channels"
import { recentChats } from "@/lib/notify-send"

export type ChannelResult = { ok: boolean; message: string; saved?: boolean }
const reason = (error: unknown) => error instanceof Error ? error.message : "操作失败，请重试"
function channelId(value: unknown): ChannelId {
  const id = CHANNELS.find(channel => channel === value)
  if (!id) throw Error("未知的通知方式")
  return id
}

/** Saves what is in the form, then sends a test over it when asked to. */
export async function saveNotifyChannel(form: FormData): Promise<ChannelResult> {
  await requireUser()
  let saved = false
  try {
    const id = channelId(form.get("channel"))
    const data = readChannelForm(form, await readChannel(id))
    await saveChannel(id, data)
    saved = true
    if (form.get("intent") !== "test") return { ok: true, saved, message: data.enabled ? "已保存，到期提醒会发到这里" : "已保存，目前没有启用" }
    await deliver(await readChannel(id), "OneLedger 测试", "OneLedger 提醒测试成功。")
    return { ok: true, saved, message: "已保存，测试消息已发送，请查收" + (data.enabled ? "" : "。目前没有启用，不会发送到期提醒") }
  } catch (error) { return { ok: false, saved, message: (saved ? "设置已保存，但测试没有成功：" : "") + reason(error) } }
  finally { if (saved) refresh() }
}

/** Forgets the token or password as well. */
export async function clearNotifyChannel(value: string): Promise<ChannelResult> {
  await requireUser()
  try {
    const id = channelId(value)
    await db.$transaction([
      db.notifyChannel.deleteMany({ where: { id } }),
      db.notification.deleteMany({ where: { channel: id, sentAt: null } }),
    ])
    refresh()
    return { ok: true, message: "已清除" }
  } catch (error) { return { ok: false, message: reason(error) } }
}

export async function findChats(token: string): Promise<{ chats: { id: string; name: string }[]; message: string }> {
  await requireUser()
  try {
    const secret = String(token).trim() || (await readChannel("Telegram")).secret
    if (!/^\d{5,20}:[\w-]{20,}$/.test(secret)) return { chats: [], message: "请先填写完整的机器人令牌" }
    const chats = await recentChats(secret)
    return { chats, message: chats.length ? "" : "还没有找到会话。请先在 Telegram 里给机器人发一条消息，再点一次" }
  } catch (error) { return { chats: [], message: reason(error) } }
}

export async function readNotifications(form: FormData) {
  await requireUser()
  const ids = form.getAll("id").filter((v): v is string => typeof v === "string")
  if (ids.length) await db.notification.updateMany({ where: { id: { in: ids }, channel: "站内" }, data: { read: true } })
  redirect("/settings")
}
