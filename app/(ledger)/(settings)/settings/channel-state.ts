import { db } from "@/lib/db"
import { WAITING } from "@/lib/notify-channels"

export const zone = () => process.env.TZ || "Asia/Shanghai"
export const showTime = (time: Date) => new Intl.DateTimeFormat("zh-CN", { timeZone: zone(), dateStyle: "medium", timeStyle: "short" }).format(time)
/** What still has to go out through a channel. */
export async function waiting(channel: string) {
  const [count, unsure] = await Promise.all([db.notification.count({ where: { channel, ...WAITING } }), db.notification.count({ where: { channel, unsureAt: { not: null } } })])
  return [count && `${count} 条消息待发送，半小时内重试`, unsure && `${unsure} 条消息无法确认是否送达，请到「通知设置」的发送记录里处理`].filter(Boolean).join("；")
}
export const lastSent = (from: { lastSentAt: Date | null; lastError: string; lastErrorAt: Date | null }) => ({
  status: from.lastSentAt ? "上次发送成功：" + showTime(from.lastSentAt) : "",
  problem: from.lastError && `上次发送失败（${showTime(from.lastErrorAt ?? new Date())}）：${from.lastError}`,
})
