import Link from "next/link";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { FILE_CATEGORIES } from "@/lib/files";
import { INVOICE_CATEGORY } from "@/lib/invoice";
import { formatMoney, fromMinor, isFiat } from "@/lib/money";
import { DataTable } from "@/components/data-table";
import { Drawer } from "@/components/drawer";
import { PageHead } from "@/components/page";
import { archiveFile, updateMetadata } from "./actions";
import { DeleteFile } from "./delete-button";
import { InvoiceFields } from "./invoice-fields";
type Query = { new?:string; entityId?:string; expenseId?:string; recurringId?:string; q?:string; edit?:string; archived?:string; notice?:string; error?:string };
export default async function Files({searchParams}:{searchParams:Promise<Query>}) {
  await requireUser();
  const q = await searchParams;
  const search = typeof q.q === "string" ? q.q.trim().slice(0,200) : "";
  const [files, entities, expenses, items, edit] = await Promise.all([
    db.storedFile.findMany({where:{ archived:q.archived === "1",entityId:q.entityId || undefined, expenseId:q.expenseId || undefined, recurringId:q.recurringId || undefined,
      ...(search && {OR:(["title","originalName","invoiceNumber","sellerName","buyerName"] as const).map(key=>({[key]:{contains:search}}))}) },include:{entity:true,expense:true,recurring:true},orderBy:{uploadedAt:"desc"}}),
    db.entity.findMany({orderBy:{name:"asc"}}),
    db.expense.findMany({where:{deleted:false},select:{id:true,kind:true,date:true,ownerId:true,originalCurrency:true,orderNumber:true,website:{select:{name:true}}},orderBy:[{date:"desc"},{createdAt:"desc"}]}),
    db.recurringItem.findMany({orderBy:{title:"asc"}}),
    q.edit ? db.storedFile.findUnique({where:{id:q.edit}}) : null,
  ]);
  const chosenEntity = edit?.entityId || q.entityId || expenses.find(e=>e.id===q.expenseId)?.ownerId || items.find(e=>e.id===q.recurringId)?.entityId;
  const hidden = q.archived === "1";
  const filters = new URLSearchParams();
  for (const key of ["entityId","expenseId","recurringId"] as const) if(q[key]) filters.set(key,q[key]);
  if (search) filters.set("q",search);
  if (!hidden) filters.set("archived","1");
  const fields = <div className="grid">
    <label className="wide"><span className="required">标题</span><input name="title" maxLength={200} defaultValue={edit?.title} required/></label>
    <label><span className="required">所属主体</span><select name="entityId" defaultValue={chosenEntity || ""} required><option value="">请选择</option>{entities.filter(e=>!e.archived || e.id===chosenEntity).map(e=><option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
    <label>到期日<input type="date" name="expiresOn" defaultValue={edit?.expiresOn || ""}/></label>
    <label>关联收支<select name="expenseId" defaultValue={edit?.expenseId || q.expenseId || ""}><option value="">无</option>{expenses.map(e=><option value={e.id} key={e.id}>{e.date} · {e.kind} · {e.website?.name || "线下"} · {e.orderNumber || e.id.slice(-6)}</option>)}</select></label>
    <label>关联周期事项<select name="recurringId" defaultValue={edit?.recurringId || q.recurringId || ""}><option value="">无</option>{items.map(i=><option key={i.id} value={i.id}>{i.title}</option>)}</select></label>
    <InvoiceFields key={edit?.id || "new"} categories={FILE_CATEGORIES} initialCategory={edit?.category || (q.expenseId ? INVOICE_CATEGORY : "其他")} initial={{
      invoiceNumber:edit?.invoiceNumber || "", invoiceDate:edit?.invoiceDate || "", sellerName:edit?.sellerName || "", buyerName:edit?.buyerName || "",
      taxAmount:edit?.taxAmount != null && edit.taxCurrency ? fromMinor(edit.taxAmount,edit.taxCurrency) : "",
      taxCurrency:[edit?.taxCurrency, expenses.find(e=>e.id===(edit?.expenseId || q.expenseId))?.originalCurrency, entities.find(e=>e.id===chosenEntity)?.currency].find(c=>c && isFiat(c)) || "CNY",
    }}/>
  </div>;
  const base = new URLSearchParams();
  for (const key of ["entityId","expenseId","recurringId","q","archived"] as const) if (q[key]) base.set(key,q[key]);
  const at = (changes: Record<string,string> = {}) => "/files?" + new URLSearchParams([...base, ...Object.entries(changes)]);
  const linked = q.expenseId ? "一笔收支" : q.recurringId ? "一个周期事项" : q.entityId ? entities.find(e=>e.id===q.entityId)?.name : "";
  return <><PageHead title="文件与发票" description="发票、合同、营业执照等，可关联到收支或公司。"><Link className="btn" href={at({new:"1"})} scroll={false}>上传文件</Link></PageHead>
    {q.notice && <p className="notice" role="status">{q.notice}</p>}
    {q.error && !(edit || q.new) && <p className="notice" role="alert">{q.error}</p>}
    {(edit || q.new) && <Drawer key={edit?.id || "new"} title={edit ? "编辑文件信息" : "上传文件"} description={edit?.originalName} closeHref={at()}>
      {q.error && <p className="notice" role="alert">{q.error}</p>}
      {edit ? <form action={updateMetadata}><input type="hidden" name="id" value={edit.id}/>{fields}<div className="form-foot"><button>保存</button><Link className="btn secondary" href={at()} scroll={false}>取消</Link></div></form> :
      <form action="/api/files" method="post" encType="multipart/form-data"><label style={{marginBottom:14}}><span className="required">选择文件</span><input type="file" name="file" required/><small>最大 25 MB。</small></label>{fields}<div className="form-foot"><button>上传</button><Link className="btn secondary" href={at()} scroll={false}>取消</Link></div></form>}
    </Drawer>}
    <div className="toolbar"><form className="actions">{(["entityId","expenseId","recurringId"] as const).map(key=>q[key] && <input key={key} type="hidden" name={key} value={q[key]}/>)}{hidden && <input type="hidden" name="archived" value="1"/>}
      <input type="search" name="q" aria-label="查找文件" maxLength={200} defaultValue={search} placeholder="标题、发票号码、购销方" style={{width:240}}/><button className="secondary">查找</button></form>
      <Link href={"/files?"+filters}>{hidden ? "返回使用中" : "查看已归档"}</Link></div>
    {(linked || search) && <p className="notice">{linked && <>只显示关联{linked}的文件。</>}{search && <>正在查找“{search}”。</>}<Link href="/files">显示全部文件</Link></p>}
    <section className="panel flush"><h2>{hidden ? "已归档文件" : "全部文件"} <small>{files.length} 份</small></h2>
    <DataTable headers={["文件","所属主体","分类与发票信息","到期日","关联记录","操作"]} empty="没有文件" rows={files.map(f=>[
      <span key="title">{f.title}<small>{f.originalName} · {f.size < 1024*1024 ? Math.ceil(f.size/1024)+" KB" : (f.size/1024/1024).toFixed(1)+" MB"}</small></span>, f.entity.name,
      <span key="category">{f.category}{[
        f.invoiceNumber && "号码 "+f.invoiceNumber, f.invoiceDate && "开票 "+f.invoiceDate,
        f.taxAmount != null && f.taxCurrency && "税额 "+f.taxCurrency+" "+formatMoney(f.taxAmount,f.taxCurrency),
        f.sellerName && "销售方 "+f.sellerName, f.buyerName && "购买方 "+f.buyerName,
      ].filter(Boolean).map(line=><small key={String(line)}>{line}</small>)}</span>, f.expiresOn || "—",
      f.expenseId ? <Link key="expense" href={"/expenses/"+f.expenseId}>{f.expense?.kind} · {f.expense?.date}</Link> : f.recurring?.title || "—",
      <div key="actions" className="row-actions">{(f.mimeType==="application/pdf"||f.mimeType.startsWith("image/"))&&<a target="_blank" rel="noreferrer" href={"/api/files/"+f.id+"?preview=1"}>预览</a>}<a href={"/api/files/"+f.id}>下载</a><details className="menu"><summary>更多</summary><div><Link href={at({edit:f.id})} scroll={false}>编辑信息</Link>
      <form action={archiveFile}><input type="hidden" name="id" value={f.id}/><input type="hidden" name="archive" value={hidden?"0":"1"}/><button className="link">{hidden?"恢复":"归档"}</button></form>{hidden && <DeleteFile id={f.id} title={f.title}/>}</div></details></div>
    ])}/></section></>;
}
