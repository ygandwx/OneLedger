"use server"
import { redirect } from "next/navigation"
import { revalidatePath } from "next/cache"
import { db } from "@/lib/db"
import { requireUser } from "@/lib/auth"
import { isCurrency, toMinor } from "@/lib/money"
import { todayLocal, validDate } from "@/lib/calendar"
import { InvalidRecord } from "@/lib/invalid-record"
import { settleNotices } from "@/lib/notices"
import { listFilters } from "@/lib/item-sorts"
import { inLedger } from "@/lib/terms"
import { cancelItem, finishItem, pauseItem, profileDiffers, resumeItem, unrecorded } from "@/lib/recurring-lifecycle"
import { FREQUENCIES, ITEM_TYPES, itemPage } from "@/lib/recurrence-dates"

const field = (form: FormData, name: string) => String(form.get(name) || "").trim()
function invalidOn(page: string, message: string, id: string): never {
  const query = new URLSearchParams({ error: message, ...(id ? { edit: id } : { new: "1" }) })
  redirect(page + "?" + query)
}
export async function saveRecurring(form: FormData) {
  await requireUser()
  const id = field(form,"id")
  const old = id ? await db.recurringItem.findUnique({ where: { id } }) : null
  const type = field(form,"type"), invalid: (message: string, id: string) => never = (message, at) => invalidOn(itemPage(old?.type ?? type), message, at)
  if (id && !old) invalid("找不到该事项", "")
  const title = field(form,"title"), frequency = field(form,"frequency")
  const nextDue = field(form,"nextDue"), days = field(form,"reminderDays").split(/[,，\s]+/).filter(Boolean)
  const intervalMonths = frequency === "每 N 月" ? Number(field(form,"intervalMonths")) : 1
  if (!title || !ITEM_TYPES.some(t => t === type) || !FREQUENCIES.some(f => f === frequency) ||
    !validDate(nextDue)) invalid("请检查标题、周期和到期日期", id)
  if (!Number.isInteger(intervalMonths) || intervalMonths < 1 || intervalMonths > 1200) invalid("每 N 月的间隔须在 1 至 1200 之间", id)
  if (!days.length || days.some(day => !/^\d{1,3}$/.test(day) || Number(day) > 365)) invalid("提醒天数须为 0 至 365 的整数，用逗号分隔", id)
  const entityId = field(form,"entityId"), accountId = field(form,"accountId") || null, cardId = field(form,"cardId") || null
  let websiteId = field(form,"websiteId") || null
  const [entity, account, card] = await Promise.all([db.entity.findUnique({ where: { id: entityId } }),
    accountId ? db.account.findUnique({ where: { id: accountId } }) : null, cardId ? db.card.findUnique({ where: { id: cardId } }) : null])
  if (!entity || (entity.archived && entityId !== old?.entityId)) invalid("请选择可用的所属主体", id)
  if (accountId && (!account || (account.archived && accountId !== old?.accountId))) invalid("请选择可用账号", id)
  if (cardId && (!card || (card.archived && cardId !== old?.cardId))) invalid("请选择可用支付账户", id)
  if (account && websiteId && websiteId !== account.websiteId) invalid("账号与网站不匹配", id)
  websiteId = websiteId || account?.websiteId || null
  if (websiteId) {
    const site = await db.website.findUnique({ where: { id: websiteId } })
    if (!site || (site.archived && old?.websiteId !== websiteId)) invalid("请选择可用网站", id)
  }
  const amountText = field(form,"amount")
  // Snapshot the monetary unit once an amount is stored. A reminder with no amount may follow the subject's current default.
  const currency = field(form,"currency") || (amountText ? field(form,"displayedDefault") || entity.currency : null)
  if (currency && !isCurrency(currency)) invalid("币种无效", id)
  let amount: bigint | null = null
  if (amountText) {
    if (!currency) invalid("填写预计金额时请选择币种", id)
    try { amount = toMinor(amountText, currency) } catch { invalid("预计金额无效，请检查小数位数及金额范围", id) }
    if (amount < 0n) invalid("预计支出金额不能小于零", id)
  }
  const contractId = field(form,"contractId") || null, firstDue = field(form,"firstDue") || null, coversFrom = field(form,"coversFrom") || null
  if (contractId && !await db.contract.count({ where: { id: contractId, entityId } })) invalid("合同属于其他主体，请重新选择", id)
  if (firstDue && (!validDate(firstDue) || firstDue > nextDue)) invalid("首期付款日不能晚于下次到期日", id)
  if (coversFrom && !validDate(coversFrom)) invalid("首期的起算日期无效", id)
  const laterText = field(form,"laterAmount"), laterFrom = field(form,"laterFrom") || null
  if (Boolean(laterText) !== Boolean(laterFrom) || (laterFrom && !validDate(laterFrom))) invalid("调价须同时填写起始日期和金额", id)
  let laterAmount: bigint | null = null
  if (laterText) {
    if (!currency) invalid("填写调整后的金额时请选择币种", id)
    try { laterAmount = toMinor(laterText, currency) } catch { invalid("调整后的金额无效，请检查小数位数及金额范围", id) }
    if (laterAmount < 0n) invalid("调整后的金额不能小于零", id)
  }
  const data = { title, type, contractId, firstDue: firstDue ?? old?.firstDue ?? nextDue, coversFrom, laterAmount, laterFrom, frequency, nextDue, intervalMonths, entityId, websiteId, accountId, cardId, amount, currency,
    anchorDay: nextDue === old?.nextDue ? old.anchorDay : Number(nextDue.slice(8)),
    reminderDays: [...new Set(days.map(Number))].sort((a,b) => b-a).join(","), autoGenerate: form.get("autoGenerate") === "on", notes: field(form,"notes") }
  if (old) {
    const edited = await db.recurringItem.updateMany({ where: { id, nextDue: field(form,"priorDue") }, data })
    if (!edited.count) invalid("到期日已更新，请刷新核对后再保存", id)
    if (old.nextDue !== nextDue) await settleNotices(db, "周期事项", id)
  } else await db.recurringItem.create({ data })
  revalidatePath("/")
  redirect(itemPage(type))
}
export async function finishOccurrence(form: FormData) {
  await requireUser()
  const id = field(form,"id"), item = await db.recurringItem.findUnique({ where: { id }, select: { type: true } })
  const due = field(form,"priorDue"), done = await db.$transaction(tx => finishItem(tx, id, due, todayLocal()))
  const after = done ? await db.recurringItem.findUnique({ where: { id }, include: { logs: true, payments: { where: inLedger, select: { due: true } }, expenses: { where: inLedger.expense, select: { occurrenceDate: true } } } }) : null
  const differs = after ? await profileDiffers(db, after) : ""
  const notice = !after ? "" : `已完成「${after.title}」${due} 这一期` + (unrecorded(after).includes(due) ? "。这一期还没有登记支出，请在「待处理」里录入账单" : "") + (differs && "。" + differs) + "。点错了可以在「每期明细」里撤销"
  revalidatePath("/", "layout")
  redirect(field(form,"from") === "home" ? "/" + (notice && "?" + new URLSearchParams({ notice })) : itemPage(item?.type ?? "") + "?" + new URLSearchParams([...new URLSearchParams(listFilters(field(form,"keep"))), ...(notice ? [["notice", notice]] : [])]))
}
/** Pauses, resumes or cancels an item, and keeps what was done in its history. */
export async function handleItem(_previous: string, form: FormData): Promise<string> {
  await requireUser()
  const id = field(form,"id"), op = field(form,"op"), today = todayLocal(), reason = field(form,"reason").slice(0, 200)
  let notice = ""
  try {
    await db.$transaction(async tx => {
      if (op === "pause") { await pauseItem(tx, id, reason, today); notice = "已暂停，恢复前不再提醒和记账" }
      else if (op === "resume") { await resumeItem(tx, id, field(form,"nextDue"), today); notice = "已恢复，暂停期间不补记" }
      else if (op === "cancel") {
        const pending = await cancelItem(tx, id, { on: field(form,"on"), reason, serviceUntil: field(form,"serviceUntil") }, today)
        notice = "已取消，可在“已结束”中查看" + (pending ? `。还有 ${pending} 笔待确认支出，这一期可能已扣款，请在首页核对` : "")
      } else throw new InvalidRecord("请选择处理方式")
    })
  } catch (error) {
    if (error instanceof InvalidRecord) return error.message
    throw error
  }
  const item = await db.recurringItem.findUnique({ where: { id }, select: { type: true } })
  revalidatePath("/", "layout")
  redirect(itemPage(item?.type ?? "") + "?" + new URLSearchParams({ notice }))
}
