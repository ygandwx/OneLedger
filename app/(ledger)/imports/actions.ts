"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { applySettings, type Choice, importRows, setRowState, settingsFrom, undoImport } from "@/lib/imports";
import { InvalidRecord } from "@/lib/invalid-record";

export async function submitImport(_previous: string, form: FormData): Promise<string> {
  await requireUser();
  const id = String(form.get("id") ?? ""), op = String(form.get("op") ?? "");
  let notice = "", batch = id;
  try {
    const choices = (() => { try { const list = JSON.parse(String(form.get("choices") || "[]")); return (Array.isArray(list) ? list : []).slice(0, 5000).map((c): Choice => ({ id: String(c.id), categoryId: String(c.categoryId), ownerId: String(c.ownerId), source: String(c.source) })); } catch { return []; } })();
    await db.$transaction(async tx => {
      if (op === "columns") {
        const found = await tx.importBatch.findUniqueOrThrow({ where: { id }, include: { card: true } }), table: string[][] = JSON.parse(found.table || "[]");
        await applySettings(tx, id, settingsFrom(form, found.card, Math.max(...table.map(r => r.length), 0), table.length)); notice = "已按新的设置重新读取";
      } else if (op === "import") notice = `已入账 ${await importRows(tx, id, choices)} 笔`;
      else if (op === "ignore") notice = `已忽略 ${await setRowState(tx, id, choices.map(c => c.id), "已忽略")} 笔`;
      else if (op === "restore") notice = `已恢复 ${await setRowState(tx, id, [String(form.get("row"))], "待处理")} 笔`;
      else if (op === "undo") { const { undone, kept } = await undoImport(tx, id); notice = `已撤销 ${undone} 笔入账` + (kept ? `，另有 ${kept} 笔已退款或有附件，予以保留` : ""); }
      else if (op === "delete") { await tx.importBatch.delete({ where: { id } }); notice = "已删除这份流水，已入账的记录不受影响"; batch = ""; }
      else throw new InvalidRecord("无效操作");
    }, { timeout: 60000, maxWait: 10000 });
  } catch (error) {
    if (error instanceof InvalidRecord) return error.message;
    if ((error as { code?: string }).code === "P2025") return "找不到这份流水，请刷新核对";
    throw error;
  }
  revalidatePath("/", "layout");
  redirect("/imports?" + new URLSearchParams({ ...(batch && { batch }), notice }));
}
