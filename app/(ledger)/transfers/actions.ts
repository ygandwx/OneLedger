"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { PETTY_TYPE } from "@/lib/records";
import { fundKind, readTransfer, TRANSFER_PURPOSES } from "@/lib/transfer";

function transferChanged() {
  for (const path of ["/transfers", "/intercompany", "/petty-cash", "/reports", "/"]) revalidatePath(path);
}

export async function saveTransfer(id: string | null, _: string, form: FormData) {
  await requireUser();
  try {
    const data = readTransfer(form);
    await db.$transaction(async tx => {
      const current = id ? await tx.transfer.findFirst({ where: { id, deleted: false } }) : null;
      if (id && !current) throw new Error("这笔转账已删除");
      const cards = await tx.card.findMany({ where: { id: { in: [data.fromCardId, data.toCardId] } } });
      const kept = [current?.fromCardId, current?.toCardId];
      for (const cardId of [data.fromCardId, data.toCardId]) {
        const card = cards.find(c => c.id === cardId);
        if (!card || (card.archived && !kept.includes(cardId))) throw new Error("请选择可用的账户");
      }
      const between = cards.some(c => c.entityId !== cards[0].entityId), wanted = String(form.get("purpose") ?? "");
      const saved = { ...data, purpose: between && TRANSFER_PURPOSES.some(([key]) => key === wanted) ? wanted : "", fundKind: cards.some(c => c.type === PETTY_TYPE) ? fundKind(String(form.get("fundKind") ?? "")) : "" };
      if (id) {
        await tx.transfer.update({ where: { id }, data: saved });
        // Claims stay tied only to money that went to the person who made them.
        await tx.expense.updateMany({ where: { claimTransferId: id, ...(saved.fundKind && saved.fundKind !== "借款" && { NOT: { cardId: saved.toCardId } }) }, data: { claimTransferId: null } });
      }
      else await tx.transfer.create({ data: saved });
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError || error instanceof Prisma.PrismaClientValidationError) return "记录已变化或引用的数据无效，请刷新后重试";
    return error instanceof Error ? error.message : "保存失败，请重试";
  }
  transferChanged();
  redirect("/transfers?notice=" + encodeURIComponent("已保存转账"));
}

export async function removeTransfer(id: string) {
  await requireUser();
  await db.$transaction([db.transfer.updateMany({ where: { id, deleted: false }, data: { deleted: true } }), db.expense.updateMany({ where: { claimTransferId: id }, data: { claimTransferId: null } })]);
  transferChanged();
  redirect("/transfers?notice=" + encodeURIComponent("已移除转账"));
}
