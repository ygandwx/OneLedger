import { createHash, randomUUID } from "node:crypto";
import type { Card, ImportRow, Prisma } from "@prisma/client";
import { accountCurrencies } from "./account-currencies";
import { addDays } from "./calendar";
import { db } from "./db";
import { InvalidRecord } from "./invalid-record";
import { isCurrency } from "./money";
import { canFundWallet, isWallet } from "./payment";
import { closedCardStatuses } from "./records";
import { columnsProblem, detectColumns, readStatement, type Column, COLUMN_NAMES, type Settings } from "./statement";
import { MAX_TABLE_FILE, readTable } from "./table-file";
import { releaseEntries } from "./terms";

type Tx = Prisma.TransactionClient;
const UNREADABLE = "币种 ";
export const readSettings = (batch: { settings: string }) => JSON.parse(batch.settings) as Settings & { unreadable?: number; shortened?: number; unsureDates?: boolean };

export async function createBatch(file: { name: string; bytes: Buffer }, cardId: string) {
  const card = await db.card.findFirst({ where: { id: cardId, archived: false } });
  if (!card) throw new InvalidRecord("请选择这份流水属于哪个账户");
  if (!file.bytes.length || file.bytes.length > MAX_TABLE_FILE) throw new InvalidRecord("请选择不超过 8 MB 的 CSV 或 Excel 文件");
  const digest = createHash("sha256").update(file.bytes).digest("hex");
  const known = await db.importBatch.findUnique({ where: { cardId_digest: { cardId, digest } } });
  if (known) return { id: known.id, repeated: true };
  const table = readTable(file.bytes), settings = { ...detectColumns(table), currency: card.currency };
  return db.$transaction(async tx => {
    const batch = await tx.importBatch.create({ data: { cardId, digest, fileName: file.name.slice(0, 200) || "流水", table: JSON.stringify(table), settings: JSON.stringify(settings) } });
    if (!columnsProblem(settings.columns)) await applySettings(tx, batch.id, settings);
    return { id: batch.id, repeated: false };
  }, { timeout: 30000 });
}

/** Reads the kept table again with these settings. Only before anything from it has been recorded. */
export async function applySettings(tx: Tx, id: string, settings: Settings) {
  const batch = await tx.importBatch.findUniqueOrThrow({ where: { id } });
  if (!batch.table || await tx.importRow.count({ where: { batchId: id, state: "已入账" } })) throw new InvalidRecord("这份流水已有入账的记录，不能再改列设置。需要时请先撤销入账");
  const problem = columnsProblem(settings.columns);
  if (problem) throw new InvalidRecord(problem);
  const { rows, unreadable, shortened, unsureDates } = readStatement(JSON.parse(batch.table), settings);
  if (!rows.length) throw new InvalidRecord("按这个设置没有读到任何记录，请核对标题行和各列");
  await tx.importRow.deleteMany({ where: { batchId: id } });
  await tx.importRow.createMany({ data: rows.map(row => ({ ...row, batchId: id })) });
  await tx.importBatch.update({ where: { id }, data: { settings: JSON.stringify({ ...settings, unreadable, shortened, unsureDates }) } });
}
export function settingsFrom(form: FormData, card: Pick<Card, "currency" | "extraCurrencies">, width: number, height: number): Settings {
  const columns: Settings["columns"] = {};
  for (const key of Object.keys(COLUMN_NAMES) as Column[]) {
    const value = String(form.get("column:" + key) ?? "");
    if (value !== "" && Number.isInteger(Number(value)) && Number(value) >= 0 && Number(value) < width) columns[key] = Number(value);
  }
  const header = Number(form.get("header")) - 1, order = String(form.get("dateOrder") ?? ""), currency = String(form.get("currency") ?? "");
  if (!Number.isInteger(header) || header < 0 || header >= height) throw new InvalidRecord("标题行超出范围");
  if (!isCurrency(currency)) throw new InvalidRecord("请选择币种");
  return { header, columns, dateOrder: order === "dmy" || order === "mdy" ? order : "", currency: currency || accountCurrencies(card)[0] };
}

type Source = Pick<Card, "id" | "type" | "last4" | "entityId">;
/** The account a payment-app row was really paid from: its balance, or the card named by its last four digits. */
export function fundingOf(card: Pick<Card, "id" | "type">, row: Pick<ImportRow, "kind" | "method">, cards: Source[]): string {
  if (!isWallet(card.type) || row.kind === "收入") return card.id;
  const last4 = /(\d{4})\D*$/.exec(row.method)?.[1], matches = last4 ? cards.filter(c => c.last4 === last4 && canFundWallet(c.type)) : [];
  if (matches.length === 1) return matches[0].id;
  return !last4 && /零钱|余额|balance/i.test(row.method) ? card.id : "";
}

