import Link from "next/link";
import { ArchiveOrDelete, BusinessForm, Facts } from "@/components/business";
import { DataTable } from "@/components/data-table";
import { ConfirmBusiness } from "@/components/delete-record";
import { Drawer } from "@/components/drawer";
import { Notes } from "@/components/notes";
import { FilterForm } from "@/components/filter-form";
import { Badge, PageHead, Tabs, Words } from "@/components/page";
import { requireUser } from "@/lib/auth";
import { contractStatus, CONTRACT_WARN_DAYS } from "@/lib/business-terms";
import { addDays, todayLocal } from "@/lib/calendar";
import { db } from "@/lib/db";
import { formatMoney, fromMinor } from "@/lib/money";
import { canPreview, FilePreview, fileSize, TermFiles } from "../files/entry-files";
import { DraftForm } from "./draft-form";
import { CurrencyOptions } from "@/components/currency-options";
import { DIRECTIONS, FEE_KINDS } from "@/lib/terms";
import { feeRows } from "@/lib/term-view";
import { ContractFields } from "./fields";

type Query = { open?: string; edit?: string; view?: string; preview?: string; customer?: string; q?: string; notice?: string; error?: string; draft?: string; lease?: string; fee?: string; files?: string; fileError?: string };
const views = { "": "有效", due: "即将到期与已过期", ended: "已终止", archived: "已归档" } as const;

