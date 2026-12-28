import Link from "next/link";
import { BusinessForm } from "@/components/business";
import { DataTable } from "@/components/data-table";
import { Drawer } from "@/components/drawer";
import { FilterForm } from "@/components/filter-form";
import { PageHead, Tabs } from "@/components/page";
import { requireUser } from "@/lib/auth";
import { todayLocal } from "@/lib/calendar";
import { filingNote, filings } from "@/lib/compliance";
import { db } from "@/lib/db";
import { registeredIn } from "@/lib/jurisdictions";
import { ITEM_SORTS, readSort, sortItems } from "@/lib/item-sorts";
import { COMPANY_TYPES } from "@/lib/recurrence-dates";
import { ENDED_STATUSES } from "@/lib/recurring-lifecycle";
import { scheduleView } from "@/lib/term-view";
import { ItemDrawers, toItemPage, type ItemQuery } from "../recurring/item-drawers";
import { isEnded, isWaiting, ItemTable, listed } from "../recurring/item-table";

type Query = ItemQuery & { review?: string; owner?: string; type?: string; sort?: string };

export default async function Compliance({ searchParams }: { searchParams: Promise<Query> }) {
  await requireUser();
  const query = await searchParams, today = todayLocal(), text = (value: unknown) => typeof value === "string" ? value : "";
  await toItemPage(query, "/compliance");
  const [items, companies] = await Promise.all([
    db.recurringItem.findMany({ where: { type: { in: [...COMPANY_TYPES] } }, include: listed, orderBy: [{ nextDue: "asc" }, { title: "asc" }] }),
    db.entity.findMany({ where: { type: "公司", archived: false }, orderBy: { name: "asc" }, include: { profile: true, complianceSkips: true } })]);
  const reviewed = companies.map(company => {
    const list = company.profile?.jurisdiction ? filings(company.profile, today) : [], recurringItems = items.filter(i => i.entityId === company.id && !ENDED_STATUSES.includes(i.status));
    const kept = new Set(recurringItems.map(i => i.complianceKey)), skipped = new Set(company.complianceSkips.map(s => s.key));
    return { company: { ...company, recurringItems }, list, kept, skipped, left: list.filter(f => !kept.has(f.key) && !skipped.has(f.key)) };
  });
  const checked = reviewed.find(r => r.company.id === query.review);
  const opened = text(query.open) && !query.edit && !query.new && !query.manage ? await scheduleView(db, "item", text(query.open), today) : null;
  const ended = query.ended === "1" || Boolean(opened && [...ENDED_STATUSES, "已结束"].includes(opened.status)), owner = text(query.owner), type = text(query.type), sort = readSort(query.sort);
  const owners = [...new Map(items.map(i => [i.entityId, i.entity.name]))].sort((a, b) => a[1].localeCompare(b[1], "zh"));
  const todo = query.todo === "1" && !ended, matching = items.filter(i => (!owner || i.entityId === owner) && (!type || i.type === type)), waiting = matching.filter(i => isWaiting(i, today));
  const shown = sortItems(todo ? waiting : matching.filter(i => isEnded(i) === ended), sort, i => ({ due: i.nextDue, owner: i.entity.name, title: i.title, type: i.type }));
  const at = (tab = "") => { const next = new URLSearchParams([["owner", owner], ["type", type], ["sort", sort === "due" ? "" : sort], ["ended", tab === "ended" ? "1" : ""], ["todo", tab === "todo" ? "1" : ""]].filter(([, v]) => v)).toString(); return "/compliance" + (next && "?" + next); };
  const here = at(ended ? "ended" : todo ? "todo" : ""), keep = here.replace("/compliance", "").replace("?", "&");
  return <><PageHead title="合规日历" description={<>各公司的年审、报税、代理和地址续费都在这里登记和提醒。商业上的定期收支在<Link href="/recurring">周期事项</Link>。</>}><Link className="btn" href="/compliance?new=1" scroll={false}>添加合规事项</Link></PageHead>
    {query.notice && !opened && <p className="notice" role="status">{query.notice}</p>}
    <ItemDrawers q={query} page="/compliance" opened={opened} closeHref={here} today={today}/>
    <Tabs label="合规日历" links={[{ href: at(), text: `进行中 ${matching.filter(i => !isEnded(i)).length}`, active: !ended && !todo }, { href: at("todo"), text: `待处理 ${waiting.length}`, active: todo }, { href: at("ended"), text: `已结束 ${matching.filter(isEnded).length}`, active: ended }]}/>
    <div className="toolbar"><FilterForm className="actions">{ended && <input type="hidden" name="ended" value="1"/>}{todo && <input type="hidden" name="todo" value="1"/>}
      <select name="owner" aria-label="公司" defaultValue={owner} style={{ width: 190 }}><option value="">全部公司</option>{owners.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>
      <select name="type" aria-label="类型" defaultValue={type} style={{ width: 130 }}><option value="">全部类型</option>{COMPANY_TYPES.map(t => <option key={t}>{t}</option>)}</select>
      <select name="sort" aria-label="排序" defaultValue={sort} style={{ width: 160 }}>{Object.entries(ITEM_SORTS).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></FilterForm></div>
    <section className="panel flush"><ItemTable items={shown} page="/compliance" keep={keep} today={today} soon={30} empty={owner || type ? "没有符合条件的事项" : ended ? "没有已取消或已完成的事项" : todo ? "没有逾期或漏登记支出的事项" : "还没有加入提醒的事项，请在下面逐家核对。"}/></section>
    {!ended && !todo && <section className="panel flush"><h2>各公司待核对</h2><DataTable headers={["公司", "注册地", "已加入", "待核对", "操作"]} empty="还没有公司。" rows={reviewed.map(({ company, list, kept, left }) => [
      company.name, registeredIn(company.profile) || "—", `${list.filter(f => kept.has(f.key)).length} 项`, left.length ? <span key="left" className="badge warn">{left.length} 项</span> : list.length ? "已核对" : "—",
      list.length ? <Link key="open" href={"/compliance?review=" + company.id} scroll={false}>{left.length ? "核对" : "查看"}</Link> : <Link key="profile" href={"/companies?" + new URLSearchParams({ entityId: company.id, edit: "1" })}>填写注册地</Link>])}/>
      <p className="muted" style={{ paddingTop: 12 }}>建议事项根据注册地、成立日期和财年结束日推算，只作核对用，不是法律或税务意见。规则会变化，请以官方通知、注册代理或会计的意见为准。</p></section>}
    {checked && <Drawer key={checked.company.id} wide title={checked.company.name} description={registeredIn(checked.company.profile)} closeHref="/compliance"><section>
      {filingNote(checked.company.profile!) && <p className="notice">{filingNote(checked.company.profile!)}</p>}
      {checked.company.recurringItems.some(i => !i.complianceKey) && <p className="notice">已有的事项：{checked.company.recurringItems.filter(i => !i.complianceKey).map(i => `${i.title}（${i.nextDue}）`).join("、")}。请留意不要重复添加。</p>}
      <BusinessForm kind="compliance" op="review" id={checked.company.id} submitLabel="保存核对结果" cancelHref="/compliance"><ul className="filings">{checked.list.map(f => { const item = checked.company.recurringItems.find(i => i.complianceKey === f.key); return <li key={f.key}>
        <div><strong>{f.title}</strong>{f.optional && !item && <span className="badge">视情况</span>}<p>{f.note}{f.source && <> <a href={f.source} target="_blank" rel="noreferrer">官方说明</a></>}</p>
          {!item && f.needs && <p>缺少{f.needs}，<Link href={"/companies?" + new URLSearchParams({ entityId: checked.company.id, edit: "1" })}>补充档案</Link>后可自动推算，也可以直接填写日期。</p>}</div>
        {item ? <p><span className="badge good">已加入提醒</span> {item.nextDue}，{item.frequency} <Link href={"/compliance?edit=" + item.id}>修改</Link></p> : <div className="grid">
          <label>处理<select name={"choice:" + f.key} defaultValue={checked.skipped.has(f.key) ? "skip" : !f.optional && f.due ? "add" : "later"}><option value="add">加入提醒</option><option value="later">暂不处理</option><option value="skip">不需要</option></select></label>
          <label>下次到期日<input type="date" name={"due:" + f.key} min={today} defaultValue={f.due ?? ""}/><small>{f.frequency}一次，提前 {f.reminderDays ?? "30,7,1"} 天提醒</small></label></div>}</li>; })}</ul></BusinessForm></section></Drawer>}
  </>;
}
