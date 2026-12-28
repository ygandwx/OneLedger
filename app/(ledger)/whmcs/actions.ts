"use server";
import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { todayLocal } from "@/lib/calendar";
import { db } from "@/lib/db";
import { InvalidRecord } from "@/lib/invalid-record";
import { bookPayments, changeMethod, type Choice, deleteSite, ignorePayments, keepFee, linkClient, linkPayment, restorePayment, saveGatewayCards, saveSite, syncSite, syncText, testSite, undoPayment } from "@/lib/whmcs";

/** Every form of the WHMCS pages. Returns the problem to show beside the form, or goes back to the list named in `back` unless told to `stay`. */
export async function submitWhmcs(_previous: string, form: FormData): Promise<string> {
  await requireUser();
  const value = (key: string) => String(form.get(key) ?? "").trim(), op = value("op"), id = value("id");
  const back = new URLSearchParams(value("back"));
  try {
    const choices = (() => { try { const list = JSON.parse(value("choices") || "[]"); return (Array.isArray(list) ? list : []).slice(0, 20000).map((c): Choice => ({ id: String(c.id), cardId: String(c.cardId), categoryId: String(c.categoryId), ...(typeof c.fee === "string" && { fee: c.fee.slice(0, 40) }) })); } catch { return []; } })();
    let notice = "";
    if (op === "save") {
      const site = await db.$transaction(tx => saveSite(tx, id, form, todayLocal()));
      back.set("edit", site.id);
      // Saved either way, so that nothing has to be typed again after a problem at the other end.
      try { notice = `连接正常，${await testSite(site)}。请在下面为每种支付方式选择收款账户，再点「立即同步」`; }
      catch (error) { if (!(error instanceof InvalidRecord)) throw error; back.set("problem", "设置已保存，但连接没有成功。" + error.message); }
    } else if (op === "cards") { await db.$transaction(tx => saveGatewayCards(tx, id, form)); notice = "收款账户和手续费已保存"; back.delete("edit"); }
    else if (op === "sync") { notice = "同步完成：" + syncText(await syncSite(id)); back.delete("edit"); }
    else if (op === "book") notice = `已入账 ${await bookPayments(choices)} 笔`;
    else if (op === "ignore") notice = `已忽略 ${await db.$transaction(tx => ignorePayments(tx, choices.map(c => c.id)))} 笔`;
    else if (op === "method") await db.$transaction(tx => changeMethod(tx, choices.map(c => c.id), value("method")));
    else if (op === "fee") await db.$transaction(tx => keepFee(tx, id, value("fee")));
    else if (op === "link") { await db.$transaction(tx => linkPayment(tx, id, value("expenseId"))); notice = "已对应到原有的收入，没有重复入账"; }
    else if (op === "restore") { await db.$transaction(tx => restorePayment(tx, id)); notice = "已恢复到待入账"; }
    else if (op === "undo") { await db.$transaction(tx => undoPayment(tx, id)); notice = "已撤销，退回待入账"; }
    else if (op === "seen") { await db.whmcsPayment.update({ where: { id }, data: { alert: "" } }); notice = "已标为核对过"; }
    else if (op === "client") notice = await db.$transaction(tx => linkClient(tx, id, value("customerId")));
    else if (op === "delete") { notice = `已删除站点「${await db.$transaction(tx => deleteSite(tx, id))}」，已入账的收入不受影响`; back.delete("edit"); }
    else throw new InvalidRecord("无效操作");
    if (notice) back.set("notice", notice);
  } catch (error) {
    if (error instanceof InvalidRecord) { revalidatePath("/", "layout"); return error.message; }
    const code = error instanceof Prisma.PrismaClientKnownRequestError ? error.code : "";
    if (code === "P2025") return "找不到这条记录，请刷新核对";
    if (code === "P2002") return "记录刚刚变化，请刷新核对";
    throw error;
  }
  revalidatePath("/", "layout");
  // Going to the page anew would drop what is typed in the other rows.
  if (value("stay")) return "";
  redirect("/whmcs?" + back);
}
