"use server";
import { Prisma } from "@prisma/client";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { archiveBusiness, deleteBusiness, deleteLease, endContract, endLease, mergeResource, renewLease, renewLeases, resumeLease, saveContract, saveCustomer, saveLease, saveResource, splitResource, undoLeaseRenewal } from "@/lib/business";
import { deleteBill, saveBill, setBillStatus } from "@/lib/bills";
import { issueBills, resumePlan, savePlan, stopPlan } from "@/lib/bill-plans";
import { todayLocal } from "@/lib/calendar";
import { draftContract, saveContractBody, saveTemplate, signContract } from "@/lib/contracts-draft";
import { db } from "@/lib/db";
import { markNoCost } from "@/lib/recurring-lifecycle";
import { reviewFilings } from "@/lib/compliance";
import { checkDomain, closeDomain, saveDomain } from "@/lib/domains";
import { saveLoan, settleAdvances, sortTransfer } from "@/lib/intercompany";
import { InvalidRecord } from "@/lib/invalid-record";
import { markClaims, movePayees, placePayees, saveClaimCompany, saveFund, savePerson } from "@/lib/petty-cash";
import { saveAbuse } from "@/lib/abuse";
import { checkNetwork } from "@/lib/network-check";
import { isBack } from "@/lib/back";
import { forgetTerm } from "@/lib/term-files";
import { deleteFee, linkPayment, readTarget, saveFee, undoFinish, unlinkPayment } from "@/lib/terms";

