import { db } from "@/lib/db"
import { requireUser } from "@/lib/auth"
import { readMail, type MailChannel } from "@/lib/notify-channels"
import { nameBots, readTelegram } from "@/lib/telegram-bots"
import { addDays } from "@/lib/calendar"
import { DataTable } from "@/components/data-table"
import { readTemplate } from "@/lib/notify-template-store"
import { PageHead } from "@/components/page"
import { TotpField } from "@/components/totp-field"
import { readNotifications } from "./actions"
import { offsiteProblem, readOffsite } from "@/lib/offsite"
import { OffsiteForm } from "./offsite-form"
import { TemplateForm } from "./template-form"
import { MailForm } from "./mail-form"
import { RATE_STEPS, rateSchedule, readRateSettings } from "@/lib/rate-schedule"
import { updateRateSettings } from "./actions"
import { TelegramPanel } from "./telegram-panel"
import { changePassword } from "./password-action"

const passwordMessages = new Map([
  ["changed", "密码已修改。其他设备的登录已退出。"],
  ["length", "新密码须为 12 至 200 个字符。"],
  ["mismatch", "两次输入的新密码不一致。"],
  ["invalid", "请核对当前密码和验证器中的六位动态验证码。"],
  ["used", "这组验证码已使用。请等验证器显示下一组数字。"],
  ["limit", "尝试过于频繁，请在 15 分钟后重试。"],
  ["stale", "登录状态或验证码已变化，请刷新页面并使用最新验证码重试。"],
])

