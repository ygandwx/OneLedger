import type { Prisma } from "@prisma/client";
import { BILL_TYPES, billTotals, LANGUAGES, TO_FILL_IN } from "./bill-terms";
import { readField, readMoney, readReminderDays } from "./business";
import { cycleName, periodEnd } from "./business-terms";
import { addDays, validDate } from "./calendar";
import { InvalidRecord } from "./invalid-record";
import { settleNotices } from "./notices";

type Tx = Prisma.TransactionClient;
export const BILL_NOTICE = "账单待收款";

/** The number after the highest one this subject has used this year. */
export function nextNumber(used: string[], year: string) {
  const start = `INV-${year}-`, highest = Math.max(0, ...used.filter(n => n.startsWith(start) && /^\d{1,9}$/.test(n.slice(start.length))).map(n => Number(n.slice(start.length))));
  return start + String(highest + 1).padStart(4, "0");
}

function readLines(text: string, currency: string) {
  let rows: unknown;
  try { rows = JSON.parse(text); } catch { throw new InvalidRecord("账单明细无效，请刷新后重试"); }
  const lines = (Array.isArray(rows) ? rows : []).map(row => ({ description: String(row?.description ?? "").trim(), quantity: String(row?.quantity ?? "").trim(), price: String(row?.unitPrice ?? "").trim() })).filter(row => row.description || row.price);
  if (!lines.length) throw new InvalidRecord("请至少填写一项明细");
  if (lines.length > 100) throw new InvalidRecord("一份账单最多 100 项明细");
  return lines.map(({ description, quantity, price }) => {
    if (!description || description.length > 500) throw new InvalidRecord("请填写每项明细的说明，最多 500 个字");
    if (!/^\d{1,7}(\.\d{1,4})?$/.test(quantity) || !Number(quantity)) throw new InvalidRecord(`「${description.slice(0, 30)}」的数量无效`);
    const unitPrice = readMoney(price, currency);
    if (unitPrice === null) throw new InvalidRecord(`请填写「${description.slice(0, 30)}」的单价`);
    return { description, quantity, unitPrice };
  });
}

/** What a bill says, apart from its number and dates. */
export async function readBill(tx: Tx, form: FormData, old: { entityId: string; customerId: string } | null) {
  const entityId = readField(form, "entityId"), customerId = readField(form, "customerId");
  if (old?.entityId !== entityId && !await tx.entity.count({ where: { id: entityId, archived: false } })) throw new InvalidRecord("请选择开票主体");
  if (old?.customerId !== customerId && !await tx.customer.count({ where: { id: customerId, archived: false } })) throw new InvalidRecord("请选择用户");
  const type = readField(form, "type"), language = readField(form, "language"), currency = readField(form, "currency");
  if (!BILL_TYPES.some(t => t === type) || !LANGUAGES.some(([key]) => key === language)) throw new InvalidRecord("请选择账单类型和语言");
  const lines = readLines(readField(form, "lines", 200000), currency), taxRate = readField(form, "taxRate") || "0";
  if (!/^\d{1,2}(\.\d{1,3})?$/.test(taxRate)) throw new InvalidRecord("税率须为 0 至 99 之间的数字");
  try { billTotals(lines, taxRate); } catch { throw new InvalidRecord("金额超出范围"); }
  const data = { type, language, entityId, customerId, currency, taxRate, taxName: readField(form, "taxName", 40),
    ourName: readField(form, "ourName"), ourNumber: readField(form, "ourNumber", 100), ourAddress: readField(form, "ourAddress", 500), ourContact: readField(form, "ourContact"),
    otherName: readField(form, "otherName"), otherNumber: readField(form, "otherNumber", 100), otherAddress: readField(form, "otherAddress", 500), otherContact: readField(form, "otherContact"),
    payTo: readField(form, "payTo", 2000), notes: readField(form, "notes", 5000), reminderDays: readReminderDays(readField(form, "reminderDays"), "3,1") };
  if (!data.ourName || !data.otherName) throw new InvalidRecord("请填写双方名称");
  return { ...data, lines };
}

