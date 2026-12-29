import type { Prisma } from "@prisma/client";
import { readField, readMoney } from "./business";
import { validDate } from "./calendar";
import { entryNet } from "./expense-form";
import { InvalidRecord } from "./invalid-record";
import { isMainland } from "./jurisdictions";
import { noteTitle } from "./notes";
import { PETTY_TYPE } from "./records";
import { settleLinked } from "./terms";
import { fundKind } from "./transfer";

type Tx = Prisma.TransactionClient;
export const CLAIM_STATES = ["待报销", "已报销", "已退回", "待确认"] as const;
export type ClaimState = typeof CLAIM_STATES[number];
/** Money moving between the company and a person who holds some of it, as the form offers it. */
export const FUND_ACTIONS = {
  give: { label: "领用备用金（公司付出）", kind: "备用金", out: true }, back: { label: "退回备用金（公司收回）", kind: "备用金", out: false },
  repay: { label: "支付报销款（公司付出）", kind: "报销款", out: true },
  lend: { label: "借出款项（公司付出）", kind: "借款", out: true }, settle: { label: "归还借款（公司收回）", kind: "借款", out: false },
} as const;

type Claim = { status: string; claimedOn: string | null };
/** Spending that the account paid waits for approval until something else is said. One sent back is no longer the company's cost, so it did not happen for the ledger. */
export const claimState = (e: Claim): ClaimState => e.status === "未扣款" ? "已退回" : e.status === "待确认" ? "待确认" : e.claimedOn ? "已报销" : "待报销";

type Money = { kind: string; bookedAmount: bigint; bookedCurrency: string; fee: bigint };
type Entry = Money & Claim & { cardId: string | null; refunds: Money[] };
type Moved = { fromCardId: string; toCardId: string; fromAmount: bigint; fromCurrency: string; toAmount: bigint; toCurrency: string; fee: bigint; fundKind: string };
/** `given` is petty cash less what came back, and `paid` what the company paid for claims. */
export type FundTotals = { currency: string; given: bigint; paid: bigint; received: bigint; approved: bigint; waiting: bigint; lent: bigint; repaid: bigint };
/** A claim with its refunds taken off. */
export const claimAmount = (e: Money & { refunds: Money[] }) => entryNet(e) + e.refunds.reduce((sum, r) => sum + entryNet(r), 0n);

/** Where one person stands, one currency at a time. What is held less what waits, plus what is lent, is the balance of the account. */
export function fundTotals(cardId: string, transfers: Moved[], entries: Entry[]): FundTotals[] {
  const sums = new Map<string, FundTotals>();
  const of = (currency: string) => { const sum = sums.get(currency) ?? { currency, given: 0n, paid: 0n, received: 0n, approved: 0n, waiting: 0n, lent: 0n, repaid: 0n }; sums.set(currency, sum); return sum; };
  for (const t of transfers) for (const [side, currency, amount] of [[t.toCardId, t.toCurrency, t.toAmount], [t.fromCardId, t.fromCurrency, -t.fromAmount - t.fee]] as const) {
    if (side !== cardId) continue;
    const sum = of(currency), kind = fundKind(t.fundKind);
    if (kind === "借款") { if (amount > 0n) sum.lent += amount; else sum.repaid -= amount; }
    else if (kind === "报销款") sum.paid += amount; else sum.given += amount;
  }
  for (const e of entries) {
    if (e.cardId !== cardId || !["待报销", "已报销"].includes(claimState(e))) continue;
    const sum = of(e.bookedCurrency), amount = claimAmount(e);
    if (e.kind === "收入") sum.received += amount; else if (e.claimedOn) sum.approved += amount; else sum.waiting += amount;
  }
  return [...sums.values()];
}
/** What the person still has to account for or give back. Below zero the company owes them. */
export const stillHeld = (t: FundTotals) => t.given + t.paid + t.received - t.approved;
export const stillLent = (t: FundTotals) => t.lent - t.repaid;

export async function readFunds(reader: Tx) {
  const people = await reader.card.findMany({ where: { type: PETTY_TYPE }, include: { entity: true }, orderBy: [{ entity: { name: "asc" } }, { name: "asc" }] });
  const ids = people.map(p => p.id), account = { include: { bank: true } } as const;
  const [transfers, entries, claimCompanies] = await Promise.all([
    reader.transfer.findMany({ where: { deleted: false, OR: [{ fromCardId: { in: ids } }, { toCardId: { in: ids } }] }, include: { fromCard: account, toCard: account, claims: { where: { deleted: false }, include: { refunds: { where: { deleted: false } } } } }, orderBy: [{ date: "desc" }, { createdAt: "desc" }] }),
    reader.expense.findMany({ where: { deleted: false, refundOfId: null, cardId: { in: ids } }, include: { website: true, category: true, refunds: { where: { deleted: false } }, claimTransfer: true, _count: { select: { files: { where: { archived: false } } } } }, orderBy: [{ date: "desc" }, { createdAt: "desc" }, { id: "desc" }] }),
    reader.claimCompany.findMany({ include: { payees: { orderBy: { payee: "asc" } } }, orderBy: { name: "asc" } }),
  ]);
  return { people, transfers, entries, claimCompanies };
}

