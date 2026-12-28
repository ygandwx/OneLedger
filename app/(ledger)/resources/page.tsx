import Link from "next/link";
import { ArchiveOrDelete, BusinessForm, Facts } from "@/components/business";
import { DataTable } from "@/components/data-table";
import { Drawer } from "@/components/drawer";
import { Notes } from "@/components/notes";
import { Badge, PageHead, Tabs } from "@/components/page";
import { requireUser } from "@/lib/auth";
import { RESOURCE_TYPES } from "@/lib/business-terms";
import { db } from "@/lib/db";
import { addressCount } from "@/lib/network";
import { ResourceFields } from "./fields";

type Query = { open?: string; edit?: string; type?: string; owner?: string; use?: string; q?: string; archived?: string; notice?: string };

export default async function Resources({ searchParams }: { searchParams: Promise<Query> }) {
  await requireUser();
  const query = await searchParams, archived = query.archived === "1", search = typeof query.q === "string" ? query.q.trim().slice(0, 100) : "";
  const type = RESOURCE_TYPES.find(t => t === query.type) ?? "", use = query.use === "free" || query.use === "let" ? query.use : "";
  const id = query.edit && query.edit !== "new" ? query.edit : query.open;
  const [entities, all, record] = await Promise.all([
    db.entity.findMany({ select: { id: true, name: true, archived: true }, orderBy: [{ type: "asc" }, { name: "asc" }] }),
    db.resource.findMany({ where: { archived }, include: { entity: true, uses: { where: { releasedOn: null }, include: { lease: { include: { customer: true } } } } }, orderBy: [{ type: "asc" }, { name: "asc" }] }),
    id ? db.resource.findUnique({ where: { id }, include: { entity: true, contracts: true, uses: { include: { lease: { include: { customer: true } } }, orderBy: [{ startsOn: "desc" }, { id: "desc" }] } } }) : null,
  ]);
  const owner = entities.find(e => e.id === query.owner)?.id ?? "";
  const scoped = all.filter(r => (!owner || r.entityId === owner) && (!search || [r.name, r.address, r.location, r.spec, r.asn, r.supplier].some(text => text.toLowerCase().includes(search.toLowerCase()))));
  const shown = scoped.filter(r => (!type || r.type === type) && (!use || Boolean(r.uses.length) === (use === "let")));
  const base = new URLSearchParams({ ...(type && { type }), ...(owner && { owner }), ...(use && { use }), ...(search && { q: search }), ...(archived && { archived: "1" }) });
  const at = (changes: Record<string, string> = {}, drop: string[] = []) => "/resources?" + new URLSearchParams([...[...base].filter(([key]) => !drop.includes(key)), ...Object.entries(changes)]);
  const editing = query.edit === "new" || (query.edit && record), holders = new Set(all.map(r => r.entityId));
  const open = record?.uses.find(u => !u.releasedOn);
  const size = (r: { type: string; address: string }) => { const n = r.type === "IP 地址" ? addressCount(r.address) : null; return n ? `${n.toLocaleString("en")} 个地址` : ""; };
  return <><PageHead title="资源管理" description="各主体名下的服务器、IP 地址等资源，以及现在租给了谁。"><Link className="btn" href={at({ edit: "new" })} scroll={false}>添加资源</Link></PageHead>
    {query.notice && <p className="notice" role="status">{query.notice}</p>}
    <Tabs label="资源类型" links={["", ...RESOURCE_TYPES].map(t => ({ href: at(t ? { type: t } : {}, ["type"]), text: `${t || "全部"} ${t ? scoped.filter(r => r.type === t).length : scoped.length}`, active: t === type }))}/>
    <div className="toolbar"><form className="actions">{type && <input type="hidden" name="type" value={type}/>}{archived && <input type="hidden" name="archived" value="1"/>}
      <select name="owner" aria-label="所属主体" defaultValue={owner} style={{ width: 190 }}><option value="">全部主体</option>{entities.filter(e => holders.has(e.id) || e.id === owner).map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</select>
      <select name="use" aria-label="租用状态" defaultValue={use} style={{ width: 120 }}><option value="">全部状态</option><option value="free">空闲</option><option value="let">租用中</option></select>
      <input type="search" name="q" aria-label="查找资源" defaultValue={search} placeholder="名称、IP、机房或配置" style={{ width: 220 }}/><button className="secondary">筛选</button></form>
      <Link href={archived ? "/resources" : "/resources?archived=1"}>{archived ? "返回使用中" : "查看已归档"}</Link></div>
    <section className="panel flush"><DataTable headers={["资源", "类型", "所属主体", "机房或地区", "状态", "租用用户", "操作"]}
      empty={type || owner || use || search ? "没有符合条件的资源。" : archived ? "没有已归档的资源。" : "还没有资源。先添加各公司的服务器或 IP 地址，再登记租用。"} rows={shown.map(r => { const lease = r.uses[0]?.lease; return [
        <Link key="name" href={at({ open: r.id })} scroll={false}><strong>{r.name}</strong>{[r.address !== r.name && r.address, r.spec, r.asn, size(r)].filter(Boolean).length > 0 && <small>{[r.address !== r.name && r.address, r.spec, r.asn, size(r)].filter(Boolean).join(" · ")}</small>}</Link>,
        r.type, r.entity.name, r.location || "—", <Badge key="state">{lease ? "租用中" : "空闲"}</Badge>,
        lease ? <Link key="lease" href={"/leases?open=" + lease.id}>{lease.customer.name}<small>到期 {lease.expiresOn}</small></Link> : "—",
        <span key="actions" className="row-actions"><Link href={at({ edit: r.id })} scroll={false}>编辑</Link>{!lease && !r.archived && <Link href={"/leases?edit=new&resource=" + r.id}>登记租用</Link>}</span>]; })}/></section>
    {id && !record && <Drawer title="找不到这个资源" closeHref={at()}><p>记录可能已被删除，请返回列表核对。</p></Drawer>}
    {editing && <Drawer key={"edit" + query.edit} title={record ? "编辑资源" : "添加资源"} description={record?.name} closeHref={at()}>
      <section><BusinessForm kind="resource" op="save" id={record?.id} submitLabel={record ? "保存修改" : "添加资源"} cancelHref={at()}>
        <ResourceFields initial={record} initialType={type || "服务器"} entityId={record?.entityId ?? owner} entities={entities.filter(e => !e.archived || e.id === record?.entityId)}/></BusinessForm></section>
      {record && <ArchiveOrDelete kind="resource" id={record.id} name={record.name} archived={record.archived} note="下架或到期不再使用时请归档，租用历史会完整保留。没有任何记录的资源可以删除。"/>}
    </Drawer>}
    {query.open && !editing && record && <Drawer key={"open" + record.id} wide title={record.name} description={record.type + " · " + record.entity.name} closeHref={at()}>
      <section><Facts items={[["状态", <Badge key="state">{record.archived ? "已归档" : open ? "租用中" : "空闲"}</Badge>], ["地址", record.address], ["地址数量", size(record)], ["ASN", record.asn], ["配置", record.spec], ["机房或地区", record.location], ["供应商", record.supplier], ["备注", record.notes && <Notes>{record.notes}</Notes>]]}/>
        <p className="row-actions"><Link href={at({ edit: record.id })} scroll={false}>编辑资源</Link>{!open && !record.archived && <Link href={"/leases?edit=new&resource=" + record.id}>登记租用</Link>}</p></section>
      <section><h3>租用历史</h3><DataTable headers={["用户", "开始", "释放", "状态"]} empty="还没有租出过。" rows={record.uses.map(u => [
        <Link key="lease" href={"/leases?open=" + u.leaseId}>{u.lease.customer.name}</Link>, u.startsOn, u.releasedOn ?? "—", <Badge key="state">{u.releasedOn ? "已释放" : "租用中"}</Badge>])}/></section>
      <section><h3>相关合同</h3><DataTable headers={["合同", "对方", "状态"]} empty="没有关联合同。" rows={record.contracts.map(c => [<Link key="contract" href={"/contracts?open=" + c.id}>{c.title}</Link>, c.otherName, <Badge key="state">{c.status}</Badge>])}/></section>
    </Drawer>}
  </>;
}
