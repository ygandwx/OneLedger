"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { addDays } from "@/lib/calendar";
import { convertMinor, isCrypto, isCurrency, normalizeRate, toMinor } from "@/lib/money";
import { isLedgerDate, ledgerToday } from "@/lib/expense-date";
import { ENTRY_INVOICE_STATUSES, ENTRY_STATUSES, entryKind, entryNet } from "@/lib/expense-form";
import { isWallet, paymentError } from "@/lib/payment";
import { isBack } from "@/lib/back";
import { linkPayment, readTarget, refitLinks, settleLinked, unlinkPayment } from "@/lib/terms";
import { lookupRate, syncCoins, syncRates } from "@/lib/rates";

function expenseChanged() {
  for (const path of ["/expenses", "/reports", "/"]) revalidatePath(path);
}

async function readExpense(form: FormData) {
  const field = (name: string) => String(form.get(name) ?? "").trim();
  const kind = entryKind(field("kind")), income = kind === "收入";
  const date = field("date");
  const originalCurrency = field("originalCurrency");
  const bookedCurrency = field("bookedCurrency");
  const status = field("status");
  const invoiceStatus = field("invoiceStatus");
  if (!isLedgerDate(date) || !isCurrency(originalCurrency) || !isCurrency(bookedCurrency)) throw new Error("日期或币种无效");
  if (!ENTRY_STATUSES[kind].includes(status) || !ENTRY_INVOICE_STATUSES[kind].includes(invoiceStatus)) throw new Error("状态无效");
  const originalAmount = toMinor(field("originalAmount"), originalCurrency);
  const fee = toMinor(field("fee") || "0", bookedCurrency);
  const rateOverride = field("rateOverride") ? normalizeRate(field("rateOverride")) : null;
  if (originalCurrency === bookedCurrency && rateOverride && rateOverride !== "1") throw new Error("同币种汇率只能为 1");
  let bookedAmount: bigint;
  if (field("bookedAmount")) {
    bookedAmount = toMinor(field("bookedAmount"), bookedCurrency);
  } else {
    let rate = rateOverride ?? await lookupRate(date, originalCurrency, bookedCurrency);
    if (!rate) {
      // The manual paths remain available offline.
      await Promise.allSettled([syncRates(date), ...([originalCurrency, bookedCurrency].some(isCrypto) ? [syncCoins(date, addDays(date, -7))] : [])]);
      rate = await lookupRate(date, originalCurrency, bookedCurrency);
    }
    if (!rate) throw new Error("缺少交易日汇率，请填写实际入账金额、覆盖汇率或在汇率页补录报价");
    bookedAmount = convertMinor(originalAmount, originalCurrency, bookedCurrency, rate);
  }
  if (originalAmount < 0n || bookedAmount < 0n || fee < 0n) throw new Error("金额和手续费不能为负，退款请使用收支列表中的退款按钮");
  if (status === "已入账" && entryNet({ kind, bookedAmount, fee }) <= 0n) throw new Error(income ? "扣除手续费后的到账金额必须大于零" : "已入账支出的总额必须大于零");
  if (field("counterparty").length > 200) throw new Error((income ? "付款方" : "收款方") + "名称最多 200 个字符");
  return {
    kind, counterparty: field("counterparty"), date, originalCurrency, bookedCurrency, originalAmount, bookedAmount, fee, rateOverride, status, invoiceStatus,
    accountId: field("accountId") || null, websiteId: field("websiteId") || null, cardId: field("cardId") || null, walletId: field("walletId") || null,
    payerId: field("payerId"), ownerId: field("ownerId"), categoryId: field("categoryId"), recurringId: (!income && field("recurringId")) || null,
    orderNumber: field("orderNumber"), notes: field("notes"), settled: form.get("settled") === "on",
  };
}

function friendlyError(error: unknown) {
  if (error instanceof Prisma.PrismaClientKnownRequestError || error instanceof Prisma.PrismaClientValidationError) return "记录已变化或引用的数据无效，请刷新后重试";
  return error instanceof Error ? error.message : "保存失败，请重试";
}

