"use server"
import { refresh, revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import { requireUser } from "@/lib/auth"
import { db } from "@/lib/db"
import { activeChannels, deliver, deliverMail, readMail, readMailForm, saveMail, WAITING } from "@/lib/notify-channels"
import { saveRateSettings } from "@/lib/rate-schedule"
import { recentChats } from "@/lib/notify-send"
import { defaultTemplate, renderSummary, sampleDay, sampleEvents, templateProblem, type Template } from "@/lib/notify-template"
import { reportPlan, queueReport } from "@/lib/notify-reports"
import { clockAt, isReport, latestPeriod, saveReports, saveRules } from "@/lib/notify-settings"
import { deliverBatches, runDaily, settleUnsure } from "@/lib/reminders"
import { readTemplate, saveTemplate } from "@/lib/notify-template-store"
import { addBot, enableTelegram, readTelegram, removeBot, sendByBot, setDefaultBot } from "@/lib/telegram-bots"

export type ChannelResult = { ok: boolean; message: string; saved?: boolean }

export async function updateRateSettings(form: FormData) {
  await requireUser()
  let notice = "汇率更新设置已保存"
  try { await saveRateSettings(form) } catch (error) { notice = reason(error) }
  revalidatePath("/rates")
  redirect("/settings/rates?notice=" + encodeURIComponent(notice))
}
const reason = (error: unknown) => error instanceof Error ? error.message : "操作失败，请重试"
async function testMessage() {
  const sample = renderSummary(await readTemplate(), sampleEvents, sampleDay, 3900)
  return { subject: "【测试】" + sample.subject, text: "【测试，以下为示例数据】\n" + sample.message }
}

/** Saves what is in the form, then sends a test when asked to. */
export async function saveMailSettings(form: FormData): Promise<ChannelResult> {
  await requireUser()
  let saved = false
  try {
    const data = readMailForm(form, await readMail())
    await saveMail(data)
    saved = true
    if (form.get("intent") !== "test") return { ok: true, saved, message: data.enabled ? "已保存，到期提醒会发到这里" : "已保存，目前没有启用" }
    const { subject, text } = await testMessage()
    await deliverMail(data, subject, text)
    return { ok: true, saved, message: "已保存，测试邮件已发送，请查收" + (data.enabled ? "" : "。目前没有启用，不会发送到期提醒") }
  } catch (error) { return { ok: false, saved, message: (saved ? "设置已保存，但测试没有成功：" : "") + reason(error) } }
  finally { if (saved) refresh() }
}

/** Forgets the password as well. */
export async function clearMailSettings(): Promise<ChannelResult> {
  await requireUser()
  try {
    await db.$transaction([
      db.notifyChannel.deleteMany({ where: { id: "邮件" } }),
      db.notification.deleteMany({ where: { channel: "邮件", ...WAITING } }),
    ])
    refresh()
    return { ok: true, message: "已清除" }
  } catch (error) { return { ok: false, message: reason(error) } }
}

export async function addTelegramBot(token: string, chatId: string): Promise<ChannelResult> {
  await requireUser()
  try {
    const { bot, renewed } = await addBot(String(token).trim(), String(chatId).trim())
    refresh()
    return { ok: true, message: renewed ? `${bot.name} 已绑定过这个会话，令牌已更新` : `已绑定 ${bot.name}，点后面的「发送测试」试一下` }
  } catch (error) { return { ok: false, message: reason(error) } }
}

export async function testTelegramBot(id: string): Promise<ChannelResult> {
  await requireUser()
  try {
    const bot = (await readTelegram()).bots.find(bot => bot.id === id)
    if (!bot) return { ok: false, message: "这个机器人已被删除，请刷新页面" }
    await sendByBot(bot, (await testMessage()).text)
    return { ok: true, message: "测试消息已发送，请查收" }
  } catch (error) { return { ok: false, message: reason(error) } }
  finally { refresh() }
}

export async function changeTelegram(change: { setDefault: string } | { remove: string } | { enabled: boolean }): Promise<ChannelResult> {
  await requireUser()
  try {
    if ("setDefault" in change) await setDefaultBot(String(change.setDefault))
    else if ("remove" in change) await removeBot(String(change.remove))
    else await enableTelegram(change.enabled === true)
    refresh()
    return { ok: true, message: "setDefault" in change ? "已设为默认，到期提醒会由它发送" : "remove" in change ? "已删除" : change.enabled ? "已启用" : "已停用，不再发送到期提醒" }
  } catch (error) { return { ok: false, message: reason(error) } }
}

export async function saveNotifyTemplate(input: Template): Promise<ChannelResult> {
  await requireUser()
  try {
    const text = (value: unknown) => String(value ?? "").replace(/\r\n/g, "\n")
    const template = { subject: text(input?.subject), body: text(input?.body), item: text(input?.item) }
    const problem = templateProblem(template)
    if (problem) return { ok: false, message: problem }
    const builtIn = template.subject === defaultTemplate.subject && template.body === defaultTemplate.body && template.item === defaultTemplate.item
    await saveTemplate(builtIn ? null : template)
    refresh()
    return { ok: true, message: "模板已保存，从下一次汇总开始使用。点上面的「发送测试」可以看实际效果" }
  } catch { return { ok: false, message: "保存失败，请重试" } }
}

export async function findChats(token: string): Promise<{ chats: { id: string; name: string }[]; message: string }> {
  await requireUser()
  try {
    const secret = String(token).trim()
    if (!/^\d{5,20}:[\w-]{20,}$/.test(secret)) return { chats: [], message: "请先填写完整的机器人令牌" }
    const chats = await recentChats(secret)
    return { chats, message: chats.length ? "" : "还没有找到会话。请先在 Telegram 里给机器人发一条消息，再点一次" }
  } catch (error) { return { chats: [], message: reason(error) } }
}

async function backToNotify(work: () => Promise<string>, at = "") {
  await requireUser()
  let notice: string, failed = ""
  try { notice = await work() } catch (error) { notice = reason(error); failed = "&failed=1" }
  revalidatePath("/settings", "layout")
  redirect(`/settings/notify?notice=${encodeURIComponent(notice)}${failed}${at}`)
}
/** Answers in place, so that nothing typed on the page is lost. */
async function onNotify(work: () => Promise<string>): Promise<ChannelResult> {
  await requireUser()
  try { return { ok: true, message: await work() } } catch (error) { return { ok: false, message: reason(error) } }
  finally { refresh() }
}
export const saveNotifyRules = async (form: FormData) => onNotify(async () => { await saveRules(form); return "每天的提醒已保存" })
export const saveNotifyReports = async (form: FormData) => onNotify(async () => { await saveReports(form); return "定期报告已保存" })
/** The daily check ahead of time or again, which sends only what has not been told today. */
export const checkNow = async () => onNotify(async () => {
  const sent = () => db.notification.count({ where: { channel: { not: "站内" }, sentAt: { not: null } } }), before = await sent()
  await runDaily()
  const count = await sent() - before
  return count ? `已按保存的设置检查，发出 ${count} 条消息` : "已按保存的设置检查，没有需要发送的新提醒"
})
/** The sample message, worded as the reminders are, through one channel. */
export const sendTest = async (form: FormData) => backToNotify(async () => {
  const id = String(form.get("channel")), channel = (await activeChannels()).find(c => c.id === id)
  if (!channel) throw Error("这种通知方式还没有启用，请先完成设置")
  const { subject, text } = await testMessage()
  await deliver(channel, subject, text)
  return `测试消息已发到${id === "Telegram" ? " Telegram" : "邮箱"}，请查收`
})
export const sendReport = async (form: FormData) => backToNotify(async () => {
  const kind = String(form.get("kind"))
  if (!isReport(kind)) throw Error("没有这种报告")
  const clock = clockAt(new Date()), count = await queueReport(await reportPlan(kind), latestPeriod(kind, 1, "00:00", clock), clock.today, " " + Date.now())
  if (!count) throw Error("选择的通知方式还没有启用，请先设置 Telegram 或邮件")
  await deliverBatches()
  return kind + "已发送，请查收"
})

export const settleMessage = async (form: FormData) => backToNotify(async () => {
  const arrived = form.get("arrived") === "1"
  await settleUnsure(String(form.get("id")), arrived)
  return arrived ? "已标记为收到" : "已重新发送，请查收"
}, "#sent")

export async function readNotifications(form: FormData) {
  await requireUser()
  const ids = form.getAll("id").filter((v): v is string => typeof v === "string")
  if (ids.length) await db.notification.updateMany({ where: { id: { in: ids }, channel: "站内" }, data: { read: true } })
  redirect("/settings")
}