export default async function Contracts({ searchParams }: { searchParams: Promise<Query> }) {
  await requireUser();
  const query = await searchParams, today = todayLocal(), view = Object.hasOwn(views, query.view ?? "") ? query.view as keyof typeof views ?? "" : "", search = typeof query.q === "string" ? query.q.trim().slice(0, 100) : "";
  const customer = typeof query.customer === "string" ? query.customer : "";
  const id = query.edit && query.edit !== "new" ? query.edit : query.open;
  const [found, record, entities, customers, resources, filterable] = await Promise.all([
    db.contract.findMany({ where: search ? { OR: (["title", "number", "ourName", "otherName"] as const).map(key => ({ [key]: { contains: search } })) } : {}, include: { entity: true, customer: true, resources: true, files: { where: { archived: false, term: null } } }, orderBy: [{ expiresOn: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }] }),
    id ? db.contract.findUnique({ where: { id }, include: { billPlans: { select: { id: true, firstDue: true }, orderBy: { createdAt: "asc" } }, recurringItems: { select: { id: true, title: true, firstDue: true }, orderBy: { title: "asc" } }, entity: true, customer: true, resources: { include: { entity: true } }, files: { where: { archived: false, term: null }, orderBy: { uploadedAt: "desc" } } } }) : null,
    query.edit ? db.entity.findMany({ include: { profile: true }, orderBy: [{ type: "asc" }, { name: "asc" }] }) : [],
    query.edit ? db.customer.findMany({ orderBy: { name: "asc" } }) : [],
    query.edit ? db.resource.findMany({ include: { entity: true, uses: { where: { releasedOn: null }, select: { id: true } } }, orderBy: [{ type: "asc" }, { name: "asc" }] }) : [],
    db.customer.findMany({ where: { OR: [{ contracts: { some: {} } }, { id: customer }] }, select: { id: true, name: true, company: true }, orderBy: { name: "asc" } }),
  ]);
  const only = filterable.find(c => c.id === customer), contracts = only ? found.filter(c => c.customerId === only.id) : found;
  const soon = addDays(today, CONTRACT_WARN_DAYS);
  const inView = (c: typeof contracts[number], name: string) => name === "archived" ? c.archived : !c.archived && (name === "ended" ? c.status === "已终止" : c.status === "有效" && (!name || Boolean(c.expiresOn && c.expiresOn <= soon)));
  const state = (c: Parameters<typeof contractStatus>[0]) => contractStatus(c, today);
  const at = (changes: Record<string, string> = {}) => "/contracts?" + new URLSearchParams({ ...(view && { view }), ...(only && { customer: only.id }), ...(search && { q: search }), ...changes });
  const editing = query.edit === "new" || (query.edit && record);
  const party = (c: { name: string; company: string; email: string; phone: string; wechat: string; telegram: string }) => ({ name: c.company || c.name, number: "", address: "", contact: [c.company && c.name, c.email || c.phone || (c.wechat && "微信 " + c.wechat) || c.telegram].filter(Boolean).join("，") });
  const buyer = customers.find(c => c.id === query.customer && !c.archived), none = { name: "", number: "", address: "", contact: "" };
  const fees = record && query.open ? await feeRows(db, record.id, record.billPlans[0]?.firstDue ?? record.recurringItems[0]?.firstDue ?? null, today) : [], fee = fees.find(f => f.id === query.fee), attached = fees.find(f => f.target === query.files);
  const shown = record?.files.find(f => f.id === query.preview) ?? record?.files.find(canPreview);
  return <><PageHead title="合同管理" description="已签订的合同、双方信息、关联资源和合同文件。"><Link className="btn secondary" href="/contracts/templates">合同模板</Link><Link className="btn secondary" href={at({ draft: "1" })} scroll={false}>用模板生成</Link><Link className="btn" href={at({ edit: "new" })} scroll={false}>添加合同</Link></PageHead>
    {query.notice && <p className="notice" role="status">{query.notice}</p>}
    <Tabs label="合同状态" links={Object.entries(views).map(([key, name]) => ({ href: "/contracts?" + new URLSearchParams({ ...(key && { view: key }), ...(only && { customer: only.id }), ...(search && { q: search }) }), text: `${name} ${contracts.filter(c => inView(c, key)).length}`, active: key === view }))}/>
    <div className="toolbar"><FilterForm className="actions">{view && <input type="hidden" name="view" value={view}/>}
      <select name="customer" aria-label="用户" defaultValue={only?.id ?? ""} style={{ width: 200 }}><option value="">全部用户</option>{filterable.map(c => <option key={c.id} value={c.id}>{c.name + (c.company && "（" + c.company + "）")}</option>)}</select>
      <input type="search" name="q" aria-label="查找合同" defaultValue={search} placeholder="合同名称、编号或双方名称" style={{ width: 240 }}/></FilterForm>{only && <Link href={"/customers?open=" + only.id}>用户资料</Link>}</div>
    <section className="panel flush"><DataTable headers={["合同", "我方", "对方", "期限", "关联资源", "文件", "状态", "操作"]} unit="份" empty={search || only ? "没有符合条件的合同。" : view ? "这里没有合同。" : "还没有合同。添加后可上传已签订的文件。"} rows={contracts.filter(c => inView(c, view)).map(c => [
      <Link key="open" href={at({ open: c.id })} scroll={false}><strong>{c.title}</strong>{c.number && <small>{c.number}</small>}</Link>, c.entity.name, <span key="other"><Words>{c.otherName}</Words>{c.customer && <small><Link href={"/customers?open=" + c.customer.id}>{c.customer.name === c.otherName ? "用户资料" : "用户 " + c.customer.name}</Link></small>}</span>,
      <span key="term">{c.startsOn ?? c.signedOn ?? "未填"} 至 {c.expiresOn ?? "长期"}</span>, c.resources.length ? `${c.resources.length} 项` : "—", c.files.length ? `${c.files.length} 份` : <span key="none" className="muted">未上传</span>,
      <Badge key="state">{state(c)}</Badge>, <span key="actions" className="row-actions"><Link href={at({ open: c.id })} scroll={false}>查看</Link><Link href={at({ edit: c.id })} scroll={false}>编辑</Link></span>])}/></section>
    {id && !record && <Drawer title="找不到这份合同" closeHref={at()}><p>记录可能已被删除，请返回列表核对。</p></Drawer>}
    {query.draft && !query.open && !editing && <Drawer title="用模板生成合同" description="按租用和双方资料填好，导出后签字" closeHref={at()}><section><DraftForm lease={query.lease} customer={only?.id} cancelHref={at()}/></section></Drawer>}
    {editing && <Drawer key={"edit" + query.edit} wide title={record ? "编辑合同" : "添加合同"} description={record?.title} closeHref={at()}>
      <section><BusinessForm kind="contract" op="save" id={record?.id} submitLabel={record ? "保存修改" : "保存，下一步上传文件"} cancelHref={at()}><ContractFields
        entities={entities.filter(e => !e.archived || e.id === record?.entityId).map(e => ({ id: e.id, label: e.name, name: e.profile?.fullName || e.name, number: e.profile?.registrationNumber ?? "", address: e.profile?.registeredAddress ?? "", contact: "" }))}
        customers={customers.filter(c => !c.archived || c.id === record?.customerId).map(c => ({ id: c.id, label: c.name + (c.company && "（" + c.company + "）"), ...party(c) }))}
        resources={resources.filter(r => !r.archived || record?.resources.some(x => x.id === r.id)).map(r => ({ id: r.id, name: r.name, type: r.type, entityId: r.entityId, entity: r.entity.name, detail: [r.address !== r.name && r.address, r.location, r.uses.length > 0 && "租用中"].filter(Boolean).join(" · ") }))}
        initial={record ? { title: record.title, number: record.number, entityId: record.entityId, customerId: record.customerId ?? "", ours: { name: record.ourName, number: record.ourNumber, address: record.ourAddress, contact: record.ourContact },
          other: { name: record.otherName, number: record.otherNumber, address: record.otherAddress, contact: record.otherContact }, signedOn: record.signedOn ?? "", startsOn: record.startsOn ?? "", expiresOn: record.expiresOn ?? "",
          amount: record.amount === null || !record.currency ? "" : fromMinor(record.amount, record.currency), currency: record.currency ?? "USD", reminderDays: record.reminderDays, notes: record.notes, resourceIds: record.resources.map(r => r.id) }
          : { title: "", number: "", entityId: "", customerId: buyer?.id ?? "", ours: none, other: buyer ? party(buyer) : none, signedOn: today, startsOn: "", expiresOn: "", amount: "", currency: "USD", reminderDays: "30,7,1", notes: "", resourceIds: [] }}/></BusinessForm></section>
      {record && <ArchiveOrDelete kind="contract" id={record.id} name={record.title} archived={record.archived} note="归档后不再提醒，内容和文件仍可查看。没有上传过文件的合同可以删除。"/>}
    </Drawer>}
    {query.open && !editing && record && <Drawer key={"open" + record.id} wide title={record.title} description={record.number} closeHref={at()}>
      {query.error && <p className="notice" role="alert">{query.error}</p>}
      <section><Facts items={[["状态", <Badge key="state">{state(record)}</Badge>], ["签订日期", record.signedOn], ["期限", `${record.startsOn ?? "未填"} 至 ${record.expiresOn ?? "长期"}`], ["合同金额", record.amount !== null && record.currency && formatMoney(record.amount, record.currency) + " " + record.currency],
        ["终止日期", record.endedOn], ["终止原因", record.endReason]]}/>
        <div className="grid" style={{ marginTop: 18 }}>{([["我方", record.ourName, record.ourNumber, record.ourAddress, record.ourContact], ["对方", record.otherName, record.otherNumber, record.otherAddress, record.otherContact]]).map(([side, name, number, address, contact]) =>
          <div className="party" key={side}><small>{side}</small><strong>{name}</strong>{number && <span>编号 {number}</span>}{address && <span>{address}</span>}{contact && <span>{contact}</span>}</div>)}</div>
        <p className="row-actions"><Link href={at({ edit: record.id })} scroll={false}>编辑合同</Link>{record.billPlans.map((p, i) => <Link key={p.id} href={"/recurring?plan=" + p.id}>每期收款{record.billPlans.length > 1 && ` ${i + 1}`}</Link>)}{record.recurringItems.map(i => <Link key={i.id} href={"/recurring?open=" + i.id}>每期付款{record.recurringItems.length > 1 && `：${i.title}`}</Link>)}{record.status === "有效" && !record.recurringItems.length && <Link href={"/bills?view=plans&plan=new&contract=" + record.id}>按合同新建循环账单</Link>}{record.customer && <Link href={"/customers?open=" + record.customer.id}>用户资料</Link>}</p>
        {record.notes && <Notes>{record.notes}</Notes>}</section>
      <section id="fees"><h3>押金和一次性费用</h3>{fees.length ? <ul className="file-list">{fees.map(f => <li key={f.id}><div><strong>{f.title}</strong><small>{[f.title !== f.kind && f.kind, f.direction, f.withFirst ? "随首期支付" + (f.due ? ` ${f.due}` : "") : f.due, f.notes].filter(Boolean).join(" · ")}</small></div>
          <span className="row-actions"><strong>{formatMoney(f.amount, f.currency)} {f.currency}</strong><Badge>{f.state}</Badge>{f.links.length ? <Link href={"/expenses?files=" + f.links[0].entry.id}>{f.links[0].entry._count.files ? `账单 ${f.links[0].entry._count.files} 份` : "上传账单"}</Link> : <Link href={at({ open: record.id, files: f.target }) + "#files"}>{f.files ? `附件 ${f.files} 份` : "上传附件"}</Link>}<Link href={at({ open: record.id, fee: f.id }) + "#fee"}>编辑</Link></span></li>)}</ul> : <p className="muted">合同里有押金、安装费等只付一次的费用时，在这里登记。</p>}
        {attached && <TermFiles term={attached.target} title={attached.title} currency={attached.currency} back={"/contracts?open=" + record.id} preview={typeof query.preview === "string" ? query.preview : ""} error={typeof query.fileError === "string" ? query.fileError : ""}/>}
        {fee ? <FeeForm key={fee.id}/> : <details key={fees.length} id="fee"><summary>添加费用</summary><FeeForm/></details>}</section>
      {record.body && <section><h3>合同正文</h3>{!record.signedOn && <p className="muted">请核对正文后下载 PDF，双方签字后在这里登记签订日期并上传扫描件。</p>}
        <div className="file-preview"><iframe src={`/api/contracts/${record.id}?preview=1`} title={record.title}/></div>
        <p className="row-actions"><a href={"/api/contracts/" + record.id}>下载 PDF</a></p>
        {!record.signedOn && !record.archived && <><details><summary>修改正文</summary><BusinessForm key={record.body.length} kind="contract" op="body" id={record.id} submitLabel="保存正文" inline><label>正文<textarea name="body" required maxLength={60000} defaultValue={record.body} rows={22}/><small># 开头为标题，## 开头为小标题，- 开头为条目，{"{签字栏}"} 是签字位置。</small></label></BusinessForm></details>
          <BusinessForm kind="contract" op="sign" id={record.id} submitLabel="标为已签订" inline><div className="grid" style={{ marginTop: 14 }}><label><span className="required">签订日期</span><input type="date" name="on" required max={today} defaultValue={today}/></label></div></BusinessForm></>}</section>}
      <section><h3>关联资源</h3>{record.resources.length ? <ul className="file-list">{record.resources.map(r => <li key={r.id}><div><Link href={"/resources?open=" + r.id}>{r.name}</Link><small>{[r.type, r.address !== r.name && r.address, r.location, r.entityId !== record.entityId && "属于 " + r.entity.name].filter(Boolean).join(" · ")}</small></div></li>)}</ul> : <p className="muted">没有关联资源。</p>}</section>
      <section><h3>合同文件</h3>
        {record.files.length > 0 && <ul className="file-list">{record.files.map(f => <li key={f.id} aria-current={f === shown || undefined}><div><strong>{f.title}</strong><small>{f.originalName} · {fileSize(f.size)}</small></div>
          <span className="row-actions">{canPreview(f) && (f === shown ? <span className="muted">预览中</span> : <Link href={at({ open: record.id, preview: f.id })} scroll={false}>预览</Link>)}<a href={"/api/files/" + f.id}>下载</a><Link href={"/files?edit=" + f.id}>管理</Link></span></li>)}</ul>}
        {!record.archived && <form action="/api/files" method="post" encType="multipart/form-data"><input type="hidden" name="contractId" value={record.id}/><input type="hidden" name="entityId" value={record.entityId}/><input type="hidden" name="category" value="合同"/>
          <div className="grid"><label><span className="required">上传已签订的合同</span><input type="file" name="file" required/><small>最大 25 MB。PDF 和图片可以在线预览。</small></label><label>标题<input name="title" maxLength={200} placeholder="留空则使用文件名"/></label></div><p><button>上传</button></p></form>}
        {shown && <FilePreview file={shown}/>}</section>
      {!record.archived && <section><h3>{record.status === "有效" ? "终止合同" : "恢复合同"}</h3>{record.status === "有效" ? <BusinessForm kind="contract" op="end" id={record.id} submitLabel="标为已终止" inline><div className="grid">
        <label><span className="required">终止日期</span><input type="date" name="on" required max={today} defaultValue={record.expiresOn && record.expiresOn < today ? record.expiresOn : today}/></label><label>原因<input name="reason" maxLength={200} placeholder="选填"/></label></div>
        <p className="muted">续签时请编辑到期日期，并上传新文件。终止合同不会自动退租。</p></BusinessForm> : <BusinessForm kind="contract" op="reopen" id={record.id} submitLabel="恢复为有效" inline/>}</section>}
    </Drawer>}
  </>;

  function FeeForm() {
    return <div id={fee && "fee"} style={{ marginTop: 14 }}>{fee && <h4>编辑{fee.title}</h4>}<BusinessForm kind="fee" op="save" id={fee?.id} submitLabel={fee ? "保存修改" : "添加"} cancelHref={fee && at({ open: record!.id })} inline><input type="hidden" name="contractId" value={record!.id}/><div className="grid">
      <label><span className="required">类型</span><select name="feeKind" defaultValue={fee?.kind}>{FEE_KINDS.map(k => <option key={k}>{k}</option>)}</select></label>
      <label>名称<input name="title" maxLength={200} defaultValue={fee?.title} placeholder="留空则用类型，会写在首期账单上"/></label>
      <label><span className="required">金额</span><input name="amount" required inputMode="decimal" defaultValue={fee && fromMinor(fee.amount, fee.currency)}/></label>
      <label>币种<select name="currency" defaultValue={fee?.currency ?? record!.currency ?? "USD"}><CurrencyOptions/></select></label>
      <label>收支方向<select name="direction" defaultValue={fee?.direction ?? (record!.customerId ? "收入" : "支出")}>{DIRECTIONS.map(d => <option key={d}>{d}</option>)}</select></label>
      <label>付款日期<input type="date" name="dueOn" defaultValue={fee && !fee.withFirst ? fee.due ?? "" : ""}/><small>留空表示随首期一起支付。</small></label>
      <label className="wide">备注<input name="notes" maxLength={1000} defaultValue={fee?.notes}/></label></div></BusinessForm>
      {fee && <ConfirmBusiness kind="fee" op="delete" id={fee.id} label="删除这项费用" question={`删除「${fee.title}」？`} danger/>}</div>;
  }
}
