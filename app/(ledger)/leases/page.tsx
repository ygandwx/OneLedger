import Link from "next/link";
import { BusinessForm, Facts } from "@/components/business";
import { DataTable } from "@/components/data-table";
import { DeleteRecord } from "@/components/delete-record";
import { Drawer } from "@/components/drawer";
import { Notes } from "@/components/notes";
import { FilterForm } from "@/components/filter-form";
import { Badge, PageHead, Tabs, Words } from "@/components/page";
import { requireUser } from "@/lib/auth";
import { billState } from "@/lib/bill-terms";
import { lastRenewal } from "@/lib/business";
import { cycleName, leaseState, periodEnd, RESOURCE_TYPES, vlansOf } from "@/lib/business-terms";
import { addDays, todayLocal } from "@/lib/calendar";
import { db } from "@/lib/db";
import { invoiceName, leaseInvoices } from "@/lib/lease-invoices";
import { invoiceTrouble } from "@/lib/whmcs-terms";
import { addressMatches, networkTree } from "@/lib/network";
import { formatMoney, fromMinor } from "@/lib/money";
import { LeaseFields } from "./fields";
import { LeaseTable } from "./lease-table";
import { Renew } from "./renew";
import { Together } from "./together";

type Query = { open?: string; edit?: string; view?: string; customer?: string; resource?: string; together?: string; q?: string; type?: string; notice?: string };
const views = { "": "全部", current: "租用中", due: "待续费与即将到期", ended: "已退租" } as const;

