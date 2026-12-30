import Link from "next/link";
import { ArchiveOrDelete, BusinessForm, Facts } from "@/components/business";
import { DataTable } from "@/components/data-table";
import { Drawer } from "@/components/drawer";
import { Notes } from "@/components/notes";
import { NotesField } from "@/components/notes-field";
import { FilterForm } from "@/components/filter-form";
import { Badge, PageHead, Tabs, Words } from "@/components/page";
import { readAbuse } from "@/lib/abuse";
import { requireUser } from "@/lib/auth";
import { billState } from "@/lib/bill-terms";
import { leaseTitle } from "@/lib/business";
import { contractStatus, CUSTOMER_SORTS, type CustomerSort, leaseState, sortCustomers } from "@/lib/business-terms";
import { todayLocal } from "@/lib/calendar";
import { db } from "@/lib/db";

type Query = { open?: string; edit?: string; q?: string; company?: string; use?: string; sort?: string; archived?: string; notice?: string };
/** Stands for "no company" in the filter; a company cannot have this name because names are trimmed. */
const NO_COMPANY = " ";
const uses = { "": "全部", let: "有租用", idle: "没有租用" } as const;
const contacts = [["email", "邮箱"], ["wechat", "微信号"], ["telegram", "Telegram"], ["whatsapp", "WhatsApp"], ["phone", "电话"]] as const;

