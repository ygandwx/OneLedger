import Link from "next/link";
import type { StoredFile } from "@prisma/client";
import { db } from "@/lib/db";
import { FILE_CATEGORIES } from "@/lib/files";
import { INVOICE_CATEGORY } from "@/lib/invoice";
import { formatMoney, isFiat } from "@/lib/money";
import { InvoiceFields } from "./invoice-fields";

export const canPreview = (file: Pick<StoredFile, "mimeType">) => file.mimeType === "application/pdf" || file.mimeType.startsWith("image/");
export const fileSize = (size: number) => size < 1024 * 1024 ? Math.ceil(size / 1024) + " KB" : (size / 1024 / 1024).toFixed(1) + " MB";
export const taxOf = (file: Pick<StoredFile, "taxAmount" | "taxCurrency">) =>
  file.taxAmount != null && file.taxCurrency ? formatMoney(file.taxAmount, file.taxCurrency) + " " + file.taxCurrency : "";

export function FilePreview({ file }: { file: Pick<StoredFile, "id" | "mimeType" | "originalName"> }) {
  const src = `/api/files/${file.id}?preview=1`;
  if (!canPreview(file)) return <p className="muted">这种格式不能在线预览，请下载后查看。</p>;
  // eslint-disable-next-line @next/next/no-img-element -- the original is private and must not pass through an optimizer
  return <div className="file-preview">{file.mimeType === "application/pdf" ? <iframe src={src} title={file.originalName}/> : <img src={src} alt={file.originalName}/>}</div>;
}

/** The attachments of one income or spending record. `base` is the page they are shown on; `preview` picks the one displayed. */
export async function EntryFiles({ expenseId, base, preview }: { expenseId: string; base: string; preview: string }) {
  const files = await db.storedFile.findMany({ where: { expenseId, archived: false }, orderBy: { uploadedAt: "desc" } });
  const shown = files.find(f => f.id === preview) ?? files.find(canPreview);
  if (!files.length) return <p className="muted">还没有发票或附件。</p>;
  return <><ul className="file-list">{files.map(f => <li key={f.id} aria-current={f === shown || undefined}>
      <div><strong>{f.title}</strong><small>{[f.originalName, fileSize(f.size)].join(" · ")}</small>
        <small>{[f.category, f.invoiceNumber && "号码 " + f.invoiceNumber, f.invoiceDate && "开票 " + f.invoiceDate, taxOf(f) && "税额 " + taxOf(f)].filter(Boolean).join(" · ")}</small>
        {(f.sellerName || f.buyerName) && <small>{[f.sellerName && "销售方 " + f.sellerName, f.buyerName && "购买方 " + f.buyerName].filter(Boolean).join(" · ")}</small>}</div>
      <span className="row-actions">{canPreview(f) && (f === shown ? <span className="muted">预览中</span>
        : <Link href={base + (base.includes("?") ? "&" : "?") + "preview=" + f.id} scroll={false}>预览</Link>)}<a href={`/api/files/${f.id}`}>下载</a></span></li>)}</ul>
    {shown && <FilePreview file={shown}/>}</>;
}

export function EntryUpload({ entry, back }: {
  entry: { id: string; originalCurrency: string; owner: { id: string; name: string }; payer: { id: string; name: string } }; back: string;
}) {
  const subjects = [...new Map([entry.owner, entry.payer].map(s => [s.id, s])).values()];
  return <form action="/api/files" method="post" encType="multipart/form-data">
    <input type="hidden" name="expenseId" value={entry.id}/><input type="hidden" name="back" value={back}/>
    <div className="grid">
      <label className="wide"><span className="required">选择文件</span><input type="file" name="file" required/><small>最大 25 MB。PDF 和图片可以在线预览。</small></label>
      <label>标题<input name="title" maxLength={200} placeholder="留空则使用文件名"/></label>
      {subjects.length > 1 ? <label>所属主体<select name="entityId" defaultValue={entry.owner.id}>{subjects.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        : <input type="hidden" name="entityId" value={entry.owner.id}/>}
      <InvoiceFields categories={FILE_CATEGORIES} initialCategory={INVOICE_CATEGORY} initial={{ invoiceNumber: "", invoiceDate: "", taxAmount: "", sellerName: "", buyerName: "",
        taxCurrency: isFiat(entry.originalCurrency) ? entry.originalCurrency : "CNY" }}/>
    </div><p><button>上传</button></p></form>;
}