export async function saveExpense(id: string | null, _: string, form: FormData) {
  await requireUser();
  let savedId: string;
  const target = id ? null : readTarget(String(form.get("term") ?? ""));
  try {
    const data = await readExpense(form);
    savedId = await db.$transaction(async tx => {
      const current = id ? await tx.expense.findFirst({ where: { id, deleted: false }, include: { refunds: { where: { deleted: false }, select: { id: true }, take: 1 } } }) : null;
      if (id && !current) throw new Error("这笔记录已删除");
      if (current && current.kind !== data.kind) throw new Error("收入和支出不能互相转换，请另建一笔");
      const income = data.kind === "收入";
      if (current?.refundOfId || current?.refunds.length) throw new Error("此记录已关联退款，请先撤销退款再编辑");
      // Money received in a payment app always lands in its balance.
      if (income) {
        const receiver = data.cardId ? await tx.card.findUnique({ where: { id: data.cardId }, select: { type: true } }) : null;
        data.walletId = isWallet(receiver?.type) ? data.cardId : null;
      }
      const [account, card, wallet, website, payer, owner, category] = await Promise.all([
        data.accountId ? tx.account.findUnique({ where: { id: data.accountId } }) : null,
        data.cardId ? tx.card.findUnique({ where: { id: data.cardId } }) : null,
        data.walletId ? tx.card.findUnique({ where: { id: data.walletId } }) : null,
        data.websiteId ? tx.website.findUnique({ where: { id: data.websiteId } }) : null,
        tx.entity.findUnique({ where: { id: data.payerId } }),
        tx.entity.findUnique({ where: { id: data.ownerId } }),
        tx.category.findUnique({ where: { id: data.categoryId } }),
      ]);
      if (category?.kind !== data.kind) throw new Error("请选择" + data.kind + "分类");
      if (!payer || !owner || (payer.archived && payer.id !== current?.payerId) || (owner.archived && owner.id !== current?.ownerId)) throw new Error("请选择有效的" + (income ? "收款" : "付款") + "和归属主体");
      if (data.accountId && (!account || account.websiteId !== data.websiteId || (account.archived && account.id !== current?.accountId))) throw new Error("账号与网站不匹配或已归档");
      if (!website && (data.websiteId || (!income && !current?.recurringId && !data.counterparty))) throw new Error("请选择网站，或填写收款方");
      if (data.walletId && !wallet) throw new Error("所选支付渠道不存在");
      const invalidPayment = paymentError(card, wallet, Boolean(current && !current.walletId && current.cardId === data.cardId));
      if (invalidPayment) throw new Error(invalidPayment);
      if (!card && (!current?.recurringId || data.cardId)) throw new Error(income ? "请选择收款账户" : "请选择支付账户");
      if ((website?.archived && website.id !== current?.websiteId) || (card?.archived && card.id !== current?.cardId) || (wallet?.archived && wallet.id !== current?.walletId && wallet.id !== current?.cardId)) throw new Error("所选资料已归档");
      if (current?.occurrenceDate && data.recurringId !== current.recurringId) throw new Error("自动生成的支出必须保留其周期事项");
      const saved = id ? await tx.expense.update({ where: { id }, data }) : await tx.expense.create({ data });
      if (current) await refitLinks(tx, saved.id, current);
      if (target) await linkPayment(tx, target, saved.id, "");
      return saved.id;
    });
  } catch (error) { return friendlyError(error); }
  expenseChanged();
  if (target) revalidatePath("/", "layout");
  const back = String(form.get("back") ?? "");
  redirect(form.get("afterSave") === "attach" ? "/expenses?files=" + savedId : target && isBack(back) ? back : "/expenses");
}

export async function refundExpense(id: string) {
  await requireUser();
  let message = "已生成全额退款";
  try {
    await db.$transaction(async tx => {
      const source = await tx.expense.findFirst({ where: { id, deleted: false, status: "已入账", refundOfId: null }, include: { refunds: { where: { deleted: false }, take: 1 } } });
      if (!source || source.refunds.length) throw new Error("该记录已退款或尚未入账");
      await tx.expense.create({ data: {
        kind: source.kind, counterparty: source.counterparty, date: ledgerToday(), payerId: source.payerId, ownerId: source.ownerId, websiteId: source.websiteId,
        accountId: source.accountId, cardId: source.cardId, walletId: source.walletId, categoryId: source.categoryId, refundOfId: source.id,
        recurringId: source.recurringId, orderNumber: source.orderNumber, invoiceStatus: source.invoiceStatus,
        originalAmount: -source.originalAmount, originalCurrency: source.originalCurrency, bookedAmount: -source.bookedAmount,
        bookedCurrency: source.bookedCurrency, fee: -source.fee, status: "已退款", settled: source.settled,
        rateOverride: source.rateOverride, notes: `退回 ${source.date} 的${source.kind}`,
      } });
      await settleLinked(tx, source.id);
    });
  } catch (error) { message = friendlyError(error); }
  expenseChanged();
  redirect("/expenses?notice=" + encodeURIComponent(message));
}

export async function removeExpense(id: string) {
  await requireUser();
  const result = await db.$transaction(async tx => {
    const removed = await tx.expense.updateMany({ where: { id, deleted: false, refunds: { none: { deleted: false } } }, data: { deleted: true } });
    // Taking back a refund makes the entry count again.
    const refund = removed.count ? await tx.expense.findUnique({ where: { id }, select: { refundOfId: true } }) : null;
    if (refund?.refundOfId) await settleLinked(tx, refund.refundOfId);
    if (removed.count) for (const term of await tx.termPayment.findMany({ where: { expenseId: id } })) await unlinkPayment(tx, term.id);
    return removed;
  });
  expenseChanged();
  redirect("/expenses?notice=" + encodeURIComponent(result.count ? "已移除记录" : "请先移除关联的退款"));
}