export default async function Customers({ searchParams }: { searchParams: Promise<Query> }) {
  await requireUser();
  const query = await searchParams, today = todayLocal(), archived = query.archived === "1", search = typeof query.q === "string" ? query.q.trim().slice(0, 100) : "";
  const company = typeof query.company === "string" ? query.company : "", use = query.use === "let" || query.use === "idle" ? query.use : "", sort: CustomerSort = Object.hasOwn(CUSTOMER_SORTS, query.sort ?? "") ? query.sort as CustomerSort : "name";
  const id = query.edit && query.edit !== "new" ? query.edit : query.open;
  const [matching, companies, record, abuse] = await Promise.all([
    db.customer.findMany({ where: { archived, ...(company && { company: company === NO_COMPANY ? "" : company }), ...(search && { OR: (["name", "company", "email", "phone", "wechat", "telegram", "whatsapp"] as const).map(key => ({ [key]: { contains: search } })) }) },
      include: { leases: { select: { status: true, expiresOn: true, contractState: true } }, contracts: { where: { archived: false }, select: { status: true, expiresOn: true, body: true, signedOn: true } } }, orderBy: { name: "asc" } }),
    db.customer.findMany({ where: { archived }, distinct: ["company"], select: { company: true }, orderBy: { company: "asc" } }),
    id ? db.customer.findUnique({ where: { id }, include: { whmcsClients: true, contracts: { orderBy: { createdAt: "desc" } }, bills: { orderBy: { issuedOn: "desc" } },
      leases: { include: { customer: true, uses: { include: { resource: true } } }, orderBy: [{ status: "desc" }, { expiresOn: "desc" }] } } }) : null,
    readAbuse(),
  ]);
  const base = new URLSearchParams({ ...(archived && { archived: "1" }), ...(company && { company }), ...(use && { use }), ...(sort !== "name" && { sort }), ...(search && { q: search }) });
  const at = (changes: Record<string, string> = {}, drop = "") => "/customers?" + new URLSearchParams([...[...base].filter(([key]) => key !== drop), ...Object.entries(changes)]);
  const abused = (id: string) => abuse.filter(a => a.abuser?.id === id);
  const running = (c: typeof matching[number]) => c.leases.filter(l => l.status === "租用中"), inUse = (c: typeof matching[number], name: string) => !name || (name === "let") === running(c).length > 0;
  const customers = sortCustomers(matching.filter(c => inUse(c, use)), sort), narrowed = Boolean(search || company || use);
  /** The contracts on file, or what the leases say about signing when none has been added yet. */
  const contractCell = (c: typeof matching[number]) => {
    const list = c.contracts.map(x => contractStatus(x, today)), notes = ["待签字", "已过期", "即将到期"].flatMap(s => { const n = list.filter(x => x === s).length; return n ? [`${n} 份${s}`] : []; });
    if (list.length) return <span><Link href={"/contracts?" + new URLSearchParams({ customer: c.id, ...(list.every(s => s === "已终止") && { view: "ended" }) })}>{list.length} 份</Link>{notes.length > 0 && <small>{notes.join("，")}</small>}</span>;
    const told = running(c).map(l => l.contractState), signed = told.filter(s => s === "已签").length, unsigned = told.filter(s => s === "未签").length;
    return <span>{c.archived ? "0 份" : <Link href={"/contracts?edit=new&customer=" + c.id}>添加合同</Link>}{signed + unsigned > 0 && <>{signed > 0 && <small className="nowrap">租用已签 {signed} 份</small>}{unsigned > 0 && <small className="nowrap">租用未签 {unsigned} 份</small>}</>}</span>;
  };
  const editing = query.edit === "new" || (query.edit && record);
  return <><PageHead title="用户管理" description="租用资源或签订合同的客户，以及他们的联系方式。"><Link className="btn" href={at({ edit: "new" })} scroll={false}>添加用户</Link></PageHead>
    {query.notice && <p className="notice" role="status">{query.notice}</p>}
    <Tabs label="租用情况" links={Object.entries(uses).map(([key, name]) => ({ href: at(key ? { use: key } : {}, "use"), text: `${name} ${matching.filter(c => inUse(c, key)).length}`, active: key === use }))}/>
    <div className="toolbar"><FilterForm className="actions">{archived && <input type="hidden" name="archived" value="1"/>}{use && <input type="hidden" name="use" value={use}/>}
      <select name="company" aria-label="公司" defaultValue={company} style={{ width: 190 }}><option value="">全部公司</option>{companies.filter(c => c.company).map(c => <option key={c.company} value={c.company}>{c.company}</option>)}{companies.some(c => !c.company) && <option value={NO_COMPANY}>没有填写公司</option>}</select>
      <select name="sort" aria-label="排序" defaultValue={sort} style={{ width: 160 }}>{Object.entries(CUSTOMER_SORTS).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select>
      <input type="search" name="q" aria-label="查找用户" defaultValue={search} placeholder="名称、公司或联系方式" style={{ width: 200 }}/></FilterForm>
      <Link href={archived ? "/customers" : "/customers?archived=1"}>{archived ? "返回使用中" : "查看已归档"}</Link></div>
    <section className="panel flush"><DataTable unit="位用户" headers={["用户名称", "公司", "联系方式", "租用中", "合同", "操作"]}
      empty={narrowed ? "没有符合条件的用户。" : archived ? "没有已归档的用户。" : "还没有用户。添加后即可为他登记租用和合同。"} rows={customers.map(c => [
        <Link key="name" href={at({ open: c.id })} scroll={false}><strong><Words>{c.name}</Words></strong>{abused(c.id).length > 0 && <small>滥用记录 {abused(c.id).length} 条</small>}</Link>, c.company ? <Words key="company">{c.company}</Words> : "—",
        <span key="contact">{contacts.filter(([key]) => c[key]).map(([key, label]) => <small key={key}>{label}：{c[key]}</small>)}{!contacts.some(([key]) => c[key]) && "—"}</span>,
        running(c).length ? <span key="leases"><Link href={"/leases?customer=" + c.id}>{running(c).length} 份</Link><small className="nowrap">最近到期 {running(c).map(l => l.expiresOn).sort()[0]}</small></span> : <span key="leases" className="muted">没有</span>, <span key="contracts">{contractCell(c)}</span>,
        <span key="actions" className="row-actions"><Link href={at({ edit: c.id })} scroll={false}>编辑</Link>{!c.archived && <Link href={"/leases?edit=new&customer=" + c.id}>登记租用</Link>}</span>])}/></section>
    {id && !record && <Drawer title="找不到这位用户" closeHref={at()}><p>记录可能已被删除，请返回列表核对。</p></Drawer>}
    {editing && <Drawer key={"edit" + query.edit} title={record ? "编辑用户" : "添加用户"} description={record?.name} closeHref={at()}>
      <section><BusinessForm kind="customer" op="save" id={record?.id} submitLabel={record ? "保存修改" : "添加用户"} cancelHref={at()}><div className="grid">
        <label><span className="required">用户名称</span><input name="name" required maxLength={100} defaultValue={record?.name}/></label>
        <label>公司<input name="company" maxLength={200} defaultValue={record?.company}/></label>
        {contacts.map(([key, label]) => <label key={key}>{label}<input name={key} type={key === "email" ? "email" : "text"} maxLength={key === "phone" ? 60 : 100} defaultValue={record?.[key]} placeholder={key === "telegram" ? "@用户名" : undefined}/></label>)}
        <NotesField initial={record?.notes}/></div></BusinessForm></section>
      {record && <ArchiveOrDelete kind="customer" id={record.id} name={record.name} archived={record.archived} note="不再合作时建议归档，租用和合同历史会完整保留。没有任何记录的用户可以删除。"/>}
    </Drawer>}
    {query.open && !editing && record && <Drawer key={"open" + record.id} wide title={record.name} description={record.company} closeHref={at()}>
      <section><Facts items={[...contacts.map(([key, label]): [string, string] => [label, record[key]]), ["状态", record.archived ? "已归档" : ""], ["备注", record.notes && <Notes>{record.notes}</Notes>]]}/>
        <p className="row-actions"><Link href={at({ edit: record.id })} scroll={false}>编辑资料</Link>{!record.archived && <><Link href={"/leases?edit=new&customer=" + record.id}>登记租用</Link><Link href={"/contracts?edit=new&customer=" + record.id}>添加合同</Link><Link href={"/bills?edit=new&customer=" + record.id}>开账单</Link></>}{record.whmcsClients.map(c => <Link key={c.id} href={"/whmcs?" + new URLSearchParams({ q: c.email || c.name })}>WHMCS 账单</Link>)}</p></section>
      <section><h3>租用记录</h3>{record.leases.filter(l => l.status === "租用中").length > 1 && <p><Link className="btn secondary" href={"/leases?together=" + record.id}>一起续费或合开账单</Link></p>}<DataTable headers={["租用内容", "起止日期", "状态"]} empty="还没有租用记录。" rows={record.leases.map(l => [
        <Link key="lease" href={"/leases?open=" + l.id}>{leaseTitle({ ...l, uses: l.uses.filter(u => l.status === "租用中" ? !u.releasedOn : u.closedByLease) }).slice(record.name.length + 3)}</Link>, `${l.startsOn} 至 ${l.endedOn ?? l.expiresOn}`, <Badge key="state">{leaseState(l, today)}</Badge>])}/></section>
      {abused(record.id).length > 0 && <section><h3>滥用记录</h3><DataTable headers={["滥用日期", "滥用情况", "状态"]} rows={abused(record.id).map(a => [a.receivedOn, <Link key="what" href={"/resources?" + new URLSearchParams({ open: a.resourceId, abuse: a.id })}>{a.address || a.resource.address}<small>{a.type}</small>{a.detail && <small>{a.detail.slice(0, 120)}</small>}</Link>, <Badge key="state">{a.handledOn ? "已处理" : "待处理"}</Badge>])}/></section>}
      <section><h3>账单</h3><DataTable headers={["编号", "日期", "付款期限", "状态"]} empty="还没有账单。" rows={record.bills.map(b => [<Link key="bill" href={"/bills?open=" + b.id}>{b.number}<small>{b.type}</small></Link>, b.issuedOn, b.dueOn ?? "—", <Badge key="state">{billState(b, today)}</Badge>])}/></section>
      <section><h3>合同</h3>{(record.contracts.length > 0 || !record.archived) && <p className="row-actions">{record.contracts.length > 0 && <Link href={"/contracts?customer=" + record.id}>在合同管理中查看</Link>}{!record.archived && <><Link href={"/contracts?edit=new&customer=" + record.id}>添加合同</Link>{record.leases.some(l => l.status === "租用中") && <Link href={"/contracts?draft=1&customer=" + record.id}>用模板生成</Link>}</>}</p>}<DataTable headers={["合同", "期限", "状态"]} empty="还没有合同。" rows={record.contracts.map(c => [
        <Link key="contract" href={"/contracts?open=" + c.id}>{c.title}{c.number && <small>{c.number}</small>}</Link>, `${c.startsOn ?? "未填"} 至 ${c.expiresOn ?? "长期"}`, <Badge key="state">{contractStatus(c, today)}</Badge>])}/></section>
    </Drawer>}
  </>;
}
