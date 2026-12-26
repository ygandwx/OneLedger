import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { fromMinor } from "@/lib/money";
import { ENTRY_INVOICE_STATUSES, entryKind, type ExpenseDraft, type ExpenseOptions } from "@/lib/expense-form";
import { ledgerToday } from "@/lib/expense-date";
import { accountName, isWallet } from "@/lib/payment";
import { currencyNote } from "@/lib/account-currencies";
import { PageHead } from "@/components/page";
import { EntryFiles } from "../files/entry-files";
import { ExpenseEditor } from "./editor";

export async function ExpenseScreen({ id, copy, preview = "", kind: requested }: { id?: string; preview?: string; copy?: boolean; kind?: string }) {
  await requireUser();
  const today = ledgerToday();
  const source = id ? await db.expense.findFirst({ where: { id, deleted: false }, include: { _count: { select: { refunds: { where: { deleted: false } } } } } })
    : copy ? await db.expense.findFirst({ where: { deleted: false, refundOfId: null, kind: entryKind(requested) }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], include: { _count: { select: { refunds: { where: { deleted: false } } } } } }) : null;
  if (id && !source) notFound();
  const kind = source ? entryKind(source.kind) : entryKind(requested), income = kind === "收入";
  const attachments = id && <section className="panel entry-form"><div className="panel-head"><h2>发票与附件</h2><Link href={"/expenses?files=" + id}>上传发票</Link></div><EntryFiles expenseId={id} base={"/expenses/" + id} preview={preview}/></section>;
  if (id && source && (source.refundOfId || source._count.refunds)) return <><p><Link href="/expenses">返回收支明细</Link></p><PageHead title="关联退款" description="请在收支列表移除退款后再编辑原记录。" />{attachments}</>;
  const keep = (...existing: (string | null | undefined)[]) => ({ OR: [{ archived: false }, ...(id ? existing.flatMap(e => e ? [{ id: e }] : []) : [])] });
  const [entities, websites, cards, accounts, categories, recurring, history] = await Promise.all([
    db.entity.findMany({ where: { OR: [{ archived: false }, { id: { in: id && source ? [source.ownerId, source.payerId] : [] } }] }, orderBy: { name: "asc" }, select: { id: true, name: true, currency: true, extraCurrencies: true } }),
    db.website.findMany({ where: keep(source?.websiteId), orderBy: { name: "asc" }, select: { id: true, name: true } }),
    db.card.findMany({ where: keep(source?.cardId, source?.walletId), orderBy: [{ bank: { name: "asc" } }, { name: "asc" }], select: { id: true, name: true, entityId: true, currency: true, extraCurrencies: true, type: true, status: true, last4: true, bank: { select: { name: true } } } }),
    db.account.findMany({ where: keep(source?.accountId), orderBy: { identifier: "asc" }, include: { website: true, entity: true,
      bindings: { where: { endDate: null, startDate: { lte: today }, card: { archived: false } }, orderBy: { startDate: "desc" }, take: 1 } } }),
    db.category.findMany({ where: { kind }, orderBy: { name: "asc" } }), db.recurringItem.findMany({ select: { id: true, title: true }, orderBy: { title: "asc" } }),
    db.expense.findMany({ where: { kind, deleted: false, accountId: { not: null }, refundOfId: null }, distinct: ["accountId"], orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { accountId: true, categoryId: true } }),
  ]);
  const lastCategories = new Map(history.map(h => [h.accountId, h.categoryId]));
  const options: ExpenseOptions = {
    entities, websites, categories, recurring: recurring.map(r => ({ id: r.id, name: r.title })),
    cards: cards.map(c => ({ ...c, name: [accountName(c), c.last4 && "尾号 " + c.last4, currencyNote(c), c.status !== "正常" && c.status].filter(Boolean).join(" · ") })),
    accounts: accounts.map(a => ({ id: a.id, name: [a.website.name, a.identifier, a.entity.name].join(" · "), entityId: a.entityId,
      websiteId: a.websiteId, cardId: a.bindings[0]?.cardId ?? "", lastCategoryId: lastCategories.get(a.id) ?? "" })),
  };
  const orig = source?.originalCurrency ?? "CNY";
  const booked = source?.bookedCurrency ?? "CNY";
  const available = (list: { id: string }[], value?: string | null) => list.find(o => o.id === value)?.id ?? "";
  let cardId = available(cards, source?.cardId), walletId = available(cards, source?.walletId);
  if (source?.walletId && !walletId) cardId = "";
  // A copy is a new record, so its wallet source has to be chosen.
  if (!income && !id && !walletId && isWallet(cards.find(c => c.id === cardId)?.type)) { walletId = cardId; cardId = ""; }
  const initial: ExpenseDraft = {
    date: id && source ? source.date : today, websiteId: available(websites, source?.websiteId),
    accountId: available(accounts, source?.accountId), cardId, walletId,
    payerId: available(entities, source?.payerId), ownerId: available(entities, source?.ownerId),
    originalAmount: source ? fromMinor(source.originalAmount, orig) : "", originalCurrency: orig,
    bookedAmount: source ? fromMinor(source.bookedAmount, booked) : "", bookedCurrency: booked,
    fee: source ? fromMinor(source.fee, booked) : "0", counterparty: source?.counterparty ?? "", orderNumber: id ? source?.orderNumber ?? "" : "",
    categoryId: source?.categoryId ?? (income ? "cat-in-other" : "cat-other"), status: id ? source?.status ?? "已入账" : "已入账",
    recurringId: source?.recurringId ?? "", invoiceStatus: (id && source?.invoiceStatus) || ENTRY_INVOICE_STATUSES[kind][0],
    settled: Boolean(id && source?.settled), rateOverride: source?.rateOverride ?? "", notes: source?.notes ?? "",
  };
  return <><p><Link href="/expenses">返回收支明细</Link></p>
    <PageHead title={(id ? "编辑" : copy ? "复制上一条" : "记") + kind} />
    {(!entities.length || !cards.length || (!income && !websites.length)) && <p className="notice">首次录入前，请先添加<Link href="/records?tab=entities">主体</Link>{!income && <>、<Link href="/records?tab=accounts">网站</Link></>}和<Link href="/records?tab=cards">支付账户</Link>。</p>}
    <ExpenseEditor kind={kind} id={id ?? null} initial={initial} options={options} preserveCurrencies={Boolean(source)} generated={Boolean(id && source?.recurringId)} />
    {attachments}
  </>;
}