export type Suggestion = { source: string; duplicate: string; categoryId: string; ownerId: string; websiteId: string | null };
/** What each row probably is, going by what is already in the ledger. Nothing here is saved until someone confirms it. */
export async function suggestRows(reader: Tx, card: Card, rows: ImportRow[]): Promise<Map<string, Suggestion>> {
  if (!rows.length) return new Map();
  const days = rows.map(r => r.date).sort(), from = addDays(days[0], -3), to = addDays(days.at(-1)!, 3), names = [...new Set(rows.map(r => r.counterparty).filter(Boolean))], orders = [...new Set(rows.map(r => r.orderNumber).filter(Boolean))];
  // A debit card and the account it draws on are one and the same money, whichever of them an entry names.
  const linked = await reader.card.findMany({ where: { type: "借记卡", drawsOnId: { not: null }, OR: [{ drawsOnId: card.id }, { id: card.id }] }, select: { id: true, drawsOnId: true } });
  const ids = [...new Set([card.id, ...linked.map(c => c.id === card.id ? c.drawsOnId! : c.id)])], mine = { OR: [{ cardId: { in: ids } }, { walletId: card.id }] };
  const [near, sameOrder, transfers, history, websites, cards] = await Promise.all([
    reader.expense.findMany({ where: { deleted: false, date: { gte: from, lte: to }, refundOfId: null, ...mine }, include: { website: true }, orderBy: { date: "asc" } }),
    reader.expense.findMany({ where: { deleted: false, refundOfId: null, orderNumber: { not: "" }, ...mine }, select: { orderNumber: true, date: true, kind: true } }).then(found => new Map(found.filter(e => orders.includes(e.orderNumber)).map(e => [e.kind + e.orderNumber, e.date]))),
    reader.transfer.findMany({ where: { deleted: false, date: { gte: from, lte: to }, OR: [{ fromCardId: { in: ids } }, { toCardId: { in: ids } }] } }),
    reader.expense.findMany({ where: { deleted: false, refundOfId: null, OR: [{ counterparty: { not: "" } }, { websiteId: { not: null } }] }, orderBy: [{ createdAt: "asc" }], select: { kind: true, counterparty: true, websiteId: true, categoryId: true, ownerId: true } }),
    reader.website.findMany({ where: { archived: false } }), reader.card.findMany({ where: { archived: false } }),
  ]);
  const byName = new Map(history.filter(e => names.includes(e.counterparty)).map(e => [e.kind + e.counterparty, e])), bySite = new Map(history.filter(e => e.websiteId).map(e => [e.kind + e.websiteId, e]));
  const usable = new Set((await reader.entity.findMany({ where: { archived: false }, select: { id: true } })).map(e => e.id)), sites = new Set(websites.map(w => w.id));
  const spent = new Set<string>(), result = new Map<string, Suggestion>();
  for (const row of rows) {
    const total = (e: typeof near[number]) => e.kind === "收入" ? e.bookedAmount - e.fee : e.bookedAmount + e.fee, distance = (date: string) => Math.abs(Date.parse(date) - Date.parse(row.date));
    const closest = <T extends { id: string; date: string }>(list: T[]) => list.filter(x => !spent.has(x.id) && distance(x.date) <= 3 * 864e5).sort((a, b) => distance(a.date) - distance(b.date))[0];
    const ordered = row.orderNumber && sameOrder.get(row.kind + row.orderNumber);
    const entry = ordered ? undefined : closest(near.filter(e => e.kind === row.kind && ((e.bookedCurrency === row.currency && total(e) === row.amount) || (e.originalCurrency === row.currency && e.originalAmount === row.amount))));
    const moved = ordered || entry ? undefined : closest(transfers.filter(t => row.kind === "支出" ? ids.includes(t.fromCardId) && t.fromCurrency === row.currency && (t.fromAmount === row.amount || t.fromAmount + t.fee === row.amount) : ids.includes(t.toCardId) && t.toCurrency === row.currency && t.toAmount === row.amount));
    if (entry) spent.add(entry.id);
    if (moved) spent.add(moved.id);
    const known = byName.get(row.kind + row.counterparty), text = (row.counterparty + " " + row.description).toLowerCase();
    const website = known ? websites.find(w => w.id === known.websiteId) : websites.find(w => w.name.length > 1 && text.includes(w.name.toLowerCase())), past = known ?? (website && bySite.get(row.kind + website.id));
    result.set(row.id, { source: fundingOf(card, row, cards), categoryId: past?.categoryId ?? (row.kind === "收入" ? "cat-in-other" : "cat-other"), ownerId: known && usable.has(known.ownerId) ? known.ownerId : card.entityId, websiteId: website && sites.has(website.id) ? website.id : null,
      duplicate: ordered ? `${ordered} 已有相同流水号的记录` : entry ? `${entry.date} 已有同金额的${entry.kind}${entry.website?.name || entry.counterparty ? "：" + (entry.website?.name || entry.counterparty) : ""}` : moved ? `${moved.date} 的转账记录里已有这笔` : "" });
  }
  return result;
}