const company = async (tx: Tx, id: string) => {
  const entity = await tx.entity.findUnique({ where: { id }, include: { profile: true } });
  if (!entity || entity.archived || !isMainland({ type: entity.type, jurisdiction: entity.profile?.jurisdiction })) throw new InvalidRecord("请选择注册地为中国大陆的公司");
  return entity;
};
export async function savePerson(tx: Tx, form: FormData) {
  const entity = await company(tx, readField(form, "entityId")), name = readField(form, "name", 50);
  if (!name) throw new InvalidRecord("请填写姓名");
  if (await tx.card.count({ where: { type: PETTY_TYPE, entityId: entity.id, accountHolder: name } })) throw new InvalidRecord(`${entity.name}已有「${name}」，请直接登记领用或借款`);
  return tx.card.create({ data: { type: PETTY_TYPE, entityId: entity.id, name: "备用金 · " + name, accountHolder: name, currency: entity.currency } });
}
export async function saveFund(tx: Tx, form: FormData, today: string) {
  const person = await tx.card.findFirst({ where: { id: readField(form, "cardId"), type: PETTY_TYPE, archived: false } }), chosen = readField(form, "action");
  if (!person) throw new InvalidRecord("请选择人员");
  if (!Object.hasOwn(FUND_ACTIONS, chosen)) throw new InvalidRecord("请选择事项");
  const { kind, out } = FUND_ACTIONS[chosen as keyof typeof FUND_ACTIONS], date = readField(form, "date"), amount = readMoney(readField(form, "amount"), person.currency);
  const account = await tx.card.findFirst({ where: { id: readField(form, "accountId"), entityId: person.entityId, type: { not: PETTY_TYPE }, archived: false } });
  if (!account) throw new InvalidRecord("请选择这家公司的账户");
  if (!validDate(date) || date > today) throw new InvalidRecord("日期无效，且不能晚于今天");
  if (!amount) throw new InvalidRecord("金额必须大于零");
  await tx.transfer.create({ data: { date, type: "其他", fundKind: kind, fromCardId: out ? account.id : person.id, toCardId: out ? person.id : account.id, fromAmount: amount, fromCurrency: person.currency, toAmount: amount, toCurrency: person.currency,
    reference: readField(form, "reference"), notes: readField(form, "notes", 5000) } });
  return person;
}