const pages = { customer: "/customers", resource: "/resources", lease: "/leases", contract: "/contracts", domain: "/domains", abuse: "/resources", compliance: "/compliance", bill: "/bills", plan: "/bills", template: "/contracts/templates", loan: "/intercompany", term: "/recurring", fee: "/contracts", fund: "/petty-cash" } as const;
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
        if (op === "save") { await saveAbuse(tx, id, resource, form); notice = id ? "滥用记录已更新" : "已添加滥用记录"; }
        else if (op === "delete") { open = (await tx.abuseReport.delete({ where: { id } })).resourceId; notice = "已删除这条滥用记录"; }
        else throw new InvalidRecord("无效操作");
      } else if (kind === "bill") {
        if (op === "save") { open = (await saveBill(tx, id, form)).id; notice = id ? "账单已更新" : "账单已生成，可下载 PDF 发给用户"; }
        else if (op === "paid" || op === "void") { await setBillStatus(tx, id, op === "paid" ? "已付" : "已作废", value("on") || today, value("note").slice(0, 200), today); notice = op === "paid" ? "已标为已付。到账的钱请在「收支明细」另行登记" : "账单已作废"; }
        else if (op === "reopen") { await setBillStatus(tx, id, "未付", "", "", today); notice = "已改回未付"; }
        else if (op === "delete") { await deleteBill(tx, id); notice = "已删除这份账单"; open = ""; }
        else throw new InvalidRecord("无效操作");
      } else if (kind === "plan") {
        const told = (issued: { number: string }[]) => issued.length ? `，并生成账单 ${issued.map(b => b.number).join("、")}` : "";
        if (op === "save") { const { plan, issued } = await savePlan(tx, id, form, today); open = plan.id; notice = "循环账单已保存" + told(issued); }
        else if (op === "stop") { await stopPlan(tx, id); notice = "已停止，不再生成新账单"; }
        else if (op === "resume") notice = "已恢复循环" + told(await resumePlan(tx, id, today));
        else if (op === "delete") { await forgetTerm(tx, `plan.${id}.`); await tx.billPlan.delete({ where: { id } }); notice = "已删除这份循环账单，已生成的账单保留"; open = ""; }
        else throw new InvalidRecord("无效操作");
      } else if (kind === "term") {
        const target = readTarget(value("target"));
        if (op === "link" && target) { const { fees } = await linkPayment(tx, target, value("expenseId"), value("amount"), today); notice = "已关联" + (fees ? `，同时结清 ${fees} 项随首期支付的费用` : ""); }
        else if (op === "nocost") { await markNoCost(tx, id, value("due")); notice = value("due") + " 这一期已标为没有支出"; }
        else if (op === "undo") { await undoFinish(tx, id, value("due"), today); notice = value("due") + " 这一期已恢复为未完成"; }
        else if (op === "unlink") { await unlinkPayment(tx, id, today); notice = "已取消关联，收支记录保留"; }
        else throw new InvalidRecord("无效操作");
        open = "";
      } else if (kind === "fee") {
        open = value("contractId");
        if (op === "save") { await saveFee(tx, id, form); notice = id ? "费用已更新" : "已添加费用"; }
        else if (op === "delete") { open = (await deleteFee(tx, id)).contractId; notice = "已删除这项费用"; }
        else throw new InvalidRecord("无效操作");
      } else if (kind === "loan") {
        open = value("pair");
        if (op === "save") { await saveLoan(tx, id, form, today); notice = id ? "往来记录已更新" : "已记录往来"; }
        else if (op === "settle") notice = `已将 ${await settleAdvances(tx, form.getAll("expenseIds").map(String))} 笔标为已结清`;
        else if (op === "sort") { await sortTransfer(tx, id, value("purpose")); notice = "已归类"; }
        else if (op === "delete") { await tx.entityLoan.delete({ where: { id } }); notice = "已删除这条往来记录"; }
        else throw new InvalidRecord("无效操作");
      } else if (kind === "fund") {
        open = "";
        if (op === "person") { open = (await savePerson(tx, form)).id; notice = "已添加，可以登记领用或借款"; }
        else if (op === "move") { open = (await saveFund(tx, form, today)).id; notice = "已登记，转账记录里也会显示这一笔"; }
        else if (op === "company") { await saveClaimCompany(tx, id, value("name").slice(0, 100)); notice = id ? "名称已更新" : "已新建自定义公司，勾选凭证后可以加入"; }
        else if (op === "dropCompany") notice = `已删除自定义公司「${(await tx.claimCompany.delete({ where: { id } })).name}」，凭证恢复按原收款方显示`;
        else if (op === "dropPayees") notice = `已移出 ${await placePayees(tx, form.getAll("payees").map(String), null)} 个收款方`;
        else if (op === "join") {
          // A name typed again means the company that has it.
          const name = value("name").slice(0, 100), wanted = value("companyId"), company = wanted === "new" ? await tx.claimCompany.findUnique({ where: { name } }) ?? await saveClaimCompany(tx, "", name) : await tx.claimCompany.findUnique({ where: { id: wanted } });
          if (!company) throw new InvalidRecord("请选择自定义公司");
          await movePayees(tx, form.getAll("ids").map(String), company.id);
        } else if (op === "leave") await movePayees(tx, form.getAll("ids").map(String), null);
        else { const count = await markClaims(tx, op, form.getAll("ids").map(String), { on: value("on"), transferId: value("transferId"), note: value("note").slice(0, 200) }, today); notice = `已将 ${count} 笔${op === "accept" ? "标为已报销" : op === "reject" ? "退回，不再计入支出" : "恢复为待报销"}`; }
      } else if (kind === "template") {
        if (op === "save") { await saveTemplate(tx, id, form); notice = "模板已保存"; }
        else if (op === "delete") notice = "已删除「" + (await tx.contractTemplate.delete({ where: { id } })).name + "」";
        else throw new InvalidRecord("无效操作");
        open = "";
      } else if (kind === "contract" && op === "draft") { const { id: made, concerns } = await draftContract(tx, form); open = made; notice = ["合同已生成，请核对正文后导出签字", ...concerns].join("。"); }
      else if (kind === "contract" && op === "body") { await saveContractBody(tx, id, form); notice = "合同正文已更新"; }
      else if (kind === "contract" && op === "sign") { await signContract(tx, id, value("on"), today); notice = "已标为已签订，请上传签好的合同"; }
      else if (kind === "compliance") {
        const added = await reviewFilings(tx, id, form, today);
        notice = added ? `已加入 ${added} 项提醒，可在下面的列表查看和修改` : "已保存"; open = "";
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
        // A renewed contract may set its bills going again.
        if (id && kind === "contract") { const { issued } = await issueBills(tx, today, { contractId: id }); if (issued.length) notice += `，并生成账单 ${issued.map(b => b.number).join("、")}`; }
      } else if (op === "end" && kind === "lease") {
        await endLease(tx, id, value("on"), value("reason").slice(0, 200), today); notice = "已退租，资源已释放";
      } else if (op === "renew" && kind === "lease") notice = "已续费至 " + await renewLease(tx, id, form, today);
      else if (op === "renewMany" && kind === "lease") { notice = `已一起续费 ${await renewLeases(tx, id, form, today)} 份租用`; open = ""; }
      else if (op === "undoRenew" && kind === "lease") notice = "已撤销续费，到期日改回 " + await undoLeaseRenewal(tx, id, value("log"), today);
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
    if (code === "P2002") return kind === "domain" ? "已有这个域名，请刷新核对" : kind === "bill" ? "账单编号已被使用，请换一个" : "所选资源刚被租用，请刷新核对";
    if (code === "P2025") return "找不到这条记录，请刷新核对";
    if (code === "P2003") return kind === "lease" ? "这份租用已开过账单，不能删除，请改为办理退租" : "该记录仍有关联资料，请改用归档";
    throw error;
  }
  revalidatePath("/", "layout");
  // The list is drawn again in place, for the next ones to be ticked.
  if (kind === "fund" && (op === "join" || op === "leave")) return "";
  if (isBack(value("back"))) redirect(value("back") + "&" + new URLSearchParams({ notice }));
  redirect(pages[kind] + "?" + new URLSearchParams({ ...(kind === "plan" ? { view: "plans", ...(open && { plan: open }) } : open && { open }), ...(kind === "abuse" && { abuse: "list" }), notice }));
}
