import { SiteOptions } from "@/components/site-options";
import { noteTitle } from "@/lib/notes";
import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { listWindow } from "@/lib/list-window";
import { isLedgerDate } from "@/lib/expense-date";
import { formatMoney } from "@/lib/money";
import { ENTRY_KINDS, ENTRY_STATUSES, entryNet, type Option } from "@/lib/expense-form";
import { claimState } from "@/lib/petty-cash";
import { PETTY_TYPE } from "@/lib/records";
import { accountName, describePayment, FUNDING_FILTERS, fundingFilter, isWallet, walletFilter } from "@/lib/payment";
import { DataTable } from "@/components/data-table";
import { PageFoot } from "@/components/paging";
import { FilterForm } from "@/components/filter-form";
import { Badge, PageHead } from "@/components/page";
import { Drawer } from "@/components/drawer";
import { EntryFiles, EntryUpload } from "../files/entry-files";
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
    db.website.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, category: true } }),
    db.account.findMany({ orderBy: { identifier: "asc" }, select: { id: true, identifier: true, website: { select: { name: true } }, entity: { select: { name: true } } } }),
    db.card.findMany({ orderBy: [{ bank: { name: "asc" } }, { name: "asc" }], select: { id: true, name: true, type: true, bank: { select: { name: true } } } })
      .then(rows => rows.map(c => ({ id: c.id, type: c.type, name: accountName(c) }))),
    db.category.findMany({ orderBy: { name: "asc" } }),
  ]);
  const { page, skip, take } = await listWindow("/expenses", count, field("page"));
  const expenses = await db.expense.findMany({
    where, orderBy: [{ date: "desc" }, { createdAt: "desc" }, { id: "desc" }], skip, take,
    include: { website: true, account: true, card: { include: { bank: true } }, wallet: { include: { bank: true } }, payer: true, owner: true, category: true,
      _count: { select: { refunds: { where: { deleted: false } }, files: { where: { archived: false } } } } },
  });
  const filter = (name: string, label: string, options: Option[]) => <label>{label}<select defaultValue={field(name)} name={name}>
    <option value="">全部</option>{options.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>;
  const listParams = (num: number) => {
    const p = new URLSearchParams();
    for (const key of ["kind","start","end","entity","website","account","card","wallet","funding","category","status"]) if (field(key)) p.set(key, field(key));
    if (num > 1) p.set("page", String(num));
    return p;
  };
  const listHref = "/expenses" + (listParams(page).size ? "?" + listParams(page) : "");
  const filesHref = (id: string) => {
    const p = listParams(page);
    p.set("files", id);
    return "/expenses?" + p;
  };
  const opened = field("files") ? await db.expense.findFirst({ where: { id: field("files"), deleted: false },
    include: { website: true, owner: { select: { id: true, name: true } }, payer: { select: { id: true, name: true } } } }) : null;
  const more = ["website", "account", "card", "wallet", "funding", "category", "status"].filter(key => field(key)).length;
  const filtered = Boolean(more || field("kind") || start || end || entity);
  return <><PageHead title="收支明细" description="个人和各公司的每一笔收入与支出。">
      <details className="menu"><summary className="btn secondary">复制上一条</summary><div><Link href="/expenses/new?copy=last">上一条支出</Link><Link href="/expenses/new?copy=last&kind=收入">上一条收入</Link></div></details>
      <Link className="btn secondary" href="/expenses/new?kind=收入">记收入</Link><Link className="btn" href="/expenses/new">记支出</Link></PageHead>
    {field("notice") && <p className="notice" role="status">{field("notice")}</p>}
    <FilterForm className="panel"><div className="grid">
        <label>起始日期<input type="date" name="start" defaultValue={start} /></label><label>截止日期<input type="date" name="end" defaultValue={end} /></label>
        {filter("kind", "收支类型", ENTRY_KINDS.map(kind => ({ id: kind, name: kind })))}
        {filter("entity", "主体", entities)}</div>
      <details open={more > 0} style={{ marginTop: 14 }}><summary>更多筛选{more > 0 && `（已用 ${more} 项）`}</summary><div className="grid" style={{ marginTop: 12 }}>
        <label>网站<select defaultValue={field("website")} name="website"><option value="">全部</option><SiteOptions sites={websites}/></select></label>
        {filter("account", "账号", accounts.map(a => ({ id: a.id, name: [a.website.name, a.identifier, a.entity.name].join(" · ") })))}
        {filter("card", "实际收付款账户", cards)}{filter("wallet", "支付渠道（钱包）", cards.filter(c => isWallet(c.type)))}
        {filter("funding", "钱包资金来源", Object.entries(FUNDING_FILTERS).map(([id, name]) => ({ id, name })))}{filter("category", "分类", categories)}
        {filter("status", "状态", [...new Set([...ENTRY_STATUSES.支出, ...ENTRY_STATUSES.收入, "已退款"])].map(s => ({ id:s, name:s })))}
      </div></details>
      {filtered && <div className="actions" style={{ marginTop: 14 }}><Link className="btn secondary" href="/expenses">清空条件</Link></div>}</FilterForm>
    <section className="panel flush"><h2>{filtered ? "筛选结果" : "全部记录"} <small>{count} 笔</small></h2>
      <DataTable whole headers={["日期", "项目", "主体", "收付款账户", "分类", "状态", "金额", "操作"]} numeric={[6]} empty={filtered ? "没有符合条件的记录" : "还没有收支记录"} rows={expenses.map(e => { const payment = describePayment(e.card, e.wallet); const income = e.kind === "收入"; return [
        <span key="date" style={{ whiteSpace: "nowrap" }}>{e.date}</span>,
        <span key="site">{e.website?.name || e.counterparty || noteTitle(e.notes) || "—"}<small>{[e.account?.identifier, e.website && e.counterparty !== e.website.name && e.counterparty].filter(Boolean).join(" · ")}</small></span>,
        <span key="entity">{e.owner.name}{e.payerId !== e.ownerId && <small>{e.payer.name}{income ? "代收" : "垫付"}</small>}</span>,
        <span key="payment">{payment.tool}{!income && payment.source && <small>{payment.source}</small>}</span>, <span key="category" style={{ whiteSpace: "nowrap" }}>{e.category.name}</span>, <span key="status"><Badge>{e.status}</Badge>{e.card?.type === PETTY_TYPE && !income && !e.refundOfId && e.status !== "待确认" && <small>{claimState(e)}</small>}</span>,
        <span key="amount"><strong className={income === entryNet(e) >= 0n ? "amount-in" : undefined}>{income === entryNet(e) >= 0n ? "+" : "−"}{formatMoney(entryNet(e), e.bookedCurrency).replace(/^-/, "")} {e.bookedCurrency}</strong>
          {(e.originalCurrency !== e.bookedCurrency || e.originalAmount !== e.bookedAmount) && <small>原币 {formatMoney(e.originalAmount, e.originalCurrency)} {e.originalCurrency}</small>}
          {e.fee !== 0n && <small>{income ? "已扣手续费" : "含手续费"} {formatMoney(e.fee, e.bookedCurrency)}</small>}</span>,
        <ExpenseActions key={e.id} id={e.id} kind={e.kind} files={e._count.files} filesHref={filesHref(e.id)} editable={!e.refundOfId && !e._count.refunds} refundable={e.status === "已入账" && !e.refundOfId && !e._count.refunds} />,
      ]; })} />
      <PageFoot total={count} unit="笔"/>
    </section>
    {field("files") && (opened ? <Drawer key={opened.id} wide title="发票与附件" closeHref={listHref}
      description={[opened.date, opened.website?.name || opened.counterparty || noteTitle(opened.notes), opened.owner.name, `${opened.kind} ${formatMoney(entryNet(opened), opened.bookedCurrency)} ${opened.bookedCurrency}`].filter(Boolean).join(" · ")}>
      {field("fileNotice") && <p className="notice" role="status">{field("fileNotice")}</p>}
      {field("fileError") && <p className="notice" role="alert">{field("fileError")}</p>}
      <section><EntryFiles of={{ expenseId: opened.id }} base={filesHref(opened.id)} preview={field("preview")}/></section>
      <section><h3>上传发票或附件</h3><EntryUpload key={field("preview")} entry={opened} back={filesHref(opened.id)}/></section>
    </Drawer> : <Drawer title="找不到这笔收支" closeHref={listHref}><p>它可能已被移除，请返回列表核对。</p></Drawer>)}</>;
}