export default async function Leases({ searchParams }: { searchParams: Promise<Query> }) {
  await requireUser();
  const query = await searchParams, today = todayLocal(), view = Object.hasOwn(views, query.view ?? "") ? query.view as keyof typeof views ?? "" : "";
  const search = typeof query.q === "string" ? query.q.trim().slice(0, 100) : "", wantedVlan = /^vlan\s*(\S+)$/i.exec(search)?.[1];
  const type = RESOURCE_TYPES.find(t => t === query.type) ?? "", customer = typeof query.customer === "string" ? query.customer : "";
  const id = query.edit && query.edit !== "new" ? query.edit : query.open;
  const [leases, customers, available, record, blocks, paid] = await Promise.all([
    db.lease.findMany({ include: { customer: true, entity: true, uses: { include: { resource: true } } }, orderBy: [{ status: "desc" }, { expiresOn: "asc" }] }),
    query.edit ? db.customer.findMany({ where: { archived: false }, orderBy: { name: "asc" } }) : [],
    query.edit ? db.resource.findMany({ where: { archived: false, purpose: { not: "自用" }, uses: { none: { releasedOn: null, leaseId: { not: query.edit } } } }, include: { entity: true }, orderBy: [{ type: "asc" }, { name: "asc" }] }) : [],
    id ? db.lease.findUnique({ where: { id }, include: { customer: true, entity: true, uses: { include: { resource: true }, orderBy: { startsOn: "asc" } }, logs: { include: { invoice: true }, orderBy: [{ createdAt: "desc" }] }, bills: { orderBy: { issuedOn: "desc" } } } }) : null,
    query.edit ? db.resource.findMany({ where: { type: "IP 地址", archived: false } }) : [],
    db.leaseLog.findMany({ where: { action: "续费", invoiceId: { not: null }, lease: { status: "租用中" } }, include: { invoice: true, lease: { select: { expiresOn: true } } } }),
  ]);
  // Renewed until the day it ends now with an invoice that no longer stands.
  const troubles = new Map(paid.flatMap(l => { const text = l.expiresOn === l.lease.expiresOn && invoiceTrouble(l.invoice!); return text ? [[l.leaseId, `续费账单 ${invoiceName(l.invoice!)} ${text}`]] : []; }));
  const tree = networkTree(blocks), resources = available.filter(r => !tree.children(r.id).length || record?.uses.some(u => u.resourceId === r.id && !u.releasedOn));
  const state = (lease: { status: string; expiresOn: string }) => leaseState(lease, today);
  const inView = (lease: typeof leases[number], name: string) => !name || (name === "ended" ? lease.status === "已退租" : name === "current" ? lease.status === "租用中" : ["待续费", "即将到期"].includes(state(lease)));
  const only = leases.find(l => l.customerId === customer)?.customer, filters = { ...(type && { type }), ...(only && { customer: only.id }), ...(search && { q: search }) };
  const at = (changes: Record<string, string> = {}) => "/leases?" + new URLSearchParams({ ...(view && { view }), ...filters, ...changes });
  const price = (amount: bigint | null, currency: string | null) => amount === null || !currency ? "—" : formatMoney(amount, currency) + " " + currency;
  /** What it covers now, or covered when it ended. */
  const held = <T extends { releasedOn: string | null; closedByLease: boolean }>(lease: { status: string; uses: T[] }) => lease.uses.filter(u => lease.status === "租用中" ? !u.releasedOn : u.closedByLease);
  const found = (lease: typeof leases[number]) => !search || held(lease).some(({ resource: r }) => wantedVlan ? vlansOf(r.vlan).includes(wantedVlan) : addressMatches(search, r.address) || [r.name, r.address, r.vlan, r.mac].some(text => text.toLowerCase().includes(search.toLowerCase())))
    || (!wantedVlan && (lease.customerIps.split("\n").some(address => address && addressMatches(search, address)) || [lease.customer.name, lease.customer.company, lease.customer.email, lease.customer.telegram, lease.entity.name, lease.customerIps].some(text => text.toLowerCase().includes(search.toLowerCase()))));
  const joints = (list: typeof leases) => list.map(l => ({ id: l.id, name: held(l).map(u => u.resource.name).join("、") || "没有资源", entityId: l.entityId, entity: l.entity.name, currency: l.currency, expiresOn: l.expiresOn,
    next: periodEnd(l.startsOn, l.cycleMonths, l.expiresOn), amount: l.amount === null ? "" : fromMinor(l.amount, l.currency) }));
  const listed = leases.filter(l => (!only || l.customerId === only.id) && (!type || held(l).some(u => u.resource.type === type)) && found(l)), joint = leases.filter(l => l.customerId === query.together && l.status === "租用中"), siblings = record ? leases.filter(l => l.customerId === record.customerId && l.status === "租用中" && l.id !== record.id).length : 0;
  const editing = query.edit === "new" || (query.edit && record?.status === "租用中"), active = record?.status === "租用中";
  const next = record && periodEnd(record.startsOn, record.cycleMonths, record.expiresOn);
  const payer = active && !editing ? record!.customerId : joint[0]?.customerId, payable = payer ? await leaseInvoices(db, payer) : null, renewal = record && lastRenewal(record);
  const wanted = resources.find(r => r.id === query.resource);
  const goods = (l: typeof leases[number]) => <>{held(l).map(u => <span key={u.id} style={{ display: "block" }}><Words>{u.resource.name}</Words></span>)}{l.customerIps && <small>自带 IP：{l.customerIps.split("\n").join("、")}</small>}</>;
  const cellsOf = (l: typeof leases[number]) => [
    <Link key="open" href={at({ open: l.id })} scroll={false}><strong><Words>{l.customer.name}</Words></strong></Link>, l.customer.company ? <Words key="company">{l.customer.company}</Words> : "—",
    <span key="resources">{goods(l)}</span>, l.entity.name, <span key="price">{price(l.amount, l.currency)}<small>{cycleName(l.cycleMonths)}</small></span>,
    l.status === "租用中" ? <span key="end">{l.expiresOn}{l.expiresOn < today && l.graceDays !== null && <small>{addDays(l.expiresOn, l.graceDays + 1)} 自动退租</small>}</span> : <span key="end">{l.endedOn}<small>退租</small></span>,
    <span key="state"><Badge>{state(l)}</Badge>{l.status === "租用中" && l.contractState === "未签" && <small>合同未签</small>}{troubles.has(l.id) && <small className="bad-text">{troubles.get(l.id)}</small>}</span>,
    <span key="actions" className="row-actions"><Link href={at({ open: l.id })} scroll={false}>{l.status === "租用中" ? "续费或退租" : "查看历史"}</Link>{l.status === "租用中" && <Link href={at({ edit: l.id })} scroll={false}>编辑</Link>}</span>];
  /** In the order of the first lease of each, which is the one that ends first. */
  const byCustomer = (list: typeof leases) => [...list.reduce((all, l) => all.set(l.customerId, [...all.get(l.customerId) ?? [], l]), new Map<string, typeof leases>()).values()];
  return <><PageHead title="租用服务" description="谁在租用哪些资源、何时到期，以及续费和退租历史。每位用户占一行，有几份租用时可以展开看各主体的明细。"><Link className="btn" href={at({ edit: "new" })} scroll={false}>登记租用</Link></PageHead>
    {query.notice && <p className="notice" role="status">{query.notice}</p>}
    <Tabs label="租用状态" links={Object.entries(views).map(([key, name]) => ({ href: "/leases?" + new URLSearchParams({ ...(key && { view: key }), ...filters }), text: `${name} ${byCustomer(listed.filter(l => inView(l, key))).length}`, active: key === view }))}/>
    <div className="toolbar"><FilterForm className="actions">{view && <input type="hidden" name="view" value={view}/>}
      <select name="type" aria-label="资源类型" defaultValue={type} style={{ width: 140 }}><option value="">全部资源类型</option>{RESOURCE_TYPES.map(t => <option key={t}>{t}</option>)}</select>
      <select name="customer" aria-label="用户" defaultValue={only?.id ?? ""} style={{ width: 190 }}><option value="">全部用户</option>{[...new Map(leases.map(l => [l.customerId, l.customer])).values()].sort((a, b) => a.name.localeCompare(b.name, "zh")).map(c => <option key={c.id} value={c.id}>{c.name + (c.company && "（" + c.company + "）")}</option>)}</select>
      <input type="search" name="q" aria-label="查找租用" defaultValue={search} placeholder="用户、资源、IP 或 VLAN" style={{ width: 200 }}/></FilterForm></div>
    <section className="panel flush"><LeaseTable key={view} headers={["用户", "用户公司", "租用资源", "出租主体", "费用", "到期日期", "状态", "操作"]} empty={view || search || type || only ? "没有符合条件的租用。" : "还没有租用记录。先添加用户和资源，再登记租用。"} rows={byCustomer(listed.filter(l => inView(l, view))).map(group => {
      if (group.length === 1) return { id: group[0].customerId, cells: cellsOf(group[0]) };
      // What is over is only counted while something still runs.
      const running = group.filter(l => l.status === "租用中"), main = running.length ? running : group, first = main[0], days = new Set(main.map(l => l.expiresOn)).size, unsigned = running.filter(l => l.contractState === "未签").length;
      const ending = running.flatMap(l => l.expiresOn < today && l.graceDays !== null ? addDays(l.expiresOn, l.graceDays + 1) : []).sort();
      const sums = [...main.reduce((all, l) => l.amount === null ? all : all.set(`${l.cycleMonths} ${l.currency}`, (all.get(`${l.cycleMonths} ${l.currency}`) ?? 0n) + l.amount), new Map<string, bigint>())];
      return { id: first.customerId, parts: group.map(l => ({ id: l.id, cells: ["", "", ...cellsOf(l).slice(2)] })), cells: [
        <Link key="open" href={"/customers?open=" + first.customerId}><strong><Words>{first.customer.name}</Words></strong></Link>, first.customer.company ? <Words key="company">{first.customer.company}</Words> : "—",
        <span key="resources">{main.map(l => <span key={l.id}>{goods(l)}</span>)}</span>, <span key="owners">{[...new Set(main.map(l => l.entity.name))].map(name => <span key={name} style={{ display: "block" }}>{name}</span>)}</span>,
        sums.length ? <span key="price">{sums.map(([unit, sum]) => <span key={unit} style={{ display: "block" }}>{price(sum, unit.split(" ")[1])}<small>{cycleName(Number(unit.split(" ")[0]))}</small></span>)}</span> : "—",
        running.length ? <span key="end">{first.expiresOn}{days > 1 && <small>最早到期，共 {days} 个日期</small>}{ending.length > 0 && <small className="bad-text">{ending[0]} 自动退租{ending.length > 1 ? `，共 ${ending.length} 份` : ""}</small>}</span> : <span key="end">{main.map(l => l.endedOn ?? "").sort().at(-1)}<small>最近退租</small></span>,
        <span key="state"><Badge>{state(first)}</Badge>{unsigned > 0 && <small>{unsigned} 份合同未签</small>}{main.flatMap(l => troubles.get(l.id) ?? []).map((text, i) => <small key={i} className="bad-text">{text}</small>)}{running.length > 0 && running.length < group.length && <small>另有 {group.length - running.length} 份已退租</small>}</span>,
        running.length > 1 && <Link key="together" href={at({ together: first.customerId })} scroll={false}>一起续费</Link>] };
    })}/></section>
    {query.together && joint.length > 0 && <Drawer key={"together" + query.together} wide title={joint[0].customer.name + "的租用"} description={`租用中 ${joint.length} 份`} closeHref={at()}>
      <Together payable={payable} customerId={query.together} closeHref={at()} leases={joints(joint)}/></Drawer>}
    {id && !record && <Drawer title="找不到这份租用" closeHref={at()}><p>记录可能已被删除，请返回列表核对。</p></Drawer>}
    {editing && <Drawer key={"edit" + query.edit} title={record ? "编辑租用" : "登记租用"} description={record?.customer.name} closeHref={at()}>
      <section>{!record && !customers.length && <p className="notice">还没有用户，请先<Link href="/customers?edit=new">添加用户</Link>。</p>}
        <BusinessForm kind="lease" op="save" id={record?.id} submitLabel={record ? "保存修改" : "登记租用"} cancelHref={at()}>
          {record && <input type="hidden" name="prior" value={record.expiresOn}/>}
          <LeaseFields customers={customers.map(c => ({ id: c.id, name: c.name + (c.company && "（" + c.company + "）") }))} customerName={record?.customer.name}
            resources={resources.filter(r => !record || r.entityId === record.entityId).map(r => ({ id: r.id, name: r.name, type: r.type, entityId: r.entityId, entity: r.entity.name, detail: [r.purpose, r.address !== r.name && r.address, r.spec, r.location].filter(Boolean).join(" · ") }))}
            initial={record ? { customerId: record.customerId, startsOn: record.startsOn, expiresOn: record.expiresOn, cycleMonths: record.cycleMonths, amount: record.amount === null ? "" : fromMinor(record.amount, record.currency), currency: record.currency, deposit: record.deposit === null ? "" : fromMinor(record.deposit, record.currency), contractState: record.contractState, customerIps: record.customerIps,
              graceDays: record.graceDays === null ? "" : String(record.graceDays), reminderDays: record.reminderDays, notes: record.notes, resourceIds: held(record).map(u => u.resourceId) }
              : { customerId: customers.some(c => c.id === query.customer) ? query.customer! : "", startsOn: today, expiresOn: periodEnd(today, 1), cycleMonths: 1, amount: "", currency: wanted?.entity.currency ?? "USD", deposit: "", contractState: "", customerIps: "", graceDays: "3", reminderDays: "7,3,1", notes: "", resourceIds: wanted ? [wanted.id] : [] }}/>
        </BusinessForm></section>
      {record && !record.logs.some(l => !["开通", "变更"].includes(l.action)) && <section><h3>删除</h3><p className="muted">登记错误时可以删除。正常结束请办理退租，以保留历史。</p><DeleteRecord kind="lease" id={record.id} name={record.customer.name + "的租用"}/></section>}
    </Drawer>}
    {id && !editing && record && <Drawer key={"open" + record.id + record.status} wide title={record.customer.name} description={record.entity.name + " 出租"} closeHref={at()}>
      {active && troubles.has(record.id) && <p className="notice warning">{troubles.get(record.id)}。到期日没有改动，仍是 {record.expiresOn}。如果这次续费不作数，请在下面「历史记录」里撤销。</p>}
      <section><Facts items={[["状态", <Badge key="state">{state(record)}</Badge>], ["起止日期", `${record.startsOn} 至 ${record.expiresOn}`], ["费用", `${price(record.amount, record.currency)}，${cycleName(record.cycleMonths)}`],
        ["押金", record.deposit !== null && price(record.deposit, record.currency)], ["合同", record.contractState && <Badge key="contract">{record.contractState}</Badge>], ["客户自带 IP", record.customerIps],
        ["未续费时", active && (record.graceDays === null ? "不自动退租" : `${addDays(record.expiresOn, record.graceDays + 1)} 自动退租`)], ["退租日期", record.endedOn], ["退租原因", record.endReason], ["备注", record.notes && <Notes>{record.notes}</Notes>]]}/>
        <p className="row-actions"><Link href={"/customers?open=" + record.customerId}>用户资料</Link>{active && <Link href={at({ edit: record.id })} scroll={false}>编辑或更换资源</Link>}<Link href={"/bills?edit=new&lease=" + record.id}>开账单</Link>{active && <Link href={"/contracts?draft=1&lease=" + record.id}>生成合同</Link>}{active && siblings > 0 && <Link href={at({ together: record.customerId })} scroll={false}>和另外 {siblings} 份一起续费或开账单</Link>}</p></section>
      {active ? <>
        <section><h3>续费</h3><Renew key={record.expiresOn} lease={{ id: record.id, expiresOn: record.expiresOn, amount: record.amount === null ? "" : fromMinor(record.amount, record.currency), currency: record.currency }} customerId={record.customerId} others={joints(leases.filter(l => l.customerId === record.customerId && l.status === "租用中" && l.id !== record.id))} next={next!} payable={payable}/></section>
        <section><h3>退租</h3><BusinessForm kind="lease" op="end" id={record.id} submitLabel="确认退租" inline><div className="grid">
          <label><span className="required">退租日期</span><input type="date" name="on" required max={today} defaultValue={today}/></label>
          <label>原因<input name="reason" maxLength={200} placeholder="选填"/></label></div><p className="muted">退租后资源立即变为空闲，可以租给其他用户。{record.deposit !== null && record.deposit > 0n && `收过押金 ${price(record.deposit, record.currency)}，请记得与用户结清。`}</p></BusinessForm></section>
      </> : <section><h3>恢复租用</h3><BusinessForm kind="lease" op="resume" id={record.id} submitLabel="恢复租用" inline><div className="grid">
        <label><span className="required">新到期日</span><input type="date" name="expiresOn" required min={today} defaultValue={next! < today ? periodEnd(record.startsOn, record.cycleMonths, today) : next!}/></label></div>
        <p className="muted">原来的资源仍然空闲时，可以按原样恢复。</p></BusinessForm></section>}
      <section><h3>资源</h3><DataTable headers={["资源", "开始", "释放"]} rows={record.uses.map(u => [<Link key="resource" href={"/resources?open=" + u.resourceId}>{u.resource.name}<small>{u.resource.type}</small></Link>, u.startsOn, u.releasedOn ?? "使用中"])}/></section>
      {record.bills.length > 0 && <section><h3>账单</h3><DataTable headers={["编号", "日期", "付款期限", "状态"]} rows={record.bills.map(b => [<Link key="bill" href={"/bills?open=" + b.id}>{b.number}<small>{b.type}</small></Link>, b.issuedOn, b.dueOn ?? "—", <Badge key="state">{billState(b, today)}</Badge>])}/></section>}
      <section><h3>历史记录</h3><DataTable headers={["日期", "操作", "租用期间", "金额", "说明"]} numeric={[3]} rows={record.logs.map(l => [l.date, l.action, l.startsOn && l.expiresOn ? `${l.startsOn} 至 ${l.expiresOn}` : l.expiresOn ? `至 ${l.expiresOn}` : "—", price(l.amount, l.currency), l.detail || l.invoice ? <span key="detail">{l.detail}{l.invoice && <> <Link href={"/whmcs?open=" + l.invoice.id}>查看账单</Link>{invoiceTrouble(l.invoice) && <small className="bad-text">{invoiceTrouble(l.invoice)}</small>}</>}</span> : "—"])}/>
        {renewal && <details><summary>续费点错了？</summary><BusinessForm kind="lease" op="undoRenew" id={record.id} submitLabel="撤销最近一次续费" inline><input type="hidden" name="log" value={renewal.id}/><p className="muted">到期日改回 {addDays(renewal.startsOn!, -1)}{renewal.invoice && `，账单 ${invoiceName(renewal.invoice)} 可以重新关联`}。</p></BusinessForm></details>}</section>
    </Drawer>}
  </>;
}
