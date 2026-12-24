import Link from "next/link";
import type { FilePeriod, RecurringItem, StoredFile } from "@prisma/client";
import { ActionForm } from "@/components/action-form";
import { DataTable } from "@/components/data-table";
import { Badge } from "@/components/page";
import { addDays } from "@/lib/calendar";
import { documentPeriods } from "@/lib/file-periods";
import { endFile, reopenFile } from "./actions";
import { UndoRenewal } from "./delete-button";
import { canPreview } from "./entry-files";

type Document = StoredFile & { periods: FilePeriod[]; renewals: StoredFile[]; recurring: RecurringItem | null };

/** Every period of a document, and what to do when the current one runs out. */
export function DocumentPeriods({ document, today, previewHref, editHref }: {
  document: Document; today: string; previewHref: (id: string) => string; editHref: string;
}) {
  const periods = documentPeriods(document), files = new Map([document, ...document.renewals].map(f => [f.id, f]));
  const ended = document.status !== "有效", linked = document.recurring && ["有效", "暂停"].includes(document.recurring.status) ? document.recurring : null;
  return <>
    {ended && <p className="notice">已于 {document.endedOn} 终止{document.endReason && "：" + document.endReason}</p>}
    <section><h3>各期记录</h3>
      <DataTable headers={["期数", "起止日期", "状态", "文件"]} rows={periods.map(p => { const file = files.get(p.fileId); return [
        `第 ${p.number} 期`, p.startsOn || p.expiresOn ? `${p.startsOn || "未填"} 至 ${p.expiresOn || "长期"}` : "未填日期",
        <Badge key="status">{!p.current ? "已续期" : ended ? "已终止" : p.expiresOn && p.expiresOn < today ? "已过期" : "当前"}</Badge>,
        file ? <span key="file">{p.inherited ? "沿用 " : ""}{file.originalName}<small className="row-actions">{canPreview(file) && <Link href={previewHref(file.id)} scroll={false}>预览</Link>}<a href={"/api/files/" + file.id}>下载</a></small></span> : "—"]; })}/>
      {periods.length > 1 && !ended && !document.archived && <UndoRenewal id={document.id} prior={document.expiresOn ?? ""} hasFile={Boolean(document.currentFileId)}/>}
    </section>
    {document.archived ? <p className="muted">已归档，恢复后才能续期或终止。</p> : ended ? <form action={reopenFile}><input type="hidden" name="id" value={document.id}/><button className="secondary">恢复为有效</button></form> : <>
      <section className="form-divider"><h3>续期</h3>
        {document.expiresOn ? <form action="/api/files" method="post" encType="multipart/form-data">
          <input type="hidden" name="renewOf" value={document.id}/><input type="hidden" name="prior" value={document.expiresOn}/>
          <div className="grid">
            <label>新一期开始日<input type="date" name="startsOn" defaultValue={addDays(document.expiresOn, 1)}/></label>
            <label><span className="required">新到期日</span><input type="date" name="expiresOn" required min={addDays(document.expiresOn, 1)}/></label>
            <label className="wide">续签文件<input type="file" name="file"/><small>选填，最大 25 MB。自动续约没有新文件时留空，沿用上一期的文件。</small></label>
          </div><p><button>续期</button></p></form> : <p className="muted">还没有填写到期日。<Link href={editHref} scroll={false}>编辑信息</Link></p>}
      </section>
      <section className="form-divider"><h3>终止</h3>
        <ActionForm action={endFile} submitLabel="标为已终止" inline><input type="hidden" name="id" value={document.id}/>
          <div className="grid">
            <label><span className="required">终止日期</span><input type="date" name="on" required max={today} defaultValue={document.expiresOn && document.expiresOn < today ? document.expiresOn : today}/></label>
            <label>备注<input name="reason" maxLength={200} placeholder="选填"/></label>
            {linked && <label className="wide"><input type="checkbox" name="cancelRecurring"/>同时取消关联的周期付款“{linked.title}”</label>}
          </div></ActionForm>
      </section></>}
  </>;
}
