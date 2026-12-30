"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { InvalidRecord } from "@/lib/invalid-record";
import { settleNotices } from "@/lib/notices";
import { endDocument, reopenDocument } from "@/lib/file-periods";
import { todayLocal } from "@/lib/calendar";
import { deleteArchivedFile, fileMetadata, FileInputError, undoRenewal } from "@/lib/files";

export async function updateMetadata(form: FormData) {
  await requireUser();
  const id = String(form.get("id") || "");
  const saved = await db.storedFile.findUnique({where:{id}});
  if (!saved) redirect("/files?error=" + encodeURIComponent("找不到文件"));
  try {
    const metadata = await fileMetadata(form, saved.entityId);
    if (saved.resourceId && metadata.entityId !== saved.entityId) throw new FileInputError("这份文件属于一项资源，请在资源里更改主体。");
    if (saved.contractId && metadata.entityId !== saved.entityId) throw new FileInputError("这份文件属于一份合同，请在合同里更改主体。");
    await db.$transaction(async tx => {
      // One that is moved by hand no longer follows the period it was uploaded for.
      const moved = metadata.expenseId !== saved.expenseId || metadata.recurringId !== saved.recurringId;
      await tx.storedFile.update({where:{id},data:{...metadata,...(moved && {term:null})}});
      await tx.storedFile.updateMany({where:{renewalOfId:id},data:{entityId:metadata.entityId}});
      if (saved.expiresOn !== metadata.expiresOn) await settleNotices(tx,"文件到期",id);
    });
  } catch (error) {
    if (error instanceof FileInputError) redirect("/files?" + new URLSearchParams({edit:id,error:error.message}));
    throw error;
  }
  revalidatePath("/files");
  redirect("/files?notice=" + encodeURIComponent("文件信息已更新"));
}
export async function archiveFile(form: FormData) {
  await requireUser();
  const id = String(form.get("id") || "");
  const archived = form.get("archive") === "1";
  await db.storedFile.update({where:{id}, data:{archived}});
  revalidatePath("/files");
  redirect("/files?notice=" + encodeURIComponent(archived ? "文件已归档" : "文件已恢复"));
}
export async function deleteFile(id: string) {
  await requireUser();
  const result = await deleteArchivedFile(id);
  revalidatePath("/files");
  if (result === "deleted") redirect("/files?archived=1&notice=" + encodeURIComponent("文件已永久删除"));
  redirect("/files?archived=1&error=" + encodeURIComponent(result === "refused"
    ? "只能删除已归档的文件，请刷新后重试" : "记录已删除，但原件未能从磁盘清除，请查看服务日志"));
}
/** Ends a contract. Payments linked to it stop only when asked. */
export async function endFile(_previous: string, form: FormData): Promise<string> {
  await requireUser();
  const value = (key: string) => String(form.get(key) || "").trim(), id = value("id");
  let pending = 0;
  try {
    pending = await db.$transaction(tx => endDocument(tx, id, {on:value("on"),reason:value("reason").slice(0,200),cancelRecurring:value("cancelRecurring") === "on"}, todayLocal()));
  } catch (error) {
    if (error instanceof InvalidRecord) return error.message;
    throw error;
  }
  revalidatePath("/", "layout");
  redirect("/files?" + new URLSearchParams({manage:id,notice:"已终止，各期记录仍可查看" + (pending ? `。关联的周期付款还有 ${pending} 笔待确认支出，请在首页核对` : "")}));
}
export async function reopenFile(form: FormData) {
  await requireUser();
  const id = String(form.get("id") || "");
  await db.$transaction(tx => reopenDocument(tx,id));
  revalidatePath("/", "layout");
  redirect("/files?" + new URLSearchParams({manage:id,notice:"已恢复为有效"}));
}
export async function undoFileRenewal(form: FormData) {
  await requireUser();
  const id = String(form.get("id") || ""), result = await undoRenewal(id, String(form.get("prior") || ""));
  revalidatePath("/", "layout");
  redirect("/files?" + new URLSearchParams({manage:id,...(result === "deleted" ? {notice:"已撤销最近一次续期"} : {error:result === "refused" ? "这份文件已更新，请核对后再撤销" : "已撤销，但上传的文件未能从磁盘清除，请查看服务日志"})}));
}
