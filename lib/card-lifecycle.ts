import type { Card, Prisma } from "@prisma/client";
import { readCardNumber } from "@/lib/account-currencies";
import { addDays, validDate } from "@/lib/calendar";
import { InvalidRecord } from "@/lib/invalid-record";
import { settleNotices } from "@/lib/notices";
import { wouldLoseBindingHistory } from "@/lib/record-references";
import { closedCardStatuses } from "@/lib/records";
import { repaymentDates } from "@/lib/recurrence-dates";

type Tx = Prisma.TransactionClient;
type Closing = { on: string; reason: string; outstanding: boolean };

export async function closeBinding(tx: Tx, binding: { id: string; accountId: string; cardId: string; startDate: string; endDate: string | null }, endDate: string) {
  if (await wouldLoseBindingHistory(tx, binding, { ...binding, endDate })) {
    throw new InvalidRecord("此绑定已有结束日后的支出，请核对交易日期后再结束绑定");
  }
  await tx.binding.update({ where: { id: binding.id, endDate: null }, data: { endDate } });
}

/** Everything still charged to one account goes to another from today on. Spending already recorded is untouched. */
export async function moveCharges(tx: Tx, id: string, newId: string, today: string) {
  if (id === newId) throw new InvalidRecord("请选择另一个支付账户");
  if (!await tx.card.count({ where: { id: newId, status: "正常", archived: false } })) throw new InvalidRecord("请选择状态正常的新支付账户");
  const bindings = await tx.binding.findMany({ where: { cardId: id, endDate: null } });
  for (const binding of bindings) {
    await closeBinding(tx, binding, today);
    await tx.binding.create({ data: { cardId: newId, accountId: binding.accountId, startDate: today } });
  }
  // A paused item would otherwise resume on the old card.
  await tx.recurringItem.updateMany({ where: { cardId: id, status: { in: ["有效", "暂停"] } }, data: { cardId: newId } });
  await tx.card.update({ where: { id }, data: { replacementId: newId } });
}

/** The last repayment to be reminded of after a credit card closes with an unpaid bill. */
export function finalRepayment(card: Pick<Card, "type" | "statementDay" | "paymentDay">, today: string) {
  if (card.type !== "信用卡" || !card.paymentDay) return null;
  return repaymentDates(today, addDays(today, 62), card.statementDay, card.paymentDay)[0] ?? null;
}

async function openCard(tx: Tx, id: string) {
  const card = await tx.card.findUnique({ where: { id } });
  if (!card) throw new InvalidRecord("找不到这个支付账户");
  if (["已更换", "已销毁"].includes(card.status)) throw new InvalidRecord("这张卡已标为" + card.status + "，请刷新核对");
  return card;
}

export async function renewCard(tx: Tx, id: string, expiresOn: string, today: string) {
  const card = await openCard(tx, id);
  if (closedCardStatuses.includes(card.status)) throw new InvalidRecord("这张卡已" + card.status.replace(/^已/, "") + "，请先恢复状态");
  if (!validDate(expiresOn) || expiresOn <= today || (card.expiresOn && expiresOn <= card.expiresOn)) throw new InvalidRecord("新有效期须晚于今天和原有效期");
  const status = card.status === "已过期" ? "正常" : card.status;
  await tx.card.update({ where: { id }, data: { expiresOn, status } });
  await tx.cardStatusLog.create({ data: { cardId: id, oldStatus: card.status, newStatus: status, reason: "同卡续期", effectiveOn: today, oldExpiresOn: card.expiresOn, newExpiresOn: expiresOn } });
  await settleNotices(tx, "卡片到期", id);
}

async function closeCard(tx: Tx, card: Card, status: "已更换" | "已销毁", closing: Closing, today: string) {
  if (!validDate(closing.on) || closing.on > today) throw new InvalidRecord("处理日期无效，且不能晚于今天");
  await tx.card.update({ where: { id: card.id }, data: { status, finalPaymentDue: closing.outstanding ? finalRepayment(card, today) : null } });
  await tx.cardStatusLog.create({ data: { cardId: card.id, oldStatus: card.status, newStatus: status, reason: closing.reason, effectiveOn: closing.on } });
  await settleNotices(tx, "卡片到期", card.id);
  await settleNotices(tx, "年费", card.id);
  if (!closing.outstanding) await settleNotices(tx, "信用卡还款", card.id);
}

export async function destroyCard(tx: Tx, id: string, closing: Closing, today: string) {
  await closeCard(tx, await openCard(tx, id), "已销毁", closing, today);
}

export type NewCard = { name: string; number: string; expiresOn: string };
export async function replaceCard(tx: Tx, id: string, next: string | NewCard, closing: Closing, today: string) {
  const old = await openCard(tx, id);
  let newId = next as string;
  if (typeof next !== "string") {
    if (!next.name) throw new InvalidRecord("请填写新卡名称");
    let number: Partial<ReturnType<typeof readCardNumber>> = {};
    try { if (next.number) number = readCardNumber(next.number); } catch (error) { throw new InvalidRecord((error as Error).message + "，也可以只填后四位"); }
    if (next.expiresOn && (!validDate(next.expiresOn) || next.expiresOn <= today)) throw new InvalidRecord("新卡有效期须晚于今天");
    const { entityId, bankId, drawsOnId, type, issuer, currency, extraCurrencies, termsCurrency, creditLimit, statementDay, paymentDay, annualFee, annualFeeDate } = old;
    newId = (await tx.card.create({ data: { entityId, bankId, drawsOnId, type, issuer, currency, extraCurrencies, termsCurrency, creditLimit, statementDay, paymentDay, annualFee, annualFeeDate,
      name: next.name, ...number, expiresOn: next.expiresOn || null } })).id;
  }
  await moveCharges(tx, id, newId, today);
  await closeCard(tx, old, "已更换", closing, today);
  return newId;
}
