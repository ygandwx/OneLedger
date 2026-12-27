import Link from "next/link";
import { BusinessForm } from "@/components/business";
import { DataTable } from "@/components/data-table";
import { Drawer } from "@/components/drawer";
import { PageHead } from "@/components/page";
import { requireUser } from "@/lib/auth";
import { addDays, todayLocal } from "@/lib/calendar";
import { filingNote, filings } from "@/lib/compliance";
import { db } from "@/lib/db";
import { registeredIn } from "@/lib/jurisdictions";
import { daysBetween, dueLabel, ITEM_TYPES } from "@/lib/recurrence-dates";
import { ENDED_STATUSES } from "@/lib/recurring-lifecycle";

type Query = { open?: string; notice?: string };

export default async function Compliance({ searchParams }: { searchParams: Promise<Query> }) {
  await requireUser();
  const query = await searchParams, today = todayLocal();
  const companies = await db.entity.findMany({ where: { type: "公司", archived: false }, orderBy: { name: "asc" }, include: { profile: true, complianceSkips: true,
    recurringItems: { where: { status: { notIn: ENDED_STATUSES }, type: { in: ITEM_TYPES.filter(t => t !== "订阅" && t !== "其他") } }, orderBy: { nextDue: "asc" } } } });
  const reviewed = companies.map(company => {
    const list = company.profile?.jurisdiction ? filings(company.profile, today) : [];
    const kept = new Set(company.recurringItems.map(i => i.complianceKey)), skipped = new Set(company.complianceSkips.map(s => s.key));
    return { company, list, kept, skipped, left: list.filter(f => !kept.has(f.key) && !skipped.has(f.key)) };
  });
  const calendar = companies.flatMap(c => c.recurringItems.map(item => ({ ...item, company: c.name }))).filter(i => i.nextDue <= addDays(today, 366)).sort((a, b) => a.nextDue.localeCompare(b.nextDue));
  const opened = reviewed.find(r => r.company.id === query.open);
  return <><PageHead title="合规日历" description="按注册地列出各公司的年审、报税和代理续费，核对后加入提醒。"/>
    {query.notice && <p className="notice" role="status">{query.notice}</p>}
    <section className="panel flush"><h2>未来一年 <small>{calendar.length} 项</small></h2><DataTable headers={["到期日", "事项", "公司", "类型", "操作"]} empty="还没有加入提醒的事项，请在下面逐家核对。" rows={calendar.map(i => { const days = daysBetween(today, i.nextDue); return [
      <span key="due">{i.nextDue}{days <= 30 ? <><br/><span className={"badge " + (days < 0 ? "bad" : "warn")}>{dueLabel(days)}</span></> : <small>{dueLabel(days)}</small>}</span>, <span key="title">{i.title}{i.status !== "有效" && <small>{i.status}</small>}</span>, i.company, i.type,
      <span key="actions" className="row-actions"><Link href={"/recurring?edit=" + i.id}>修改</Link></span>]; })}/></section>
    <section className="panel flush"><h2>各公司待核对</h2><DataTable headers={["公司", "注册地", "已加入", "待核对", "操作"]} empty="还没有公司。" rows={reviewed.map(({ company, list, kept, left }) => [
      company.name, registeredIn(company.profile) || "—", `${list.filter(f => kept.has(f.key)).length} 项`, left.length ? <span key="left" className="badge warn">{left.length} 项</span> : list.length ? "已核对" : "—",
      list.length ? <Link key="open" href={"/compliance?open=" + company.id} scroll={false}>{left.length ? "核对" : "查看"}</Link> : <Link key="profile" href={"/companies?" + new URLSearchParams({ entityId: company.id, edit: "1" })}>填写注册地</Link>])}/>
      <p className="muted" style={{ paddingTop: 12 }}>建议事项根据注册地、成立日期和财年结束日推算，只作核对用，不是法律或税务意见。规则会变化，请以官方通知、注册代理或会计的意见为准。</p></section>
    {opened && <Drawer key={opened.company.id} wide title={opened.company.name} description={registeredIn(opened.company.profile)} closeHref="/compliance"><section>
      {filingNote(opened.company.profile!) && <p className="notice">{filingNote(opened.company.profile!)}</p>}
      {opened.company.recurringItems.some(i => !i.complianceKey) && <p className="notice">已有的周期事项：{opened.company.recurringItems.filter(i => !i.complianceKey).map(i => `${i.title}（${i.nextDue}）`).join("、")}。请留意不要重复添加。</p>}
      <BusinessForm kind="compliance" op="review" id={opened.company.id} submitLabel="保存核对结果" cancelHref="/compliance"><ul className="filings">{opened.list.map(f => { const item = opened.company.recurringItems.find(i => i.complianceKey === f.key); return <li key={f.key}>
        <div><strong>{f.title}</strong>{f.optional && !item && <span className="badge">视情况</span>}<p>{f.note}{f.source && <> <a href={f.source} target="_blank" rel="noreferrer">官方说明</a></>}</p>
          {!item && f.needs && <p>缺少{f.needs}，<Link href={"/companies?" + new URLSearchParams({ entityId: opened.company.id, edit: "1" })}>补充档案</Link>后可自动推算，也可以直接填写日期。</p>}</div>
        {item ? <p><span className="badge good">已加入提醒</span> {item.nextDue}，{item.frequency} <Link href={"/recurring?edit=" + item.id}>修改</Link></p> : <div className="grid">
          <label>处理<select name={"choice:" + f.key} defaultValue={opened.skipped.has(f.key) ? "skip" : !f.optional && f.due ? "add" : "later"}><option value="add">加入提醒</option><option value="later">暂不处理</option><option value="skip">不需要</option></select></label>
          <label>下次到期日<input type="date" name={"due:" + f.key} min={today} defaultValue={f.due ?? ""}/><small>{f.frequency}一次，提前 {f.reminderDays ?? "30,7,1"} 天提醒</small></label></div>}</li>; })}</ul></BusinessForm></section></Drawer>}
  </>;
}
