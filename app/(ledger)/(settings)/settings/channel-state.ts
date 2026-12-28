import { db } from "@/lib/db"

export const zone = () => process.env.TZ || "Asia/Shanghai"
export const showTime = (time: Date) => new Intl.DateTimeFormat("zh-CN", { timeZone: zone(), dateStyle: "medium", timeStyle: "short" }).format(time)
/** What still has to go out through a channel. */
export async function waiting(channel: string) {
  const count = await db.notification.count({ where: { channel, sentAt: null } })
  return count ? `${count} 条提醒待发送，下次检查时重试` : ""
}
export const lastSent = (from: { lastSentAt: Date | null; lastError: string; lastErrorAt: Date | null }) => ({
  status: from.lastSentAt ? "上次发送成功：" + showTime(from.lastSentAt) : "",
  problem: from.lastError && `上次发送失败（${showTime(from.lastErrorAt ?? new Date())}）：${from.lastError}`,
})
