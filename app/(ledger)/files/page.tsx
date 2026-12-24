import Link from "next/link";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { FILE_CATEGORIES } from "@/lib/files";
import { INVOICE_CATEGORY } from "@/lib/invoice";
import { fromMinor, isFiat } from "@/lib/money";
import { DataTable } from "@/components/data-table";
import { archiveFile, updateMetadata } from "./actions";
import { DeleteFile } from "./delete-button";
import { InvoiceFields } from "./invoice-fields";
type Query = { entityId?:string; expenseId?:string; recurringId?:string; q?:string; edit?:string; archived?:string; notice?:string; error?:string };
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
    <label>标题<input name="title" maxLength={200} defaultValue={edit?.title} required/></label>
    <label>所属主体<select name="entityId" defaultValue={chosenEntity || ""} required><option value="">请选择</option>{entities.filter(e=>!e.archived || e.id===chosenEntity).map(e=><option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
    <label>到期日<input type="date" name="expiresOn" defaultValue={edit?.expiresOn || ""}/></label>
    <label>关联收支<select name="expenseId" defaultValue={edit?.expenseId || q.expenseId || ""}><option value="">无</option>{expenses.map(e=><option value={e.id} key={e.id}>{e.date} · {e.kind} · {e.website?.name || "线下"} · {e.orderNumber || e.id.slice(-6)}</option>)}</select></label>
    <label>关联周期事项<select name="recurringId" defaultValue={edit?.recurringId || q.recurringId || ""}><option value="">无</option>{items.map(i=><option key={i.id} value={i.id}>{i.title}</option>)}</select></label>
    <InvoiceFields key={edit?.id || "new"} categories={FILE_CATEGORIES} initialCategory={edit?.category || (q.expenseId ? INVOICE_CATEGORY : "其他")} initial={{
      invoiceNumber:edit?.invoiceNumber || "", invoiceDate:edit?.invoiceDate || "", sellerName:edit?.sellerName || "", buyerName:edit?.buyerName || "",
      taxAmount:edit?.taxAmount != null && edit.taxCurrency ? fromMinor(edit.taxAmount,edit.taxCurrency) : "",
      taxCurrency:[edit?.taxCurrency, expenses.find(e=>e.id===(edit?.expenseId || q.expenseId))?.originalCurrency, entities.find(e=>e.id===chosenEntity)?.currency].find(c=>c && isFiat(c)) || "CNY",
    }}/>
  </div>;
  return <><h1>文件管理</h1>{q.notice && <p role="status">{q.notice}</p>}{q.error && <p role="alert">{q.error}</p>}
    <section className="panel"><h2>{edit ? "编辑文件信息" : "上传文件"}</h2>
    {edit ? <form action={updateMetadata}><input type="hidden" name="id" value={edit.id}/>{fields}<div className="actions"><button>保存</button><Link href="/files">取消</Link></div></form> :
      <form action="/api/files" method="post" encType="multipart/form-data">{fields}<div className="actions"><label>选择文件（最多 25 MB）<input type="file" name="file" required/></label><button>上传</button></div></form>}
    </section><section className="panel"><h2>{hidden ? "已归档文件" : "文件列表"}</h2>
    <div className="actions"><Link href={"/files?"+filters}>{hidden ? "查看使用中的文件" : "查看归档"}</Link>{(q.entityId||q.expenseId||q.recurringId||search) && <Link href="/files">显示全部文件</Link>}</div>
    <form><div className="actions">{(["entityId","expenseId","recurringId"] as const).map(key=>q[key] && <input key={key} type="hidden" name={key} value={q[key]}/>)}{hidden && <input type="hidden" name="archived" value="1"/>}
      <label>查找<input type="search" name="q" maxLength={200} defaultValue={search} placeholder="标题、发票号码、购销方"/></label><button className="secondary">查找</button></div></form>
    <DataTable headers={["标题 / 原文件名","所属主体","分类 / 发票信息","到期日","关联记录","大小","操作"]} rows={files.map(f=>[
      <span key="title">{f.title}<br/><small>{f.originalName}</small></span>, f.entity.name,
      <span key="category">{f.category}{[
        f.invoiceNumber && "号码 "+f.invoiceNumber, f.invoiceDate && "开票 "+f.invoiceDate,
        f.taxAmount != null && f.taxCurrency && "税额 "+f.taxCurrency+" "+fromMinor(f.taxAmount,f.taxCurrency),
        f.sellerName && "销售方 "+f.sellerName, f.buyerName && "购买方 "+f.buyerName,
      ].filter(Boolean).map(line=><small key={String(line)}><br/>{line}</small>)}</span>, f.expiresOn || "—",
      f.expenseId ? <Link key="expense" href={"/expenses/"+f.expenseId}>{f.expense?.kind} · {f.expense?.date}</Link> : f.recurring?.title || "—",
      f.size < 1024*1024 ? Math.ceil(f.size/1024)+" KB" : (f.size/1024/1024).toFixed(1)+" MB",
      <div key="actions" className="actions">{(f.mimeType==="application/pdf"||f.mimeType.startsWith("image/"))&&<a target="_blank" rel="noreferrer" href={"/api/files/"+f.id+"?preview=1"}>预览</a>}<a href={"/api/files/"+f.id}>下载</a><Link href={"/files?edit="+f.id}>编辑</Link>
      <form action={archiveFile}><input type="hidden" name="id" value={f.id}/><input type="hidden" name="archive" value={hidden?"0":"1"}/><button className="secondary">{hidden?"恢复":"归档"}</button></form>{hidden && <DeleteFile id={f.id} title={f.title}/>}</div>
    ])}/></section></>;
}
