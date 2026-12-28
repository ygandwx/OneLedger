import { noteTitle } from "@/lib/notes";
import Link from "next/link";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { FILE_CATEGORIES } from "@/lib/files";
import { FILE_GROUPS, fileDate, fileGroup, filePeriods, groupFiles, periodLabel } from "@/lib/file-groups";
import { termPage } from "@/lib/term-files";
import { INVOICE_CATEGORY } from "@/lib/invoice";
import { formatMoney, fromMinor, isFiat } from "@/lib/money";
import { GroupedTable } from "@/components/data-table";
import { Drawer } from "@/components/drawer";
import { entryNet } from "@/lib/expense-form";
import { archiveFile, updateMetadata } from "./actions";
import { DeleteFile } from "./delete-button";
import { canPreview, FilePreview, fileSize, taxOf } from "./entry-files";
import { DocumentPeriods } from "./document-periods";
import { documentPeriods } from "@/lib/file-periods";
import { todayLocal } from "@/lib/calendar";
import { FilterForm } from "@/components/filter-form";
import { Badge, PageHead, Tabs } from "@/components/page";
import { InvoiceFields } from "./invoice-fields";
type Query = { manage?:string; period?:string; group?:string; preview?:string; category?:string; new?:string; entityId?:string; expenseId?:string; recurringId?:string; q?:string; edit?:string; archived?:string; notice?:string; error?:string };
export default async function Files({searchParams}:{searchParams:Promise<Query>}) {
  await requireUser();
  const q = await searchParams;
  const search = typeof q.q === "string" ? q.q.trim().slice(0,200) : "";
  const category = FILE_CATEGORIES.find(c=>c===q.category) ?? "";
  const scope = { renewalOfId:null, archived:q.archived === "1",entityId:q.entityId || undefined, expenseId:q.expenseId || undefined, recurringId:q.recurringId || undefined,
    ...(search && {OR:[...(["title","originalName","invoiceNumber","sellerName","buyerName"] as const).map(key=>({[key]:{contains:search}})), {renewals:{some:{originalName:{contains:search}}}}]}) };
  const [found, entities, expenses, items, edit, managed, preview] = await Promise.all([
    db.storedFile.findMany({where:scope,include:{entity:true,expense:{include:{website:true}},recurring:true,contract:true,periods:true},orderBy:{uploadedAt:"desc"}}),
    db.entity.findMany({orderBy:{name:"asc"}}),
    db.expense.findMany({where:{deleted:false},select:{id:true,kind:true,date:true,ownerId:true,originalCurrency:true,orderNumber:true,website:{select:{name:true}}},orderBy:[{date:"desc"},{createdAt:"desc"}]}),
    db.recurringItem.findMany({orderBy:{title:"asc"}}),
    q.edit ? db.storedFile.findFirst({where:{id:q.edit,renewalOfId:null}}) : null,
    q.manage ? db.storedFile.findFirst({where:{id:q.manage,renewalOfId:null},include:{periods:true,renewals:true,recurring:true}}) : null,
    q.preview ? db.storedFile.findUnique({where:{id:q.preview}}) : null,
  ]);
  const today = todayLocal();
  const chosenEntity = edit?.entityId || q.entityId || expenses.find(e=>e.id===q.expenseId)?.ownerId || items.find(e=>e.id===q.recurringId)?.entityId;
  const hidden = q.archived === "1";
  const filters = new URLSearchParams();
  for (const key of ["category","entityId","period","group","expenseId","recurringId"] as const) if(q[key]) filters.set(key,q[key]);
  if (search) filters.set("q",search);
  if (!hidden) filters.set("archived","1");
  const fields = <div className="grid">
    <label className="wide"><span className="required">标题</span><input name="title" maxLength={200} defaultValue={edit?.title} required/></label>
    <label><span className="required">所属主体</span><select name="entityId" defaultValue={chosenEntity || ""} required><option value="">请选择</option>{entities.filter(e=>!e.archived || e.id===chosenEntity).map(e=><option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
    <label>开始日<input type="date" name="startsOn" defaultValue={edit?.startsOn || ""}/><small>合同等有期限的文件选填。</small></label>
    <label>到期日<input type="date" name="expiresOn" defaultValue={edit?.expiresOn || ""}/></label>
    <label>提前几天提醒<input name="reminderDays" defaultValue={edit?.reminderDays || "30,7,1"}/><small>填了到期日才会提醒，过期后每天提醒，直到续期或终止。</small></label>
    <label>关联收支<select name="expenseId" defaultValue={edit?.expenseId || q.expenseId || ""}><option value="">无</option>{expenses.map(e=><option value={e.id} key={e.id}>{e.date} · {e.kind} · {e.website?.name || "线下"} · {e.orderNumber || e.id.slice(-6)}</option>)}</select></label>
    <label>关联周期事项<select name="recurringId" defaultValue={edit?.recurringId || q.recurringId || ""}><option value="">无</option>{items.map(i=><option key={i.id} value={i.id}>{i.title}</option>)}</select></label>
    <InvoiceFields key={edit?.id || "new"} categories={FILE_CATEGORIES} initialCategory={edit?.category || (category || (q.expenseId ? INVOICE_CATEGORY : "其他"))} initial={{
      invoiceNumber:edit?.invoiceNumber || "", invoiceDate:edit?.invoiceDate || "", sellerName:edit?.sellerName || "", buyerName:edit?.buyerName || "",
      taxAmount:edit?.taxAmount != null && edit.taxCurrency ? fromMinor(edit.taxAmount,edit.taxCurrency) : "",
      taxCurrency:[edit?.taxCurrency, expenses.find(e=>e.id===(edit?.expenseId || q.expenseId))?.originalCurrency, entities.find(e=>e.id===chosenEntity)?.currency].find(c=>c && isFiat(c)) || "CNY",
    }}/>
  </div>;
  const base = new URLSearchParams();
  for (const key of ["category","entityId","period","group","expenseId","recurringId","q","archived"] as const) if (q[key]) base.set(key,q[key]);
  const at = (changes: Record<string,string> = {}) => "/files?" + new URLSearchParams([...base, ...Object.entries(changes)]);
  const period = typeof q.period === "string" && /^\d{4}(-\d{2})?$/.test(q.period) ? q.period : "";
  const group = fileGroup(q.group);
  const periods = filePeriods(found);
  if (period && !periods.includes(period)) periods.unshift(period);
  const all = found.filter(f=>fileDate(f).startsWith(period));
  const files = category ? all.filter(f=>f.category===category) : all;
  const categoryHref = (value: string) => {
    const next = new URLSearchParams(base);
    if (value) next.set("category",value); else next.delete("category");
    return "/files" + (next.size ? "?" + next : "");
  };
  type File = typeof files[number];
  const entryOf = (f: File) => f.expense && <Link href={"/expenses/"+f.expense.id}>{f.expense.website?.name || f.expense.counterparty || noteTitle(f.expense.notes) || f.expense.kind}
    <small>{f.expense.date} · {f.expense.kind} {formatMoney(entryNet(f.expense),f.expense.bookedCurrency)} {f.expense.bookedCurrency}</small></Link>;
  const groups = groupFiles(files,group).map(g=>({ id:g.id, title:<strong>{g.title}</strong>, aside:<small>{g.files.length} 份</small>, rows:g.files.map(f=>({ id:f.id, cells:[
    <span key="name">{f.title}<small>{f.originalName} · {fileSize(f.size)}</small></span>,
    <span key="category">{f.category}{f.status !== "有效" ? <small>{f.endedOn} 终止 <Badge>已终止</Badge></small> : f.expiresOn && <small>到期 {f.expiresOn}{f.expiresOn < today && <> <Badge>已过期</Badge></>}</small>}{f.periods.length > 0 && <small>共 {f.periods.length + 1} 期</small>}</span>, f.entity.name,
    <span key="date" style={{whiteSpace:"nowrap"}}>{fileDate(f)}</span>,
    entryOf(f) || (f.term && <Link key="term" href={termPage(f.term,f.contractId)}>{f.recurring?.title || f.contract?.title || "循环账单"}<small>{f.term.split(".")[2] ? f.term.split(".")[2]+" 这一期" : "押金和一次性费用"}，还没有收支记录</small></Link>) || (f.contract && <Link key="contract" href={"/contracts?open="+f.contract.id}>{f.contract.title}<small>合同</small></Link>) || f.recurring?.title || <Link key="link" href={at({edit:f.id})} scroll={false}>关联收支</Link>,
    f.invoiceNumber || f.sellerName || f.buyerName || f.taxAmount != null ? <span key="invoice">{f.invoiceNumber}{f.sellerName && <small>销售方 {f.sellerName}</small>}{f.buyerName && <small>购买方 {f.buyerName}</small>}{taxOf(f) && <small>税额 {taxOf(f)}</small>}</span> : "—",
    <div key="actions" className="row-actions">{canPreview(f) && <Link href={at({preview:documentPeriods(f)[0].fileId})} scroll={false}>预览</Link>}<a href={"/api/files/"+documentPeriods(f)[0].fileId}>下载</a>{(f.expiresOn || f.category === "合同" || f.periods.length > 0) && <Link href={at({manage:f.id})} scroll={false}>续期与历史</Link>}<details className="menu"><summary>更多</summary><div><Link href={at({edit:f.id})} scroll={false}>编辑信息</Link>
      <form action={archiveFile}><input type="hidden" name="id" value={f.id}/><input type="hidden" name="archive" value={hidden?"0":"1"}/><button className="link">{hidden?"恢复":"归档"}</button></form>{hidden && <DeleteFile id={f.id} title={f.title}/>}</div></details></div>] })) }));
  const previewed = preview;
  const narrowed = Boolean(q.entityId || period || search || q.group);
  const entry = q.expenseId ? expenses.find(e=>e.id===q.expenseId) : undefined;
  const linked = q.recurringId ? "周期事项“" + (items.find(i=>i.id===q.recurringId)?.title ?? "") + "”" : "";
  return <><PageHead title="文件与发票" description="发票、合同、营业执照等，可关联到收支或公司。"><Link className="btn" href={at({new:"1"})} scroll={false}>上传文件</Link></PageHead>
    {q.notice && <p className="notice" role="status">{q.notice}</p>}
    {q.error && !(edit || q.new || managed) && <p className="notice" role="alert">{q.error}</p>}
    {(edit || q.new) && <Drawer key={edit?.id || "new"} title={edit ? "编辑文件信息" : "上传文件"} description={edit?.originalName} closeHref={at()}>
      {q.error && <p className="notice" role="alert">{q.error}</p>}
      {edit ? <form action={updateMetadata}><input type="hidden" name="id" value={edit.id}/>{fields}<div className="form-foot"><button>保存</button><Link className="btn secondary" href={at()} scroll={false}>取消</Link></div></form> :
      <form action="/api/files" method="post" encType="multipart/form-data"><label style={{marginBottom:14}}><span className="required">选择文件</span><input type="file" name="file" required/><small>最大 25 MB。</small></label>{fields}<div className="form-foot"><button>上传</button><Link className="btn secondary" href={at()} scroll={false}>取消</Link></div></form>}
    </Drawer>}
    {managed && !edit && !q.new && !previewed && <Drawer key={"manage"+managed.id} wide title="续期与历史" description={managed.title} closeHref={at()}>
      {q.error && <p className="notice" role="alert">{q.error}</p>}
      <DocumentPeriods document={managed} today={today} previewHref={id=>at({preview:id})} editHref={at({edit:managed.id})}/></Drawer>}
    {entry && <p className="notice">只显示这笔{entry.kind}的文件：<strong>{entry.date} · {entry.website?.name || entry.orderNumber || "线下"}</strong>。<Link href={"/expenses/"+entry.id}>打开这笔{entry.kind}</Link>　<Link href="/files">显示全部文件</Link></p>}
    {linked && <p className="notice">只显示{linked}的文件。<Link href="/files">显示全部文件</Link></p>}
    {previewed && <Drawer key={"preview"+previewed.id} wide title={previewed.title} description={previewed.originalName+" · "+fileSize(previewed.size)} closeHref={at()}>
      <div className="actions" style={{marginBottom:12}}><a className="btn secondary" href={"/api/files/"+previewed.id}>下载</a>{previewed.renewalOfId ? <Link className="btn secondary" href={at({manage:previewed.renewalOfId})} scroll={false}>查看各期记录</Link> : <Link className="btn secondary" href={at({edit:previewed.id})} scroll={false}>编辑信息</Link>}</div>
      <FilePreview file={previewed}/></Drawer>}
    {!entry && <Tabs label="文件分类" links={["",INVOICE_CATEGORY,...FILE_CATEGORIES.filter(c=>c!==INVOICE_CATEGORY)].map(c=>({
      href:categoryHref(c), text:`${c || "全部"} ${c ? all.filter(f=>f.category===c).length : all.length}`, active:c===category }))}/>}
    {!entry && <FilterForm className="panel">{(["category","recurringId"] as const).map(key=>q[key] && <input key={key} type="hidden" name={key} value={q[key]}/>)}{hidden && <input type="hidden" name="archived" value="1"/>}
      <div className="grid tight" style={{alignItems:"end"}}>
      <label>公司或个人<select name="entityId" defaultValue={q.entityId || ""}><option value="">全部</option>{entities.filter(e=>!e.archived || e.id===q.entityId).map(e=><option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
      <label>时间<select name="period" defaultValue={period}><option value="">全部</option>{periods.map(v=><option key={v} value={v}>{v.length === 4 ? periodLabel(v)+"全年" : periodLabel(v)}</option>)}</select></label>
      <label>分组方式<select name="group" defaultValue={group}>{Object.entries(FILE_GROUPS).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
      <label>查找<input type="search" name="q" maxLength={200} defaultValue={search} placeholder="标题、发票号码、购销方"/></label>
      {narrowed && <div className="actions"><Link className="btn secondary" href={"/files"+(category ? "?"+new URLSearchParams({category}) : "")}>清空条件</Link></div>}</div></FilterForm>}
    <section className="panel flush"><div className="panel-head"><h2>{hidden ? "已归档文件" : category || "全部文件"} <small>{files.length} 份</small></h2>
      <Link href={"/files?"+filters}>{hidden ? "返回使用中" : "查看已归档"}</Link></div>
      {groups.length ? <GroupedTable headers={["文件","分类","所属主体","日期","关联记录","发票信息","操作"]} groups={groups}/> : <div className="empty">{narrowed || category ? "没有符合条件的文件" : "这里还没有文件"}</div>}
      <p className="muted table-note">日期依次取开票日期、交易日期、上传日期。</p></section></>;
}