function mailFields({ config }: MailChannel) {
  return { host: config.host ?? "", port: String(config.port ?? 465), security: config.security ?? "ssl", username: config.username ?? "", from: config.from === config.username ? "" : config.from ?? "", to: (config.to ?? []).join(", ") }
}

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ notice?: string; password?: string }> }) {
  await requireUser()
  const { notice, password } = await searchParams
  const passwordMessage = passwordMessages.get(password ?? "")
  const notices = await db.notification.findMany({ where: { channel: "站内" }, orderBy: [{ dueDate: "desc" }, { itemType: "asc" }] })
  const [telegram, mail] = await Promise.all([readTelegram(), readMail()])
  const zone = process.env.TZ || "Asia/Shanghai"
  const schedule = process.env.REMINDER_CRON || "0 9 * * *"
  const daily = /^(\d{1,2}) (\d{1,2}) \* \* \*$/.exec(schedule.trim())
  const at = new Intl.DateTimeFormat("zh-CN", { timeZone: zone, dateStyle: "medium", timeStyle: "short" })
  const waiting = async (channel: string) => {
    const count = await db.notification.count({ where: { channel, sentAt: null } })
    return count ? `${count} 条提醒待发送，下次检查时重试` : ""
  }
  const state = (from: { lastSentAt: Date | null; lastError: string; lastErrorAt: Date | null }) => ({
    status: from.lastSentAt ? "上次发送成功：" + at.format(from.lastSentAt) : "",
    problem: from.lastError && `上次发送失败（${at.format(from.lastErrorAt ?? new Date())}）：${from.lastError}`,
  })
  const [bots, telegramWaiting, mailWaiting, template] = await Promise.all([nameBots(telegram.bots), waiting("Telegram"), waiting("邮件"), readTemplate()])
  const mailState = state(mail), rates = await readRateSettings()
  const offsite = await readOffsite()
  const offsiteFields = { kind: offsite?.kind ?? "S3", endpoint: "", region: "", bucket: "", prefix: "", keyId: "", url: "", username: "", ...(offsite ? JSON.parse(offsite.config) : {}) }
  const offsiteStatus = offsite?.lastAt ? `上次成功：${at.format(offsite.lastAt)}，${(Number(offsite.lastSize) / 1048576).toFixed(1)} MB` : offsite ? "还没有上传过" : ""
  const days = new Map<string, typeof notices>()
  for (const n of notices) {
    const day = addDays(n.dueDate, -n.daysBefore)
    const group = days.get(day)
    if (group) group.push(n)
    else days.set(day, [n])
  }
  return <><PageHead title="设置与通知"/>{notice && <p className="notice" role="status">{notice}</p>}
    <section className="panel flush" id="notices"><h2>站内通知</h2><DataTable headers={["提醒日期", "到期事项", "状态"]} rows={[...days.entries()].sort((a,b) => b[0].localeCompare(a[0])).map(([day,list]) => [
      day, <ul key="events">{list.map(n => <li key={n.id}>{n.message}</li>)}</ul>,
      list.every(n => n.read) ? "已读" : <form key="read" action={readNotifications}>{list.filter(n => !n.read).map(n => <input key={n.id} type="hidden" name="id" value={n.id}/>)}<button className="secondary">标为已读</button></form>,
    ])}/></section>
    <section className="panel" id="reminders"><h2>提醒时间</h2><p>时区 {zone} · {daily ? `每天 ${daily[2].padStart(2, "0")}:${daily[1].padStart(2, "0")}` : <>提醒计划 <code>{schedule}</code></>}</p>
      <p className="muted">有到期事项时，每个启用的通知方式每天收到一条汇总。站内通知始终保留。</p></section>
    {/* The tokens and the password stay on the server. */}
    <TelegramPanel enabled={telegram.enabled} fromEnv={telegram.fromEnv} defaultId={telegram.defaultId} waiting={telegramWaiting}
      bots={bots.map(bot => ({ id: bot.id, name: bot.name, username: bot.username, chat: bot.chat, chatId: bot.chatId, ...state(bot) }))}/>
    <MailForm mail={mailFields(mail)} enabled={mail.enabled} hasSecret={Boolean(mail.secret)} problem={mailState.problem} status={[mailState.status, mailWaiting].filter(Boolean).join(" · ")}/>
    <TemplateForm initial={template}/>
    <OffsiteForm fields={offsiteFields} enabled={offsite?.enabled ?? false} saved={Boolean(offsite)} status={offsiteStatus} problem={offsiteProblem(offsite)}/>
    <section className="panel" id="rates"><h2>汇率自动更新</h2>
      <p className="muted">当前：{rateSchedule(rates)}{rates.lastAt && ` · 上次成功：${at.format(rates.lastAt)}`}</p>
      {rates.on && rates.lastError && <p className="notice" role="alert">{rates.lastError}，半小时后重试。</p>}
      <form action={updateRateSettings}>
        <label className="check"><input type="checkbox" name="on" defaultChecked={rates.on}/>自动更新汇率</label>
        <div className="grid" style={{ margin: "12px 0" }}>
          <label>更新频率<select name="every" defaultValue={String(rates.every)}>{Object.entries(RATE_STEPS).reverse().map(([hours, name]) => <option key={hours} value={hours}>{name}</option>)}</select></label>
          <label>更新时间<input type="time" name="time" required defaultValue={rates.time}/><small>时区 {zone}。一天更新多次时，从这个时间起算。</small></label>
        </div>
        <label className="check"><input type="checkbox" name="coins" defaultChecked={rates.coins}/>包含虚拟货币（USDT、USDC、XMR）</label>
        <p className="muted">每个日期保留一条报价，当天的虚拟货币为最新价，次日更新为收盘价。手动录入的报价不会被覆盖。</p>
        <button>保存</button>
      </form>
    </section>
    <section className="panel" id="password"><h2>修改密码</h2>
      <form action={changePassword}>
        <div className="grid">
          <label>当前密码<input type="password" name="currentPassword" autoComplete="current-password" required maxLength={200}/></label>
          <label>新密码（12 至 200 个字符）<input type="password" name="newPassword" autoComplete="new-password" required minLength={12} maxLength={200}/></label>
          <label>确认新密码<input type="password" name="confirmPassword" autoComplete="new-password" required minLength={12} maxLength={200}/></label>
          <TotpField />
        </div>
        <p className="muted">请使用新一组验证码。保存后，其他设备需要用新密码重新登录。</p>
        {passwordMessage && <p role={password === "changed" ? "status" : "alert"}>{passwordMessage}</p>}
        <button>保存新密码</button>
      </form>
    </section>
  </>
}
