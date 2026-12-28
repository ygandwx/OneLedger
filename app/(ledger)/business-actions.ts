"use server";
import { Prisma } from "@prisma/client";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { archiveBusiness, deleteBusiness, deleteLease, endContract, endLease, mergeResource, renewLease, resumeLease, saveContract, saveCustomer, saveLease, saveResource, splitResource } from "@/lib/business";
import { todayLocal } from "@/lib/calendar";
import { db } from "@/lib/db";
import { reviewFilings } from "@/lib/compliance";
import { checkDomain, closeDomain, saveDomain } from "@/lib/domains";
import { InvalidRecord } from "@/lib/invalid-record";
import { checkNetwork, saveAbuse } from "@/lib/network-check";

const pages = { customer: "/customers", resource: "/resources", lease: "/leases", contract: "/contracts", domain: "/domains", abuse: "/resources", compliance: "/compliance" } as const;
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
      if (kind === "abuse") {
        const resource = value("resourceId"); open = resource;
        if (op === "save") { await saveAbuse(tx, id, resource, form); notice = id ? "投诉记录已更新" : "已记录投诉"; }
        else if (op === "delete") { open = (await tx.abuseReport.delete({ where: { id } })).resourceId; notice = "已删除这条投诉记录"; }
        else throw new InvalidRecord("无效操作");
      } else if (kind === "compliance") {
        const added = await reviewFilings(tx, id, form, today);
        notice = added ? `已加入 ${added} 项提醒，可在「周期事项」查看和修改` : "已保存"; open = "";
      } else if (kind === "domain") {
        if (op === "save") open = (await saveDomain(tx, id, form)).id;
        else if (op === "archive" || op === "restore") { await closeDomain(tx, id, false, op === "archive"); notice = op === "archive" ? "已归档" : "已恢复"; open = ""; }
        else if (op === "delete") { notice = "已删除「" + (await closeDomain(tx, id, true)).name + "」"; open = ""; }
        else if (op !== "check") throw new InvalidRecord("无效操作");
      } else if (op === "lookup" && kind === "resource") {
        // The answer comes from outside, so it is fetched once this transaction is over.
      } else if (op === "save") {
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
    // A lookup that fails leaves the record as saved, and says why.
    if (kind === "domain" && (op === "save" || op === "check")) { const problems = await checkDomain(open); notice = (op === "save" ? "已保存" : "已重新查询") + (problems.length ? "。" + problems.join("；") : "，日期已更新"); }
    if (kind === "resource" && op === "lookup") { const problem = await checkNetwork(id); notice = problem ? "部分信息没有查到。" + problem : "已更新公开信息"; }
  } catch (error) {
    if (error instanceof InvalidRecord) return error.message;
    const code = error instanceof Prisma.PrismaClientKnownRequestError ? error.code : "";
    if (code === "P2002") return kind === "domain" ? "已有这个域名，请刷新核对" : "所选资源刚被租用，请刷新核对";
    if (code === "P2025") return "找不到这条记录，请刷新核对";
    if (code === "P2003") return "该记录仍有关联资料，请改用归档";
    throw error;
  }
  revalidatePath("/", "layout");
  redirect(pages[kind] + "?" + new URLSearchParams({ ...(open && { open }), notice }));
}
