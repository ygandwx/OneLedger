import Link from "next/link";
import { ArchiveOrDelete, BusinessForm, Facts } from "@/components/business";
import { CurrencyOptions } from "@/components/currency-options";
import { DataTable } from "@/components/data-table";
import { Drawer } from "@/components/drawer";
import { Notes } from "@/components/notes";
import { NotesField } from "@/components/notes-field";
import { FilterForm } from "@/components/filter-form";
import { PageHead } from "@/components/page";
import { requireUser } from "@/lib/auth";
import { todayLocal } from "@/lib/calendar";
import { db } from "@/lib/db";
import { formatMoney, fromMinor } from "@/lib/money";
import { daysBetween, dueLabel } from "@/lib/recurrence-dates";

type Query = { open?: string; edit?: string; owner?: string; archived?: string; notice?: string };

export default async function Domains({ searchParams }: { searchParams: Promise<Query> }) {
  await requireUser();
  const query = await searchParams, today = todayLocal(), archived = query.archived === "1", id = query.edit && query.edit !== "new" ? query.edit : query.open;
  const [domains, entities, record] = await Promise.all([
    db.domain.findMany({ where: { archived }, include: { entity: true, certificates: { orderBy: { host: "asc" } } }, orderBy: [{ expiresOn: { sort: "asc", nulls: "last" } }, { name: "asc" }] }),
    db.entity.findMany({ orderBy: [{ type: "asc" }, { name: "asc" }] }),
    id ? db.domain.findUnique({ where: { id }, include: { entity: true, certificates: { orderBy: { host: "asc" } } } }) : null,
  ]);
  const holders = new Set(domains.map(d => d.entityId)), owner = entities.find(e => e.id === query.owner)?.id ?? "";
  const at = (changes: Record<string, string> = {}) => "/domains?" + new URLSearchParams({ ...(owner && { owner }), ...(archived && { archived: "1" }), ...changes });
  const time = new Intl.DateTimeFormat("zh-CN", { timeZone: process.env.TZ || "Asia/Shanghai", dateStyle: "medium", timeStyle: "short" });
  const expiry = (date: string | null, warn: number) => { if (!date) return <span className="muted">未知</span>; const days = daysBetween(today, date); return <span style={{ whiteSpace: "nowrap" }}>{date} {days <= warn && <span className={"badge " + (days < 0 ? "bad" : "warn")}>{dueLabel(days)}</span>}</span>; };
  const price = (d: { renewalPrice: bigint | null; renewalCurrency: string | null }) => d.renewalPrice === null || !d.renewalCurrency ? "" : formatMoney(d.renewalPrice, d.renewalCurrency) + " " + d.renewalCurrency;
  const editing = query.edit === "new" || (query.edit && record), hosts = record?.certificates.map(c => c.host + (c.port === 443 ? "" : ":" + c.port)).join("\n");
  return <><PageHead title="域名与证书" description="各主体的域名和网站证书，每天自动查询到期日，到期前提醒。"><Link className="btn" href={at({ edit: "new" })} scroll={false}>添加域名</Link></PageHead>
    {query.notice && <p className="notice" role="status">{query.notice}</p>}
    <div className="toolbar"><FilterForm className="actions">{archived && <input type="hidden" name="archived" value="1"/>}
      <select name="owner" aria-label="所属主体" defaultValue={owner} style={{ width: 190 }}><option value="">全部主体</option>{entities.filter(e => holders.has(e.id) || e.id === owner).map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</select></FilterForm>
      <Link href={archived ? "/domains" : "/domains?archived=1"}>{archived ? "返回使用中" : "查看已归档"}</Link></div>
    <section className="panel flush"><DataTable headers={["域名", "所属主体", "注册商", "域名到期", "续费价格", "证书", "操作"]} fit={[1]} empty={archived ? "没有已归档的域名。" : "还没有域名。添加后会自动查询域名和证书的到期日。"} rows={domains.filter(d => !owner || d.entityId === owner).map(d => { const worst = d.certificates.find(c => c.problem) ?? [...d.certificates].sort((a, b) => (a.expiresOn ?? "").localeCompare(b.expiresOn ?? ""))[0]; return [
      <Link key="name" href={at({ open: d.id })} scroll={false}><strong style={{ whiteSpace: "nowrap" }}>{d.name}</strong></Link>, d.entity.name, <span key="registrar">{d.registrar || "—"}{d.loginAccount && <small>{d.loginAccount}</small>}</span>, <span key="expiry">{expiry(d.expiresOn, 30)}{!d.expiresOn && d.problem && <small>{d.problem}</small>}</span>, <span key="price" style={{ whiteSpace: "nowrap" }}>{price(d) || "—"}</span>,
      worst ? <span key="cert">{worst.problem ? <span className="badge bad">{worst.problem}</span> : expiry(worst.expiresOn, 14)}<small>{d.certificates.length > 1 ? `共 ${d.certificates.length} 个网址，${worst.host}` : worst.host}</small></span> : "—",
      <span key="actions" className="row-actions"><Link href={at({ edit: d.id })} scroll={false}>编辑</Link></span>]; })}/></section>
    {id && !record && <Drawer title="找不到这个域名" closeHref={at()}><p>记录可能已被删除，请返回列表核对。</p></Drawer>}
    {editing && <Drawer key={"edit" + query.edit} title={record ? "编辑域名" : "添加域名"} description={record?.name} closeHref={at()}>
      <section><BusinessForm kind="domain" op="save" id={record?.id} submitLabel="保存并查询" cancelHref={at()}><div className="grid">
        <label><span className="required">域名</span><input name="name" required maxLength={253} defaultValue={record?.name} placeholder="example.com" autoComplete="off"/><small>填写主域名，不带 www。</small></label>
        <label><span className="required">所属主体</span><select name="entityId" required defaultValue={record?.entityId ?? owner}><option value="" disabled>请选择</option>{entities.filter(e => !e.archived || e.id === record?.entityId).map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
        <label className="wide">要检查证书的网址<textarea name="hosts" maxLength={5000} defaultValue={hosts} placeholder={"example.com\nwww.example.com"}/><small>每行一个，端口不是 443 时写成 host:8443。没有网站可以留空。</small></label>
        <label>域名到期日<input type="date" name="expiresOn" defaultValue={record?.expiresOn ?? ""}/><small>留空会自动查询。查不到时可手动填写。</small></label>
        <label>注册商<input name="registrar" maxLength={200} defaultValue={record?.registrar}/><small>留空会自动查询。</small></label>
        <label>登录账号<input name="loginAccount" maxLength={200} defaultValue={record?.loginAccount} autoComplete="off"/><small>注册商的登录名或邮箱，请勿填写密码。</small></label>
        <label>Cloudflare 账号<input name="cloudflareAccount" maxLength={200} defaultValue={record?.cloudflareAccount} autoComplete="off"/></label>
        <label>续费价格<input name="renewalPrice" inputMode="decimal" defaultValue={record?.renewalPrice != null && record.renewalCurrency ? fromMinor(record.renewalPrice, record.renewalCurrency) : ""}/></label>
        <label>币种<select name="renewalCurrency" defaultValue={record?.renewalCurrency ?? "USD"}><CurrencyOptions/></select></label>
        <label>提前几天提醒<input name="reminderDays" defaultValue={record?.reminderDays ?? "30,7,1"}/></label>
        <NotesField initial={record?.notes}/></div>
        <p className="muted">查询时会把域名发送给对应的域名注册局，并连接所填网址读取证书。</p></BusinessForm></section>
      {record && <ArchiveOrDelete kind="domain" id={record.id} name={record.name} archived={record.archived} note="不再使用时可以归档，归档后不再查询和提醒。"/>}
    </Drawer>}
    {query.open && !editing && record && <Drawer key={"open" + record.id} wide title={record.name} description={record.entity.name} closeHref={at()}>
      <section><Facts items={[["域名到期", expiry(record.expiresOn, 30)], ["注册商", record.registrar], ["续费价格", price(record)], ["登录账号", record.loginAccount], ["Cloudflare 账号", record.cloudflareAccount], ["提前提醒", record.reminderDays + " 天"], ["上次查询", record.checkedAt && time.format(record.checkedAt)], ["备注", record.notes && <Notes>{record.notes}</Notes>]]}/>
        {record.problem && <p className="notice warning">{record.problem}</p>}
        <p className="row-actions"><Link href={at({ edit: record.id })} scroll={false}>编辑域名</Link></p>{!record.archived && <BusinessForm kind="domain" op="check" id={record.id} submitLabel="立即查询" inline/>}</section>
      <section><h3>网站证书</h3><DataTable headers={["网址", "到期日", "签发机构", "状态"]} empty="没有填写要检查的网址。" rows={record.certificates.map(c => [
        c.host + (c.port === 443 ? "" : ":" + c.port), expiry(c.expiresOn, 14), c.issuer || "—", <span key="state" className={"badge " + (c.problem ? "bad" : c.checkedAt ? "good" : "")}>{c.problem || (c.checkedAt ? "正常" : "未查询")}</span>])}/>
        <p className="muted">证书在到期前 14、7、3、1 天提醒。自动续签的证书通常提前约 30 天更新，收到提醒说明没有续上。</p></section>
    </Drawer>}
  </>;
}
