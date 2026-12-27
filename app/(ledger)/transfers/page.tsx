import { Notes } from "@/components/notes";
import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { isLedgerDate, ledgerToday } from "@/lib/expense-date";
import { formatMoney, fromMinor } from "@/lib/money";
import { accountName } from "@/lib/payment";
import { currencyNote } from "@/lib/account-currencies";
import { TRANSFER_TYPES, type TransferDraft } from "@/lib/transfer";
import { DataTable } from "@/components/data-table";
import { Drawer } from "@/components/drawer";
import { PageHead } from "@/components/page";
import { RemoveTransfer, TransferEditor } from "./editor";

type Query = Record<string, string | string[] | undefined>;
export default async function Transfers({ searchParams }: { searchParams: Promise<Query> }) {
  await requireUser();
  const query = await searchParams;
  const field = (key: string) => typeof query[key] === "string" ? query[key] : "";
  const start = field("start"), end = field("end"), card = field("card"), type = field("type");
  const where: Prisma.TransferWhereInput = { deleted: false,
    date: { ...(isLedgerDate(start) && { gte: start }), ...(isLedgerDate(end) && { lte: end }) },
    ...(card && { OR: [{ fromCardId: card }, { toCardId: card }] }), ...(type && { type }) };
  const [count, cards, edit] = await Promise.all([
    db.transfer.count({ where }), db.card.findMany({ include: { entity: true, bank: true }, orderBy: [{ bank: { name: "asc" } }, { name: "asc" }] }),
    field("edit") ? db.transfer.findFirst({ where: { id: field("edit"), deleted: false } }) : null,
  ]);
  const pages = Math.max(1, Math.ceil(count / 20));
  const page = Math.min(pages, Math.max(1, Number.parseInt(field("page"), 10) || 1));
  const transfers = await db.transfer.findMany({ where, orderBy: [{ date: "desc" }, { createdAt: "desc" }, { id: "desc" }], skip: (page - 1) * 20, take: 20,
    include: { fromCard: { include: { entity: true, bank: true } }, toCard: { include: { entity: true, bank: true } } } });
  const label = (c: typeof cards[number]) => [accountName(c), c.last4 && "尾号 " + c.last4, currencyNote(c), c.network, c.entity.name].filter(Boolean).join(" · ");
  const accounts = cards.filter(c => !c.archived || c.id === edit?.fromCardId || c.id === edit?.toCardId).map(c => ({ id: c.id, name: label(c), currency: c.currency, extraCurrencies: c.extraCurrencies, entityId: c.entityId }));
  const initial: TransferDraft = edit ? { ...edit, fromAmount: fromMinor(edit.fromAmount, edit.fromCurrency), toAmount: fromMinor(edit.toAmount, edit.toCurrency), fee: fromMinor(edit.fee, edit.fromCurrency) }
    : { date: ledgerToday(), type: "", fromCardId: "", toCardId: "", fromAmount: "", fromCurrency: "CNY", toAmount: "", toCurrency: "CNY", fee: "0", reference: "", purpose: "", notes: "" };
  const pageHref = (num: number) => {
    const p = new URLSearchParams();
    for (const key of ["start", "end", "card", "type"]) if (field(key)) p.set(key, field(key));
    p.set("page", String(num));
    return "/transfers?" + p.toString();
  };
  const listHref = "/transfers";
  return <><PageHead title="转账记录" description="自己账户之间的往来。本金不计入收支，手续费计入支出。"><Link className="btn" href="/transfers?new=1" scroll={false}>记转账</Link></PageHead>
    {field("notice") && <p className="notice" role="status">{field("notice")}</p>}
    {field("edit") && !edit && <p className="notice" role="alert">找不到这笔转账。</p>}
    {(edit || field("new")) && <Drawer key={edit?.id ?? "new"} title={edit ? "编辑转账" : "记转账"} closeHref={listHref}>
      {accounts.length ? <TransferEditor id={edit?.id ?? null} initial={initial} accounts={accounts} />
        : <p>请先添加<Link href="/records?tab=cards">支付账户</Link>。</p>}</Drawer>}
    <form className="panel"><div className="grid">
        <label>起始日期<input type="date" name="start" defaultValue={start} /></label><label>截止日期<input type="date" name="end" defaultValue={end} /></label>
        <label>账户（转出或转入）<select name="card" defaultValue={card}><option value="">全部</option>{cards.map(c => <option key={c.id} value={c.id}>{label(c)}</option>)}</select></label>
        <label>类型<select name="type" defaultValue={type}><option value="">全部</option>{TRANSFER_TYPES.map(t => <option key={t}>{t}</option>)}</select></label>
      </div><div className="actions" style={{ marginTop: 14 }}><button>筛选</button>{Boolean(start || end || card || type) && <Link className="btn secondary" href="/transfers">清空条件</Link>}</div></form>
    <section className="panel flush"><h2>全部转账 <small>{count} 笔</small></h2>
      <DataTable headers={["日期", "类型", "转出", "转入", "手续费", "流水号与备注", "操作"]} numeric={[4]} rows={transfers.map(t => [
        t.date, <span key="type">{t.type}{t.fromCard.entityId !== t.toCard.entityId && <small>{t.purpose || "用途待归类"}</small>}</span>,
        <span key="from">{formatMoney(t.fromAmount, t.fromCurrency)} {t.fromCurrency}<small>{accountName(t.fromCard)} · {t.fromCard.entity.name}</small></span>,
        <span key="to">{formatMoney(t.toAmount, t.toCurrency)} {t.toCurrency}<small>{accountName(t.toCard)} · {t.toCard.entity.name}</small></span>,
        t.fee ? formatMoney(t.fee, t.fromCurrency) + " " + t.fromCurrency : "—",
        <span key="notes">{t.reference || "—"}{t.notes && <Notes>{t.notes}</Notes>}</span>,
        <div key="actions" className="row-actions"><Link href={"/transfers?edit=" + t.id} scroll={false}>编辑</Link><RemoveTransfer id={t.id} /></div>,
      ])} />
      {pages > 1 && <div className="actions pager">{page > 1 && <Link href={pageHref(page - 1)}>上一页</Link>}<span>{page} / {pages}</span>{page < pages && <Link href={pageHref(page + 1)}>下一页</Link>}</div>}
    </section></>;
}
