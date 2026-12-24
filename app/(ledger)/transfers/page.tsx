import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { isLedgerDate, ledgerToday } from "@/lib/expense-date";
import { fromMinor } from "@/lib/money";
import { TRANSFER_TYPES, type TransferDraft } from "@/lib/transfer";
import { DataTable } from "@/components/data-table";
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
    db.transfer.count({ where }), db.card.findMany({ include: { entity: true }, orderBy: { name: "asc" } }),
    field("edit") ? db.transfer.findFirst({ where: { id: field("edit"), deleted: false } }) : null,
  ]);
  const pages = Math.max(1, Math.ceil(count / 20));
  const page = Math.min(pages, Math.max(1, Number.parseInt(field("page"), 10) || 1));
  const transfers = await db.transfer.findMany({ where, orderBy: [{ date: "desc" }, { createdAt: "desc" }, { id: "desc" }], skip: (page - 1) * 20, take: 20,
    include: { fromCard: { include: { entity: true } }, toCard: { include: { entity: true } } } });
  const label = (c: typeof cards[number]) => [c.name, c.last4 && "尾号 " + c.last4, c.network, c.entity.name].filter(Boolean).join(" · ");
  const accounts = cards.filter(c => !c.archived || c.id === edit?.fromCardId || c.id === edit?.toCardId).map(c => ({ id: c.id, name: label(c), currency: c.currency }));
  const initial: TransferDraft = edit ? { ...edit, fromAmount: fromMinor(edit.fromAmount, edit.fromCurrency), toAmount: fromMinor(edit.toAmount, edit.toCurrency), fee: fromMinor(edit.fee, edit.fromCurrency) }
    : { date: ledgerToday(), type: "", fromCardId: "", toCardId: "", fromAmount: "", fromCurrency: "CNY", toAmount: "", toCurrency: "CNY", fee: "0", reference: "", notes: "" };
  const pageHref = (num: number) => {
    const p = new URLSearchParams();
    for (const key of ["start", "end", "card", "type"]) if (field(key)) p.set(key, field(key));
    p.set("page", String(num));
    return "/transfers?" + p.toString();
  };
  return <><h1>转账记录</h1>
    <div className="actions"><Link className="btn" href="/transfers?new=1">记一笔转账</Link></div>
    {field("notice") && <p role="status">{field("notice")}</p>}
    {field("edit") && !edit && <p role="alert">找不到这笔转账。</p>}
    {(edit || field("new")) && (accounts.length ? <TransferEditor key={edit?.id ?? "new"} id={edit?.id ?? null} initial={initial} accounts={accounts} />
      : <p className="notice">请先在<Link href="/records?tab=cards">基础资料</Link>中添加支付工具或账户。</p>)}
    <details className="panel" open={Boolean(start || end || card || type)}><summary>筛选转账</summary>
      <form><div className="grid">
        <label>起始日期<input type="date" name="start" defaultValue={start} /></label><label>截止日期<input type="date" name="end" defaultValue={end} /></label>
        <label>账户（转出或转入）<select name="card" defaultValue={card}><option value="">全部</option>{cards.map(c => <option key={c.id} value={c.id}>{label(c)}</option>)}</select></label>
        <label>类型<select name="type" defaultValue={type}><option value="">全部</option>{TRANSFER_TYPES.map(t => <option key={t}>{t}</option>)}</select></label>
      </div><div className="actions"><button>应用筛选</button><Link href="/transfers">清空</Link></div></form>
    </details>
    <section className="panel"><h2>转账明细 <small>共 {count} 笔</small></h2>
      <DataTable headers={["日期", "类型", "转出", "转入", "手续费", "流水号 / 备注", "操作"]} rows={transfers.map(t => [
        t.date, t.type,
        <span key="from">{t.fromCurrency} {fromMinor(t.fromAmount, t.fromCurrency)}<br/><small>{t.fromCard.name} · {t.fromCard.entity.name}</small></span>,
        <span key="to">{t.toCurrency} {fromMinor(t.toAmount, t.toCurrency)}<br/><small>{t.toCard.name} · {t.toCard.entity.name}</small></span>,
        t.fee ? t.fromCurrency + " " + fromMinor(t.fee, t.fromCurrency) : "—",
        <span key="notes">{t.reference || "—"}{t.notes && <><br/><small>{t.notes}</small></>}</span>,
        <div key="actions" className="actions"><Link href={"/transfers?edit=" + t.id}>编辑</Link><RemoveTransfer id={t.id} /></div>,
      ])} />
      {pages > 1 && <div className="actions pager">{page > 1 && <Link href={pageHref(page - 1)}>上一页</Link>}<span>{page} / {pages}</span>{page < pages && <Link href={pageHref(page + 1)}>下一页</Link>}</div>}
    </section></>;
}
