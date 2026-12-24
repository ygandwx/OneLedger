"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { readTransfer } from "@/lib/transfer";

function transferChanged() {
  for (const path of ["/transfers", "/reports", "/"]) revalidatePath(path);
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
      if (id) await tx.transfer.update({ where: { id }, data });
      else await tx.transfer.create({ data });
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
  await db.transfer.updateMany({ where: { id, deleted: false }, data: { deleted: true } });
  transferChanged();
  redirect("/transfers?notice=" + encodeURIComponent("已移除转账"));
}