const UNNAMED = "未填收款方";
/** Whom a claim was paid to, as entered. */
export const payeeOf = (e: { counterparty: string; notes: string; website: { name: string } | null }) => e.counterparty || e.website?.name || noteTitle(e.notes) || UNNAMED;
export type ClaimCompanies = { id: string; name: string; payees: { payee: string }[] }[];
/** Finds the custom company a payee is listed under. One that bears the company's own name belongs to it without being added. */
export function companyFinder(companies: ClaimCompanies) {
  const added = new Map(companies.flatMap(c => c.payees.map(p => [p.payee, c] as const))), named = new Map(companies.map(c => [c.name, c]));
  return (payee: string) => added.get(payee) ?? named.get(payee);
}
/** Names a custom company, a new one without an id. */
export async function saveClaimCompany(tx: Tx, id: string, name: string) {
  if (!name) throw new InvalidRecord("请填写自定义公司的名称");
  if (name === UNNAMED) throw new InvalidRecord("这个名称不能使用，请换一个");
  if (await tx.claimCompany.count({ where: { name, id: { not: id } } })) throw new InvalidRecord(`已有自定义公司「${name}」，请换一个名称`);
  if (!id) return tx.claimCompany.create({ data: { name } });
  // A payee listed here only because it bears the old name stays, now as one that was added.
  const { name: before } = await tx.claimCompany.findUniqueOrThrow({ where: { id } });
  if (before !== name && !await tx.claimPayee.count({ where: { payee: before } })) {
    const claims = await tx.expense.findMany({ where: { deleted: false, kind: "支出", refundOfId: null, card: { type: PETTY_TYPE } }, select: { counterparty: true, notes: true, website: { select: { name: true } } } });
    if (claims.some(e => payeeOf(e) === before)) await tx.claimPayee.create({ data: { payee: before, companyId: id } });
  }
  return tx.claimCompany.update({ where: { id }, data: { name } });
}
/** Lists the payees of the ticked claims under a custom company, or, without one, by themselves again. It holds for all their claims, later ones too. */
export async function movePayees(tx: Tx, ids: string[], companyId: string | null) {
  const wanted = [...new Set(ids)];
  if (!wanted.length) throw new InvalidRecord("请先勾选凭证");
  const rows = await tx.expense.findMany({ where: { id: { in: wanted }, deleted: false, kind: "支出", refundOfId: null, card: { type: PETTY_TYPE } }, include: { website: true } });
  if (rows.length !== wanted.length) throw new InvalidRecord("部分凭证刚刚变化，请刷新核对");
  const payees = [...new Set(rows.map(payeeOf))];
  if (companyId && payees.includes(UNNAMED)) throw new InvalidRecord("所选中有没填收款方的凭证，请先编辑补上收款方");
  return placePayees(tx, payees, companyId);
}
export async function placePayees(tx: Tx, payees: string[], companyId: string | null) {
  if (!payees.length) throw new InvalidRecord("请先勾选收款方");
  if (companyId && !await tx.claimCompany.count({ where: { id: companyId } })) throw new InvalidRecord("找不到这家自定义公司，请刷新核对");
  const { count } = await tx.claimPayee.deleteMany({ where: { payee: { in: payees } } });
  if (companyId) await tx.claimPayee.createMany({ data: payees.map(payee => ({ payee, companyId })) });
  else if (!count) throw new InvalidRecord("所选收款方没有加入自定义公司，或与自定义公司同名，不需要移出");
  return companyId ? payees.length : count;
}

/** Says of several claims at once that they were accepted or sent back, or takes that back. */
export async function markClaims(tx: Tx, op: string, ids: string[], { on, transferId, note }: { on: string; transferId: string; note: string }, today: string) {
  const wanted = [...new Set(ids)];
  if (!wanted.length) throw new InvalidRecord("请先勾选凭证");
  const rows = await tx.expense.findMany({ where: { id: { in: wanted }, deleted: false, kind: "支出", refundOfId: null, card: { type: PETTY_TYPE } }, include: { refunds: { where: { deleted: false }, select: { id: true } } } });
  if (rows.length !== wanted.length) throw new InvalidRecord("部分凭证刚刚变化，请刷新核对");
  if (rows.some(r => claimState(r) === "待确认")) throw new InvalidRecord("所选中有「待确认」的支出，请先在收支明细改为已入账");
  const set = (data: Prisma.ExpenseUncheckedUpdateManyInput) => tx.expense.updateMany({ where: { id: { in: wanted } }, data });
  if (op === "accept") {
    // Accepted once, a claim keeps its day and transfer until it is reopened.
    if (rows.some(r => claimState(r) === "已报销")) throw new InvalidRecord("所选中有已报销的凭证。要修改报销日期或对应的转账，请先恢复为待报销");
    if (rows.some(r => claimState(r) === "已退回")) throw new InvalidRecord("所选中有已退回的凭证，请先恢复为待报销");
    if (!validDate(on) || on > today) throw new InvalidRecord("报销日期无效，且不能晚于今天");
    const transfer = transferId ? await tx.transfer.findFirst({ where: { id: transferId, deleted: false } }) : null;
    if (transferId && (!transfer || fundKind(transfer.fundKind) === "借款" || rows.some(r => r.cardId !== transfer.toCardId))) throw new InvalidRecord("所选转账不是付给这些凭证的垫付人的，请重新选择");
    await set({ claimedOn: on, claimTransferId: transfer?.id ?? null });
  } else if (op === "reject") {
    if (rows.some(r => r.refunds.length)) throw new InvalidRecord("所选中有已退款的支出，不需要退回");
    await set({ status: "未扣款", claimedOn: null, claimTransferId: null, claimNote: note });
  } else if (op === "reopen") {
    await tx.expense.updateMany({ where: { id: { in: rows.filter(r => claimState(r) === "已退回").map(r => r.id) } }, data: { status: "已入账" } });
    await set({ claimedOn: null, claimTransferId: null, claimNote: "" });
  } else throw new InvalidRecord("无效操作");
  // A period or fee it pays is open again, or paid again.
  if (op !== "accept") for (const row of rows) await settleLinked(tx, row.id, today);
  return rows.length;
}
