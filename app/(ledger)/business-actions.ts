"use server";
import { Prisma } from "@prisma/client";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { archiveBusiness, deleteBusiness, deleteLease, endContract, endLease, mergeResource, renewLease, resumeLease, saveContract, saveCustomer, saveLease, saveResource, splitResource } from "@/lib/business";
import { todayLocal } from "@/lib/calendar";
import { db } from "@/lib/db";
import { InvalidRecord } from "@/lib/invalid-record";

const pages = { customer: "/customers", resource: "/resources", lease: "/leases", contract: "/contracts" } as const;
type Kind = keyof typeof pages;

/** Every form of the business pages. Returns the problem to show beside the form, or goes back to the list with the record open. */
export async function submitBusiness(_previous: string, form: FormData): Promise<string> {
  await requireUser();
  const value = (key: string) => String(form.get(key) ?? "").trim();
  const kind = value("kind") as Kind, op = value("op"), id = value("id"), today = todayLocal();
  if (!Object.hasOwn(pages, kind)) return "无效操作";
  let open = id, notice = "已保存";
  try {
    await db.$transaction(async tx => {
      if (op === "save") {
        const saved = kind === "customer" ? await saveCustomer(tx, id, form) : kind === "resource" ? await saveResource(tx, id, form)
          : kind === "lease" ? await saveLease(tx, id, form, today) : await saveContract(tx, id, form);
        open = saved.id;
        if (!id) notice = kind === "lease" ? "已登记租用" : "已添加";
      } else if (op === "end" && kind === "lease") {
        await endLease(tx, id, value("on"), value("reason").slice(0, 200), today); notice = "已退租，资源已释放";
      } else if (op === "renew" && kind === "lease") notice = "已续费至 " + await renewLease(tx, id, form, today);
      else if (op === "resume" && kind === "lease") { await resumeLease(tx, id, form, today); notice = "已恢复租用"; }
      else if (op === "split" && kind === "resource") { const parts = await splitResource(tx, id, form); notice = `已拆出 ${parts.length} 个子网：${parts[0]}` + (parts.length > 1 ? ` 至 ${parts.at(-1)}` : ""); }
      else if (op === "merge" && kind === "resource") { const { merged, archived } = await mergeResource(tx, id); notice = `已合并 ${merged} 个子网` + (archived ? `，其中 ${archived} 个有历史或填写过资料，已归档保留` : ""); }
      else if (op === "end" && kind === "contract") { await endContract(tx, id, value("on"), value("reason").slice(0, 200), today); notice = "合同已终止"; }
      else if (op === "reopen" && kind === "contract") { await tx.contract.update({ where: { id }, data: { status: "有效", endedOn: null, endReason: "" } }); notice = "合同已恢复为有效"; }
      else if ((op === "archive" || op === "restore") && kind !== "lease") {
        await archiveBusiness(tx, kind, id, op === "archive"); notice = op === "archive" ? "已归档" : "已恢复"; open = "";
      } else if (op === "delete") {
        if (kind === "lease") { await deleteLease(tx, id); notice = "已删除这份租用"; } else notice = "已删除「" + await deleteBusiness(tx, kind, id) + "」";
        open = "";
      } else throw new InvalidRecord("无效操作");
    });
  } catch (error) {
    if (error instanceof InvalidRecord) return error.message;
    const code = error instanceof Prisma.PrismaClientKnownRequestError ? error.code : "";
    if (code === "P2002") return "所选资源刚被租用，请刷新核对";
    if (code === "P2025") return "找不到这条记录，请刷新核对";
    if (code === "P2003") return "该记录仍有关联资料，请改用归档";
    throw error;
  }
  revalidatePath("/", "layout");
  redirect(pages[kind] + "?" + new URLSearchParams({ ...(open && { open }), notice }));
}
