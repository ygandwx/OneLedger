import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { isLedgerDate } from "@/lib/expense-date";
import { fromMinor } from "@/lib/money";
import { ENTRY_KINDS, ENTRY_STATUSES, entryNet, type Option } from "@/lib/expense-form";
import { describePayment, FUNDING_FILTERS, fundingFilter, isWallet, walletFilter } from "@/lib/payment";
import { DataTable } from "@/components/data-table";
import { ExpenseActions } from "./row-actions";

type Query = Record<string, string | string[] | undefined>;
export default async function Expenses({ searchParams }: { searchParams: Promise<Query> }) {
  await requireUser();
  const query = await searchParams;
  const field = (key: string) => typeof query[key] === "string" ? query[key] : "";
  const start = field("start");
  const end = field("end");
  const entity = field("entity");
  const where: Prisma.ExpenseWhereInput = { deleted: false,
    date: { ...(isLedgerDate(start) && { gte: start }), ...(isLedgerDate(end) && { lte: end }) },
    ...(entity && { OR: [{ payerId: entity }, { ownerId: entity }] }), ...(field("website") && { websiteId: field("website") }),
    ...(field("account") && { accountId: field("account") }), ...(field("card") && { cardId: field("card") }),
    ...(field("category") && { categoryId: field("category") }), ...(field("status") && { status: field("status") }),
    ...(ENTRY_KINDS.some(kind => kind === field("kind")) && { kind: field("kind") }),
    AND: [field("wallet") ? walletFilter(field("wallet")) : {}, fundingFilter(field("funding"))],
  };
  const [count, entities, websites, accounts, cards, categories] = await Promise.all([
    db.expense.count({ where }), db.entity.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    db.website.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    db.account.findMany({ orderBy: { identifier: "asc" }, select: { id: true, identifier: true, website: { select: { name: true } }, entity: { select: { name: true } } } }),
    db.card.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, type: true } }),
    db.category.findMany({ orderBy: { name: "asc" } }),
  ]);
  const pages = Math.max(1, Math.ceil(count / 20));
  const page = Math.min(pages, Math.max(1, Number.parseInt(field("page"), 10) || 1));
  const expenses = await db.expense.findMany({
    where, orderBy: [{ date: "desc" }, { createdAt: "desc" }, { id: "desc" }], skip: (page - 1) * 20, take: 20,
    include: { website: true, account: true, card: true, wallet: true, payer: true, owner: true, category: true,
      _count: { select: { refunds: { where: { deleted: false } } } } },
  });
  const filter = (name: string, label: string, options: Option[]) => <label>{label}<select defaultValue={field(name)} name={name}>
    <option value="">全部</option>{options.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>;
  const pageHref = (num: number) => {
    const p = new URLSearchParams();
    for (const key of ["kind","start","end","entity","website","account","card","wallet","funding","category","status"]) if (field(key)) p.set(key, field(key));
    p.set("page", String(num));
    return "/expenses?" + p.toString();
  };
  return <><h1>收支明细</h1>
    <div className="actions"><Link className="btn" href="/expenses/new">记一笔支出</Link><Link className="btn" href="/expenses/new?kind=收入">记一笔收入</Link><Link className="btn secondary" href="/expenses/new?copy=last">复制上一条支出</Link><Link className="btn secondary" href="/expenses/new?copy=last&kind=收入">复制上一条收入</Link></div>
    {field("notice") && <p role="status">{field("notice")}</p>}
    <details className="panel" open={Boolean(field("kind") || start || end || entity || field("website") || field("account") || field("card") || field("wallet") || field("funding") || field("category") || field("status"))}><summary>筛选收支</summary>
      <form><div className="grid">
        <label>起始日期<input type="date" name="start" defaultValue={start} /></label><label>截止日期<input type="date" name="end" defaultValue={end} /></label>
        {filter("kind", "收支", ENTRY_KINDS.map(kind => ({ id: kind, name: kind })))}
        {filter("entity", "主体（收付款或归属）", entities)}{filter("website", "网站", websites)}
        {filter("account", "账号", accounts.map(a => ({ id: a.id, name: [a.website.name, a.identifier, a.entity.name].join(" · ") })))}
        {filter("card", "实际收付款账户", cards)}{filter("wallet", "支付渠道（钱包）", cards.filter(c => isWallet(c.type)))}
        {filter("funding", "钱包资金来源", Object.entries(FUNDING_FILTERS).map(([id, name]) => ({ id, name })))}{filter("category", "分类", categories)}
        {filter("status", "状态", [...new Set([...ENTRY_STATUSES.支出, ...ENTRY_STATUSES.收入, "已退款"])].map(s => ({ id:s, name:s })))}
      </div><div className="actions"><button>应用筛选</button><Link href="/expenses">清空</Link></div></form>
    </details>
    <section className="panel"><h2>交易明细 <small>共 {count} 笔</small></h2>
      <DataTable headers={["交易日期", "收支", "网站 / 账号", "收付款 / 归属", "收付款账户", "分类", "入账合计", "状态", "操作"]} rows={expenses.map(e => { const payment = describePayment(e.card, e.wallet); return [
        e.date, e.kind, <span key="site">{e.website?.name ?? (e.counterparty || "—")}<br/><small>{[e.account?.identifier, e.website && e.counterparty].filter(Boolean).join(" · ")}</small></span>,
        <span key="entity">{e.payer.name}<br/><small>{e.owner.name}</small></span>,
        <span key="payment">{payment.tool}{payment.source && <><br/><small>{payment.source}</small></>}</span>, e.category.name,
        <span key="amount">{e.bookedCurrency} {fromMinor(entryNet(e), e.bookedCurrency)}
          {(e.originalCurrency !== e.bookedCurrency || e.originalAmount !== e.bookedAmount) &&
            <><br/><small>原币 {e.originalCurrency} {fromMinor(e.originalAmount, e.originalCurrency)}</small></>}
          {e.fee !== 0n && <><br/><small>{e.kind === "收入" ? "已扣手续费" : "含手续费"} {fromMinor(e.fee, e.bookedCurrency)}</small></>}</span>,
        e.status, <ExpenseActions key={e.id} id={e.id} kind={e.kind} editable={!e.refundOfId && !e._count.refunds} refundable={e.status === "已入账" && !e.refundOfId && !e._count.refunds} />,
      ]; })} />
      {pages > 1 && <div className="actions pager">{page > 1 && <Link href={pageHref(page - 1)}>上一页</Link>}<span>{page} / {pages}</span>{page < pages && <Link href={pageHref(page + 1)}>下一页</Link>}</div>}
    </section></>;
}
