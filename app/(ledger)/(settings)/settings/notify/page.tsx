import { Fragment } from "react"
import Link from "next/link"
import { DataTable } from "@/components/data-table"
import { Drawer } from "@/components/drawer"
import { PageHead } from "@/components/page"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { requireUser } from "@/lib/auth"
import { db } from "@/lib/db"
import { activeChannels } from "@/lib/notify-channels"
import { reportPlan, writeReport } from "@/lib/notify-reports"
import { clockAt, isReport, latestPeriod, OVERDUE, PARTS, readCheck, readReports, readRules, REPORTS, type ReportKind, TOPICS } from "@/lib/notify-settings"
import { SUMMARY } from "@/lib/reminders"
import { checkNow, saveNotifyReports, saveNotifyRules, sendReport, sendTest, settleMessage } from "../actions"
import { showTime, zone } from "../channel-state"
import { NotifyForm } from "../notify-form"

const HEADERS = ["事项", "提前几天", "逾期后", "Telegram", "邮件"], WEEK = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"]
const DAY_LABEL: Partial<Record<ReportKind, string>> = { 周报: "每周", 月报: "每月", 季报: "每季第一个月", 年报: "每年 1 月" }

export default async function NotifyPage({ searchParams }: { searchParams: Promise<{ notice?: string; failed?: string; preview?: string }> }) {
  await requireUser()
  const { notice, failed, preview } = await searchParams, clock = clockAt(new Date())
  const [check, rules, reports, active, sent] = await Promise.all([readCheck(), readRules(), readReports(), activeChannels(),
    db.notification.findMany({ where: { channel: { not: "站内" } }, orderBy: [{ dueDate: "desc" }, { sentAt: "desc" }, { itemId: "desc" }], take: 200 })])
  const shown = preview && isReport(preview) ? await reportPlan(preview) : null
  const text = shown && await writeReport(shown.kind, shown.parts, latestPeriod(shown.kind, 1, "00:00", clock), clock.today)
  return <><PageHead title="通知设置" description="选择哪些事项发到 Telegram 和邮件、提前几天，以及定期发送的报告。站内通知始终保留全部提醒。"/>
    {notice && <p className={"notice" + (failed ? " error" : "")} role={failed ? "alert" : "status"}>{notice}</p>}

    <section className="panel" id="channels"><h2>发送方式</h2><ul className="bots">{(["Telegram", "邮件"] as const).map(id => { const channel = active.find(c => c.id === id), page = id === "Telegram" ? "/settings/telegram" : "/settings/mail"; return <li key={id}>
      <div className="bot"><strong>{id}</strong><span className={"badge" + (channel ? " good" : "")}>{channel ? "已启用" : "未启用"}</span>
        <small>{!channel ? `下面勾选的${id}会在启用后生效` : channel.id === "Telegram" ? `由 ${channel.bot.name || "默认机器人"} 发送到 ${channel.bot.chat || "会话 " + channel.bot.chatId}` : "发送到 " + channel.config.to.join("、")}</small></div>
      <div className="channel-foot">{channel && <form action={sendTest}><input type="hidden" name="channel" value={id}/><button className="secondary">发送测试消息</button></form>}<Link href={page} aria-label={(channel ? "修改" : "去设置") + id}>{channel ? "修改" : "去设置"}</Link></div></li> })}</ul>
      <p className="muted">测试消息使用当前的通知模板和示例数据，不影响正式提醒。</p></section>

    <section className="panel flush" id="daily"><NotifyForm save={saveNotifyRules} check={checkNow} padded foot={<Link href="/settings/template">修改消息写法</Link>}><Fragment key={JSON.stringify([rules, check.time])}>
      <div className="panel-pad"><h2>每天的提醒</h2><p className="muted">每天检查一次，把当天要提醒的事项合成一条消息。当天没有事项时不发送。新加的事项如果错过了提前提醒的日子，会在下一次检查时补上。</p>
        <div className="grid"><label>检查和发送时间<input type="time" name="time" required defaultValue={check.time}/><small>时区 {zone()}。{check.checkedOn === clock.today ? "今天已检查过，新时间从明天开始。" : "今天还没有检查。"}</small></label></div></div>
      <Table className="stack rules"><TableHeader><TableRow>{HEADERS.map((h, i) => <TableHead key={h} className={i > 2 ? "tick" : undefined}>{h}</TableHead>)}</TableRow></TableHeader>
        {[...new Set(TOPICS.map(t => t.group))].map(group => <TableBody key={group}><TableRow className="group-row"><TableCell colSpan={HEADERS.length}><div><strong>{group}</strong></div></TableCell></TableRow>
          {TOPICS.filter(t => t.group === group).map(({ id, hint, ends, undated }) => { const rule = rules[id]; return <TableRow key={id}>
            <TableCell data-label="事项"><div>{id}{hint && <small>{hint}</small>}</div></TableCell>
            <TableCell data-label="提前几天"><div>{undated ? <span className="muted">发现时提醒</span> : <input name={"days:" + id} aria-label={id + "提前几天"} defaultValue={rule.days} maxLength={60} pattern="[0-9 ,，、]*" title="用逗号分隔的天数，例如 60,30,7,1" placeholder="按各项自己的设置"/>}</div></TableCell>
            <TableCell data-label="逾期后"><div>{ends ? <span className="muted">—</span> : <select name={"overdue:" + id} aria-label={id + "逾期后"} defaultValue={rule.overdue}>{OVERDUE.map(o => <option key={o}>{o}</option>)}</select>}</div></TableCell>
            <TableCell className="tick" data-label="Telegram"><div><input type="checkbox" name={"telegram:" + id} aria-label={id + "发到 Telegram"} defaultChecked={rule.telegram}/></div></TableCell>
            <TableCell className="tick" data-label="邮件"><div><input type="checkbox" name={"mail:" + id} aria-label={id + "发到邮件"} defaultChecked={rule.mail}/></div></TableCell></TableRow> })}</TableBody>)}</Table>
      <div className="panel-pad"><p className="muted">提前几天留空时，用每条事项自己填的天数；填写后（例如 60,30,7,1）这一类全部改用这里的。到期当天总会提醒。每周指逾期第 1、8、15 天等。</p></div>
    </Fragment></NotifyForm></section>

    <section className="panel" id="reports"><h2>定期报告</h2><p className="muted">按设定的时间汇总上一期的情况，与每天的提醒分开发送。报告包含收支金额，会发到所选的 Telegram 会话和邮箱。</p>
      <NotifyForm save={saveNotifyReports}><Fragment key={JSON.stringify(reports)}>{reports.map(r => <fieldset key={r.kind} className="report"><div className="report-head">
        <label><input type="checkbox" className="report-on" name={"on:" + r.kind} defaultChecked={r.enabled}/>{r.kind}</label><span className="muted">{REPORTS[r.kind].covers}</span>
        <Link href={"/settings/notify?preview=" + encodeURIComponent(r.kind)} scroll={false} aria-label={"预览" + r.kind}>预览</Link></div>
        <div className="report-body"><div className="grid">
          {r.kind !== "日报" && <label>{DAY_LABEL[r.kind]}<select name={"day:" + r.kind} defaultValue={r.day}>{r.kind === "周报" ? WEEK.map((name, i) => <option key={name} value={i + 1}>{name}</option>) : Array.from({ length: 28 }, (_, i) => <option key={i} value={i + 1}>{i + 1} 日</option>)}</select></label>}
          <label>{r.kind === "日报" ? "每天" : "时间"}<input type="time" name={"time:" + r.kind} required defaultValue={r.time}/></label></div>
          <div className="checks" role="group" aria-label={r.kind + "发到"}><span className="muted">发到</span><label><input type="checkbox" name={"telegram:" + r.kind} defaultChecked={r.telegram}/>Telegram</label><label><input type="checkbox" name={"mail:" + r.kind} defaultChecked={r.mail}/>邮件</label></div>
          <div className="checks" role="group" aria-label={r.kind + "内容"}><span className="muted">内容</span>{Object.entries(PARTS).map(([part, about]) => <label key={part} title={about}><input type="checkbox" name={"parts:" + r.kind} value={part} defaultChecked={r.parts.some(p => p === part)}/>{part}</label>)}</div></div></fieldset>)}</Fragment></NotifyForm></section>

    <section className="panel flush" id="sent"><div className="panel-pad"><h2>发送记录</h2><p className="muted">最近发到 Telegram 和邮件的 200 条消息，点开可以看内容。</p></div>
      <DataTable unit="条" headers={["日期", "消息", "方式", "状态"]} empty="还没有发送过。" rows={sent.map(n => [n.dueDate, <details key="text"><summary>{n.itemType === SUMMARY ? "每天的提醒" : n.itemType}</summary><p className="sent-text">{n.message}</p></details>, n.channel,
        n.sentAt ? <span key="state"><span className="badge good">已发送</span><small>{showTime(n.sentAt)}</small></span>
          : n.unsureAt ? <span key="state"><span className="badge bad">无法确认</span><small>{showTime(n.unsureAt)} 发出后没有收到回应，不会自动重发。请先查看是否已收到。</small>
            <form action={settleMessage} className="row-actions"><input type="hidden" name="id" value={n.id}/><button className="link" name="arrived" value="1">已收到</button><button className="link" name="arrived" value="0">没收到，重发</button></form></span>
          : <span key="state"><span className="badge warn">待发送</span><small>半小时内重试</small></span>])}/></section>

    {shown && text && <Drawer key={shown.kind} wide title={shown.kind + "预览"} description="按已保存的内容选项和现在的数据生成" closeHref="/settings/notify">
      <div className="template-preview"><p>{text.message}</p></div>
      <form action={sendReport} style={{ marginTop: 16 }}><input type="hidden" name="kind" value={shown.kind}/><button>现在发送一份</button></form></Drawer>}
  </>
}