export async function saveBill(tx: Tx, id: string, form: FormData) {
  const old = id ? await tx.bill.findUniqueOrThrow({ where: { id }, include: { leases: { select: { id: true } } } }) : null;
  if (old && old.status !== "未付") throw new InvalidRecord("已付或已作废的账单不能修改");
  const { lines, ...said } = await readBill(tx, form, old), { entityId, customerId } = said;
  const leaseIds = old ? old.leases.map(l => l.id) : [...new Set(form.getAll("leaseIds").map(String).filter(Boolean))];
  if (leaseIds.length && await tx.lease.count({ where: { id: { in: leaseIds }, entityId, customerId } }) !== leaseIds.length) throw new InvalidRecord("账单的主体和用户须与租用一致");
  const issuedOn = readField(form, "issuedOn"), dueOn = readField(form, "dueOn") || null;
  if (!validDate(issuedOn) || (dueOn && !validDate(dueOn))) throw new InvalidRecord("请填写有效的日期");
  if (dueOn && dueOn < issuedOn) throw new InvalidRecord("付款期限不能早于账单日期");
  const data = { ...said, issuedOn, dueOn, number: readField(form, "number", 60) };
  if (!data.number) throw new InvalidRecord("请填写账单编号");
  if (await tx.bill.count({ where: { entityId, number: data.number, id: { not: id } } })) throw new InvalidRecord(`这个主体已有编号 ${data.number}，请换一个`);
  if (old) await tx.billLine.deleteMany({ where: { billId: id } });
  const create = lines.map((line, position) => ({ ...line, position }));
  if (!old) return tx.bill.create({ data: { ...data, lines: { create }, leases: { connect: leaseIds.map(lease => ({ id: lease })) } } });
  if (old.dueOn !== dueOn) await settleNotices(tx, BILL_NOTICE, id);
  return tx.bill.update({ where: { id }, data: { ...data, lines: { create } } });
}

/** Paid, void, or open again. None of these touches income: that is recorded when the money arrives. */
export async function setBillStatus(tx: Tx, id: string, status: "未付" | "已付" | "已作废", on: string, note: string, today: string) {
  if (status !== "未付" && (!validDate(on) || on > today)) throw new InvalidRecord("日期无效，且不能晚于今天");
  const from = status === "未付" ? ["已付", "已作废"] : ["未付"];
  const moved = await tx.bill.updateMany({ where: { id, status: { in: from } }, data: status === "未付" ? { status, closedOn: null, closeNote: "" } : { status, closedOn: on, closeNote: note } });
  if (!moved.count) throw new InvalidRecord("账单状态已变化，请刷新核对");
  await settleNotices(tx, BILL_NOTICE, id);
}
export async function deleteBill(tx: Tx, id: string) {
  const { count } = await tx.bill.deleteMany({ where: { id, status: "已作废" } });
  if (!count) throw new InvalidRecord("只能删除已作废的账单");
}

type LeaseInfo = { startsOn: string; expiresOn: string; cycleMonths: number; uses: { resource: { name: string; type: string } }[] };
/** What the next period of a lease covers, worded for a bill. */
export function leaseCharge(lease: LeaseInfo, language: string) {
  const from = addDays(lease.expiresOn, 1), to = periodEnd(lease.startsOn, lease.cycleMonths, lease.expiresOn), names = lease.uses.map(u => u.resource.name);
  const what = names.slice(0, 5).join(language === "en" ? ", " : "、") + (names.length > 5 ? language === "en" ? ` and ${names.length - 5} more` : ` 等 ${names.length} 项` : "");
  return language === "en" ? `Lease of ${what}, ${from} to ${to}` : `租用 ${what}，${from} 至 ${to}（${cycleName(lease.cycleMonths)}）`;
}

type Account = { type: string; name: string; accountNumber: string | null; address: string; network: string; accountHolder: string; bankName: string; swift: string; routingNumber: string; bankAddress: string; fpsId: string; bank: { name: string } | null };
/** How to pay into an account, one item a line. A number that is not known leaves a line to write on. */
export function payToText(account: Account, holder: string, language: string) {
  const en = language === "en", line = (zh: string, english: string, value: string | null | undefined) => value ? `${en ? english + ": " : zh + "："}${value.replace(/\s*\n\s*/g, ", ")}` : "";
  if (account.type === "链上钱包") return [line("网络", "Network", account.network), line("收款地址", "Address", account.address || TO_FILL_IN)].filter(Boolean).join("\n");
  return [line("收款方", "Beneficiary", account.accountHolder || holder), line("开户银行", "Bank", account.bankName || (account.bank?.name ?? account.name)), line("SWIFT/BIC", "SWIFT/BIC", account.swift), line("路由号码", "Routing number", account.routingNumber), line("银行地址", "Bank address", account.bankAddress), line("账号", "Account number", account.accountNumber || TO_FILL_IN), line("FPS ID", "FPS ID", account.fpsId)].filter(Boolean).join("\n");
}
