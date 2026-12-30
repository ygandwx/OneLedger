import Link from "next/link";
import { ArchiveOrDelete, BusinessForm, Facts } from "@/components/business";
import { ConfirmBusiness } from "@/components/delete-record";
import { DataTable } from "@/components/data-table";
import { Drawer } from "@/components/drawer";
import { Notes } from "@/components/notes";
import { FilterForm } from "@/components/filter-form";
import { Badge, PageHead, Tabs, Words } from "@/components/page";
import { abuseConcerns, readAbuse } from "@/lib/abuse";
import { requireUser } from "@/lib/auth";
import { RESOURCE_TYPES, vlansOf } from "@/lib/business-terms";
import { db } from "@/lib/db";
import { SPLIT_LIMIT } from "@/lib/business";
import { addressMatches, blockText, countSubnets, freeBlocks, networkTree, readBlock, sizeText, subnetPrefixes, totalSize } from "@/lib/network";
import { AbusePanel } from "./abuse-panel";
import { NetworkPanel } from "./network-panel";
import { ResourceFields } from "./fields";

type Query = { open?: string; edit?: string; type?: string; owner?: string; use?: string; q?: string; archived?: string; notice?: string; error?: string; abuse?: string; preview?: string };

export default async function Resources({ searchParams }: { searchParams: Promise<Query> }) {
  await requireUser();
  const query = await searchParams, archived = query.archived === "1", search = typeof query.q === "string" ? query.q.trim().slice(0, 100) : "";
  const type = RESOURCE_TYPES.find(t => t === query.type) ?? "", use = ["free", "let", "split", "own", "held", "abuse"].includes(query.use ?? "") ? query.use! : "";
  const id = query.edit && query.edit !== "new" ? query.edit : query.open;
  const [entities, all, record, abuse] = await Promise.all([
    db.entity.findMany({ select: { id: true, name: true, archived: true }, orderBy: [{ type: "asc" }, { name: "asc" }] }),
    db.resource.findMany({ where: { archived }, include: { entity: true, uses: { where: { releasedOn: null }, include: { lease: { include: { customer: true } } } } }, orderBy: [{ type: "asc" }, { name: "asc" }] }),
    id ? db.resource.findUnique({ where: { id }, include: { entity: true, contracts: true, check: true, files: { where: { archived: false }, orderBy: { uploadedAt: "desc" } }, uses: { include: { lease: { include: { customer: true } } }, orderBy: [{ startsOn: "desc" }, { id: "desc" }] } } }) : null,
    readAbuse(),
  ]);
  const owner = entities.find(e => e.id === query.owner)?.id ?? "";
  const wantedVlan = /^vlan\s*(\S+)$/i.exec(search)?.[1];
  const scoped = all.filter(r => (!owner || r.entityId === owner) && (!search || (wantedVlan ? vlansOf(r.vlan).includes(wantedVlan) : addressMatches(search, r.address) || [r.name, r.address, r.location, r.spec, r.asn, r.supplier, r.vlan, r.mac, r.switchPort, r.powerPort, r.uses[0]?.lease.customer.name ?? "", r.uses[0]?.lease.customer.email ?? ""].some(text => text.toLowerCase().includes(search.toLowerCase())))));
  const tree = networkTree(all), state = (r: typeof all[number]) => r.uses.length ? "let" : tree.children(r.id).length ? "split" : r.purpose === "自用" ? "own" : r.purpose ? "held" : "free";
  // Without a filter, subnets are found by opening the block they were taken from.
  const top = networkTree(scoped).parent, listed = use || search ? scoped.filter(r => !use || (use === "abuse" ? abuse.some(a => a.resourceId === r.id) : state(r) === use)) : scoped.filter(r => !top.has(r.id));
  const position = new Map(tree.order.map((r, i) => [r.id, i])), shown = listed.filter(r => !type || r.type === type).sort((a, b) => (position.get(a.id) ?? -1) - (position.get(b.id) ?? -1));
  const base = new URLSearchParams({ ...(type && { type }), ...(owner && { owner }), ...(use && { use }), ...(search && { q: search }), ...(archived && { archived: "1" }) });
  const at = (changes: Record<string, string> = {}, drop: string[] = []) => "/resources?" + new URLSearchParams([...[...base].filter(([key]) => !drop.includes(key)), ...Object.entries(changes)]);
  const editing = query.edit === "new" || (query.edit && record), holders = new Set(all.map(r => r.entityId));
  const open = record?.uses.find(u => !u.releasedOn);
  const size = (r: { type: string; address: string }) => { const block = r.type === "IP 地址" ? readBlock(r.address) : null; return block && block.first !== block.last ? sizeText(totalSize([block]), block.version) : ""; };
  /** How much of a split block is let, and how much has not been split off yet. */
  const usage = (r: { id: string; address: string }) => {
    const block = readBlock(r.address);
    if (!block) return null;
    const parts = tree.children(r.id), free = freeBlocks(r.address, parts.map(p => p.address)), rented = totalSize(tree.within(r.id).filter(p => p.uses.length).flatMap(p => readBlock(p.address) ?? []));
    return { parts, free, rented: rented ? sizeText(rented, block.version) : "无", unlet: totalSize([block]) - rented ? sizeText(totalSize([block]) - rented, block.version) : "无", left: free.length ? sizeText(totalSize(free), block.version) : "无" };
  };
  const badge = { let: "租用中", split: "已拆分", own: "自用", held: "预留", free: "空闲" };
  const brief = (r: typeof all[number]) => [r.address !== r.name && r.address, r.spec, r.asn, size(r), r.vlan && "VLAN " + r.vlan, r.switchPort && "端口 " + r.switchPort].filter(Boolean).join(" · ");
  const mates = record?.vlan ? all.filter(r => r.id !== record.id && vlansOf(r.vlan).some(v => vlansOf(record.vlan).includes(v))) : [];
  const net = record && !record.archived && record.type === "IP 地址" ? usage(record) : null, above = record && tree.parent.get(record.id);
  const abused = (r: { id: string; address: string }) => abuse.filter(a => abuseConcerns(a, r)).length, customers = record?.type === "IP 地址" ? await db.customer.findMany({ select: { id: true, name: true, archived: true }, orderBy: [{ archived: "asc" }, { name: "asc" }] }) : [];
  const sizes = net && !open ? subnetPrefixes(record!.address).map(prefix => ({ prefix, room: countSubnets(net.free, prefix) })).filter(s => s.room) : [];
  return <><PageHead title="资源管理" description="各主体名下的服务器、IP 地址等资源，以及现在租给了谁。"><Link className="btn" href={at({ edit: "new" })} scroll={false}>添加资源</Link></PageHead>
    {query.notice && <p className="notice" role="status">{query.notice}</p>}
    <Tabs label="资源类型" links={["", ...RESOURCE_TYPES].map(t => ({ href: at(t ? { type: t } : {}, ["type"]), text: `${t || "全部"} ${t ? listed.filter(r => r.type === t).length : listed.length}`, active: t === type }))}/>
    <div className="toolbar"><FilterForm className="actions">{type && <input type="hidden" name="type" value={type}/>}{archived && <input type="hidden" name="archived" value="1"/>}
      <select name="owner" aria-label="所属主体" defaultValue={owner} style={{ width: 190 }}><option value="">全部主体</option>{entities.filter(e => holders.has(e.id) || e.id === owner).map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</select>
      <select name="use" aria-label="租用状态" defaultValue={use} style={{ width: 130 }}><option value="">全部状态</option><option value="free">空闲</option><option value="let">租用中</option><option value="split">已拆分</option><option value="own">自用</option><option value="held">预留</option><option value="abuse">有滥用记录</option></select>
      <input type="search" name="q" aria-label="查找资源" defaultValue={search} placeholder="名称、IP、VLAN、MAC 或用户" style={{ width: 250 }}/></FilterForm>
      <Link href={archived ? "/resources" : "/resources?archived=1"}>{archived ? "返回使用中" : "查看已归档"}</Link></div>
    <section className="panel flush"><DataTable headers={["资源", "类型", "所属主体", "机房或地区", "状态", "租用用户", "操作"]} fit={[1, 2, 3, 4]}
      empty={type || owner || use || search ? "没有符合条件的资源。" : archived ? "没有已归档的资源。" : "还没有资源。先添加各公司的服务器或 IP 地址，再登记租用。"} rows={shown.map(r => { const lease = r.uses[0]?.lease, split = state(r) === "split" ? usage(r) : null; return [
        <Link key="name" href={at({ open: r.id })} scroll={false}><strong><Words>{r.name}</Words></strong>{brief(r) && <small>{brief(r)}</small>}</Link>,
        r.type, r.entity.name, r.location || "—", <Badge key="state">{badge[state(r)]}</Badge>,
        lease ? <Link key="lease" href={"/leases?open=" + lease.id}><Words>{lease.customer.name}</Words>{lease.customer.company && <span className="firm"><Words>{lease.customer.company}</Words></span>}<small>到期 {lease.expiresOn}</small></Link> : split ? <Link key="split" href={at({ open: r.id })} scroll={false}>{split.parts.length} 个子网<small>已租 {split.rented}，未租 {split.unlet}</small></Link> : "—",
        <span key="actions" className="row-actions"><Link href={at({ edit: r.id })} scroll={false}>编辑</Link>{!lease && !split && r.purpose !== "自用" && !r.archived && <Link href={"/leases?edit=new&resource=" + r.id}>登记租用</Link>}{r.type === "IP 地址" && <Link href={at({ open: r.id, abuse: "list" })} scroll={false}>滥用记录{abused(r) > 0 && ` ${abused(r)}`}</Link>}</span>]; })}/></section>
    {id && !record && <Drawer title="找不到这个资源" closeHref={at()}><p>记录可能已被删除，请返回列表核对。</p></Drawer>}
    {editing && <Drawer key={"edit" + query.edit} title={record ? "编辑资源" : "添加资源"} description={record?.name} closeHref={at()}>
      <section><BusinessForm kind="resource" op="save" id={record?.id} submitLabel={record ? "保存修改" : "添加资源"} cancelHref={at()}>
        <ResourceFields initial={record} initialType={type || "服务器"} entityId={record?.entityId ?? owner} entities={entities.filter(e => !e.archived || e.id === record?.entityId)}/></BusinessForm></section>
      {record && <ArchiveOrDelete kind="resource" id={record.id} name={record.name} archived={record.archived} note="下架或到期不再使用时请归档，租用历史会完整保留。没有任何记录的资源可以删除。"/>}
    </Drawer>}
    {query.open && !editing && record && query.abuse && record.type === "IP 地址" && <Drawer key={"abuse" + record.id} wide title={record.name} description={"滥用记录 · " + record.entity.name} closeHref={at()}>
      <AbusePanel resource={record} records={abuse.filter(a => abuseConcerns(a, record))} customers={customers} abuse={query.abuse} at={changes => at({ open: record.id, abuse: "list", ...changes })}/><p><Link href={at({ open: record.id })} scroll={false}>查看资源详情</Link></p></Drawer>}
    {query.open && !editing && record && !(query.abuse && record.type === "IP 地址") && <Drawer key={"open" + record.id} wide title={record.name} description={record.type + " · " + record.entity.name} closeHref={at()}>
      {query.error && <p className="notice" role="alert">{query.error}</p>}
      <section><Facts items={[["状态", <Badge key="state">{record.archived ? "已归档" : open ? "租用中" : net?.parts.length ? "已拆分" : record.purpose || "空闲"}</Badge>], ["上级地址段", above && <Link key="above" href={at({ open: above.id })} scroll={false}>{above.name}</Link>], [record.type === "服务器" ? "管理 IP 或方式" : "地址", record.address], ["地址数量", size(record)], ["已出租", net?.parts.length ? net.rented : ""], ["未出租", net?.parts.length ? net.unlet : ""], ["ASN", record.asn], ["VLAN", record.vlan], ["网关", record.gateway], ["MAC 地址", record.mac], ["交换机端口", record.switchPort], ["PDU 端口", record.powerPort], ["带宽", record.bandwidth], ["流量", record.traffic], ["配置", record.spec], ["机房或地区", record.location], ["供应商", record.supplier], ["备注", record.notes && <Notes>{record.notes}</Notes>]]}/>
        <p className="row-actions"><Link href={at({ edit: record.id })} scroll={false}>编辑资源</Link>{!open && !record.archived && !net?.parts.length && record.purpose !== "自用" && <Link href={"/leases?edit=new&resource=" + record.id}>登记租用</Link>}</p></section>
      {record.type === "IP 地址" && <AbusePanel resource={record} records={abuse.filter(a => abuseConcerns(a, record))} customers={customers} at={changes => at({ open: record.id, abuse: "list", ...changes })}/>}
      {net && net.parts.length > 0 && <section><h3>子网（{net.parts.length} 个）</h3><DataTable headers={["子网", "状态", "租用用户"]} rows={net.parts.map(p => { const lease = p.uses[0]?.lease; return [
        <Link key="part" href={at({ open: p.id })} scroll={false}>{p.name}{p.address !== p.name && <small>{p.address}</small>}</Link>, <Badge key="state">{badge[state(p)]}</Badge>,
        lease ? <Link key="lease" href={"/leases?open=" + lease.id}>{lease.customer.name}<small>到期 {lease.expiresOn}</small></Link> : state(p) === "split" ? `${tree.children(p.id).length} 个子网` : state(p) === "own" ? "—" : <Link key="let" href={"/leases?edit=new&resource=" + p.id}>登记租用</Link>]; })}/>
        <p className="muted">尚未拆分：{net.left}{net.free.length > 0 && `（${net.free.slice(0, 6).map(blockText).join("、")}${net.free.length > 6 ? ` 等 ${net.free.length} 段` : ""}）`}</p></section>}
      {mates.length > 0 && <section><h3>同一 VLAN 的资源</h3><DataTable headers={["资源", "类型", "状态", "租用用户"]} fit={[1]} rows={mates.map(r => { const lease = r.uses[0]?.lease; return [
        <Link key="mate" href={at({ open: r.id })} scroll={false}>{r.name}{r.address && r.address !== r.name && <small>{r.address}</small>}</Link>, r.type, <Badge key="state">{badge[state(r)]}</Badge>, lease ? <Link key="lease" href={"/leases?open=" + lease.id}>{lease.customer.name}<small>到期 {lease.expiresOn}</small></Link> : "—"]; })}/></section>}
      {sizes.length > 0 && !record.purpose && <section><h3>拆分子网</h3><BusinessForm key={net!.parts.length} kind="resource" op="split" id={record.id} submitLabel="拆分" inline><div className="grid">
        <label><span className="required">子网大小</span><select name="prefix" required defaultValue=""><option value="" disabled>请选择</option>{sizes.map(s => <option key={s.prefix} value={s.prefix}>/{s.prefix}，可拆 {s.room > 1000000n ? "超过 100 万" : s.room.toLocaleString("en")} 个</option>)}</select></label>
        <label>数量<input name="count" type="number" min={1} max={SPLIT_LIMIT} defaultValue={1}/></label></div>
        <p className="muted">从最前面的空闲地址开始拆，一次最多 {SPLIT_LIMIT} 个。数量留空则拆完剩余地址。要指定某一段，请用「添加资源」直接填写该地址段，会自动归到这里。</p></BusinessForm></section>}
      {net && net.parts.length > 0 && <section><h3>合并子网</h3><p className="muted">撤销拆分，恢复为整段。下面的子网都退租后才能合并。有租用历史、合同，或改过名称、机房、备注等资料的子网会归档保留，其余直接移除。含有其他主体的地址段时不能合并。</p><ConfirmBusiness kind="resource" op="merge" id={record.id} label="合并全部子网" question={`合并「${record.name}」下的全部子网？没有历史和资料的子网会被移除。`}/></section>}
      {record.type === "IP 地址" && <NetworkPanel resource={record} preview={query.preview} at={changes => at({ open: record.id, ...changes })}/>}
      <section><h3>租用历史</h3><DataTable headers={["用户", "开始", "释放", "状态"]} empty="还没有租出过。" rows={record.uses.map(u => [
        <Link key="lease" href={"/leases?open=" + u.leaseId}>{u.lease.customer.name}</Link>, u.startsOn, u.releasedOn ?? "—", <Badge key="state">{u.releasedOn ? "已释放" : "租用中"}</Badge>])}/></section>
      <section><h3>相关合同</h3><DataTable headers={["合同", "对方", "状态"]} empty="没有关联合同。" rows={record.contracts.map(c => [<Link key="contract" href={"/contracts?open=" + c.id}>{c.title}</Link>, c.otherName, <Badge key="state">{c.status}</Badge>])}/></section>
    </Drawer>}
  </>;
}
