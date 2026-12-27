import Link from "next/link";
import { ArchiveOrDelete, BusinessForm, Facts } from "@/components/business";
import { DataTable } from "@/components/data-table";
import { Drawer } from "@/components/drawer";
import { Notes } from "@/components/notes";
import { NotesField } from "@/components/notes-field";
import { Badge, PageHead, Words } from "@/components/page";
import { requireUser } from "@/lib/auth";
import { billState } from "@/lib/bill-terms";
import { leaseTitle } from "@/lib/business";
import { leaseState } from "@/lib/business-terms";
import { todayLocal } from "@/lib/calendar";
import { db } from "@/lib/db";

type Query = { open?: string; edit?: string; q?: string; archived?: string; notice?: string };
const contacts = [["email", "邮箱"], ["wechat", "微信号"], ["telegram", "Telegram"], ["whatsapp", "WhatsApp"], ["phone", "电话"]] as const;

export default async function Customers({ searchParams }: { searchParams: Promise<Query> }) {
  await requireUser();
  const query = await searchParams, today = todayLocal(), archived = query.archived === "1", search = typeof query.q === "string" ? query.q.trim().slice(0, 100) : "";
  const id = query.edit && query.edit !== "new" ? query.edit : query.open;
  const [customers, record] = await Promise.all([
    db.customer.findMany({ where: { archived, ...(search && { OR: (["name", "company", "email", "phone", "wechat", "telegram", "whatsapp"] as const).map(key => ({ [key]: { contains: search } })) }) },
      include: { leases: { select: { status: true } }, _count: { select: { contracts: true } } }, orderBy: { name: "asc" } }),
    id ? db.customer.findUnique({ where: { id }, include: { contracts: { orderBy: { createdAt: "desc" } }, bills: { orderBy: { issuedOn: "desc" } },
      leases: { include: { customer: true, uses: { include: { resource: true } } }, orderBy: [{ status: "desc" }, { expiresOn: "desc" }] } } }) : null,
  ]);
  const base = new URLSearchParams({ ...(archived && { archived: "1" }), ...(search && { q: search }) });
  const at = (changes: Record<string, string> = {}) => "/customers?" + new URLSearchParams([...base, ...Object.entries(changes)]);
  const editing = query.edit === "new" || (query.edit && record);
  return <><PageHead title="用户管理" description="租用资源或签订合同的客户，以及他们的联系方式。"><Link className="btn" href={at({ edit: "new" })} scroll={false}>添加用户</Link></PageHead>
    {query.notice && <p className="notice" role="status">{query.notice}</p>}
    <div className="toolbar"><form className="actions">{archived && <input type="hidden" name="archived" value="1"/>}
      <input type="search" name="q" aria-label="查找用户" defaultValue={search} placeholder="名称、公司或联系方式" style={{ width: 240 }}/><button className="secondary">查找</button></form>
      <Link href={archived ? "/customers" : "/customers?archived=1"}>{archived ? "返回使用中" : "查看已归档"}</Link></div>
    <section className="panel flush"><DataTable headers={["用户名称", "公司", "联系方式", "租用中", "合同", "操作"]}
      empty={search ? "没有符合条件的用户。" : archived ? "没有已归档的用户。" : "还没有用户。添加后即可为他登记租用和合同。"} rows={customers.map(c => [
        <Link key="name" href={at({ open: c.id })} scroll={false}><strong><Words>{c.name}</Words></strong></Link>, c.company || "—",
        <span key="contact">{contacts.filter(([key]) => c[key]).map(([key, label]) => <small key={key}>{label}：{c[key]}</small>)}{!contacts.some(([key]) => c[key]) && "—"}</span>,
        `${c.leases.filter(l => l.status === "租用中").length} 份`, `${c._count.contracts} 份`,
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
        <p className="row-actions"><Link href={at({ edit: record.id })} scroll={false}>编辑资料</Link>{!record.archived && <><Link href={"/leases?edit=new&customer=" + record.id}>登记租用</Link><Link href={"/contracts?edit=new&customer=" + record.id}>添加合同</Link><Link href={"/bills?edit=new&customer=" + record.id}>开账单</Link></>}</p></section>
      <section><h3>租用记录</h3>{record.leases.filter(l => l.status === "租用中").length > 1 && <p><Link className="btn secondary" href={"/leases?together=" + record.id}>一起续费或合开账单</Link></p>}<DataTable headers={["租用内容", "起止日期", "状态"]} empty="还没有租用记录。" rows={record.leases.map(l => [
        <Link key="lease" href={"/leases?open=" + l.id}>{leaseTitle({ ...l, uses: l.uses.filter(u => l.status === "租用中" ? !u.releasedOn : u.closedByLease) }).slice(record.name.length + 3)}</Link>, `${l.startsOn} 至 ${l.endedOn ?? l.expiresOn}`, <Badge key="state">{leaseState(l, today)}</Badge>])}/></section>
      <section><h3>账单</h3><DataTable headers={["编号", "日期", "付款期限", "状态"]} empty="还没有账单。" rows={record.bills.map(b => [<Link key="bill" href={"/bills?open=" + b.id}>{b.number}<small>{b.type}</small></Link>, b.issuedOn, b.dueOn ?? "—", <Badge key="state">{billState(b, today)}</Badge>])}/></section>
      <section><h3>合同</h3><DataTable headers={["合同", "期限", "状态"]} empty="还没有合同。" rows={record.contracts.map(c => [
        <Link key="contract" href={"/contracts?open=" + c.id}>{c.title}{c.number && <small>{c.number}</small>}</Link>, `${c.startsOn ?? "未填"} 至 ${c.expiresOn ?? "长期"}`, <Badge key="state">{c.status}</Badge>])}/></section>
    </Drawer>}
  </>;
}