export type Choice = { id: string; categoryId: string; ownerId: string; source: string };
/** Records the chosen rows as income and spending. A row can only be recorded once. */
export async function importRows(tx: Tx, batchId: string, choices: Choice[]) {
  const batch = await tx.importBatch.findUniqueOrThrow({ where: { id: batchId }, include: { card: true } }), { card } = batch;
  const rows = await tx.importRow.findMany({ where: { batchId, state: "待处理", id: { in: choices.map(c => c.id) } }, orderBy: { position: "asc" } });
  if (!choices.length) throw new InvalidRecord("请先勾选要入账的记录");
  if (rows.length !== choices.length) throw new InvalidRecord("部分记录刚刚处理过，请刷新核对");
  const [categories, entities, cards, suggested] = await Promise.all([tx.category.findMany(), tx.entity.findMany({ where: { archived: false } }), tx.card.findMany({ where: { OR: [{ archived: false }, { id: card.id }] } }), suggestRows(tx, card, rows)]);
  const wallet = isWallet(card.type), chosen = new Map(choices.map(c => [c.id, c]));
  const data = rows.map(row => {
    const pick = chosen.get(row.id)!, named = `${row.date} ${row.counterparty || row.description}`.slice(0, 60), source = cards.find(c => c.id === (wallet && row.kind === "支出" ? pick.source : card.id));
    if (categories.find(c => c.id === pick.categoryId)?.kind !== row.kind) throw new InvalidRecord(`请为「${named}」选择${row.kind}分类`);
    if (!entities.some(e => e.id === pick.ownerId)) throw new InvalidRecord(`请为「${named}」选择归属主体`);
    if (!source || (source.id !== card.id && !canFundWallet(source.type))) throw new InvalidRecord(`请为「${named}」选择资金来源`);
    if (row.amount <= 0n || row.note.startsWith(UNREADABLE)) throw new InvalidRecord(`「${named}」的金额或币种不能入账`);
    return { id: randomUUID(), kind: row.kind, date: row.date, cardId: source.id, walletId: wallet ? card.id : null, payerId: source.entityId, ownerId: pick.ownerId, websiteId: suggested.get(row.id)?.websiteId ?? null,
      originalAmount: row.amount, originalCurrency: row.currency, bookedAmount: row.amount, bookedCurrency: row.currency, counterparty: row.counterparty || row.description.slice(0, 200), orderNumber: row.orderNumber,
      categoryId: pick.categoryId, status: "已入账", invoiceStatus: row.kind === "收入" ? "未开票" : "未取得", notes: row.counterparty ? row.description : "" };
  });
  await tx.expense.createMany({ data });
  for (const [i, row] of rows.entries()) await tx.importRow.update({ where: { id: row.id }, data: { state: "已入账", expenseId: data[i].id } });
  await dropTable(tx, batchId);
  return rows.length;
}
/** The file's full contents are only needed while something is left to decide. */
async function dropTable(tx: Tx, batchId: string) {
  if (!await tx.importRow.count({ where: { batchId, state: "待处理" } })) await tx.importBatch.update({ where: { id: batchId }, data: { table: "" } });
}
export async function setRowState(tx: Tx, batchId: string, ids: string[], state: "已忽略" | "待处理") {
  const { count } = await tx.importRow.updateMany({ where: { batchId, id: { in: ids }, state: state === "已忽略" ? "待处理" : "已忽略", ...(state === "待处理" && { amount: { gt: 0 }, NOT: { note: { startsWith: UNREADABLE } } }) }, data: { state } });
  if (!count) throw new InvalidRecord(state === "已忽略" ? "请先勾选要忽略的记录" : "金额为零或币种不支持的记录不能恢复");
  await dropTable(tx, batchId);
  return count;
}
/** Takes back what a batch recorded, apart from entries that have since been refunded. */
export async function undoImport(tx: Tx, batchId: string) {
  const rows = await tx.importRow.findMany({ where: { batchId, state: "已入账" }, include: { expense: { include: { refunds: { where: { deleted: false }, take: 1 }, files: { take: 1 } } } } });
  const back = rows.filter(r => !r.expense?.refunds.length && !r.expense?.files.length);
  await tx.expense.updateMany({ where: { id: { in: back.map(r => r.expenseId!).filter(Boolean) } }, data: { deleted: true } });
  await releaseEntries(tx, back.flatMap(r => r.expenseId ?? []));
  await tx.importRow.updateMany({ where: { id: { in: back.map(r => r.id) } }, data: { state: "待处理", expenseId: null } });
  return { undone: back.length, kept: rows.length - back.length };
}
export const importAccounts = () => db.card.findMany({ where: { archived: false, status: { notIn: closedCardStatuses } }, include: { bank: true, entity: true }, orderBy: [{ bank: { name: "asc" } }, { name: "asc" }] });
