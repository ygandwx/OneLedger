import type { Prisma } from "@prisma/client";
import Link from "next/link";
import { Facts } from "@/components/business";
import { DataTable } from "@/components/data-table";
import { Drawer } from "@/components/drawer";
import { FilterForm } from "@/components/filter-form";
import { Badge, PageHead, Tabs, Words } from "@/components/page";
import { PageFoot } from "@/components/paging";
import { currencyNote } from "@/lib/account-currencies";
import { requireUser } from "@/lib/auth";
import { leaseTitle } from "@/lib/business";
import { todayLocal } from "@/lib/calendar";
import { db } from "@/lib/db";
import { listWindow } from "@/lib/list-window";
import { formatMoney, fromMinor, MoneyDecimal } from "@/lib/money";
import { accountName, isWallet } from "@/lib/payment";
import { bookedPayments, chargedFees, countedAs, firstDay, methodOf, receivingAccounts, suggestPayments, waitingPayments } from "@/lib/whmcs";
import { ACTIONS } from "@/lib/whmcs-api";
import { chargedFee, compareShare, FEE_SOURCES, INTERVALS, invoiceState, left, OPEN_STATES, readLog, showAmount, sumAmounts, unexplained } from "@/lib/whmcs-terms";
import { FeeFields, PaymentReview, WhmcsButton, WhmcsForm } from "./forms";

type Query = { view?: string; source?: string; gateway?: string; q?: string; page?: string; open?: string; edit?: string; log?: string; notice?: string; problem?: string };
const invoiceViews = { "": "待支付", paid: "已支付", closed: "其他账单" } as const, paymentViews = { book: "待入账", booked: "已入账", ignored: "已忽略" } as const;
const nowrap = { whiteSpace: "nowrap" } as const;
const label = (c: Awaited<ReturnType<typeof receivingAccounts>>[number]) => [accountName(c), c.last4 && "尾号 " + c.last4, isWallet(c.type) ? "" : currencyNote(c), c.entity.name].filter(Boolean).join(" · ");
const key = (r: { siteId: string }, id: number) => r.siteId + " " + id;

export default async function Whmcs({ searchParams }: { searchParams: Promise<Query> }) {
  await requireUser();
  const query = await searchParams, today = todayLocal(), field = (name: keyof Query) => typeof query[name] === "string" ? query[name].trim().slice(0, 100) : "";
  const sites = await db.whmcsSite.findMany({ include: { entity: true, gateways: { orderBy: { name: "asc" } } }, orderBy: { createdAt: "asc" } });
  const view = Object.hasOwn({ ...invoiceViews, ...paymentViews }, field("view")) ? field("view") as keyof typeof invoiceViews | keyof typeof paymentViews : "", source = sites.find(s => s.id === query.source)?.id ?? "", gateway = field("gateway"), search = field("q");
  const names = new Map(sites.flatMap(s => s.gateways.map(g => [s.id + " " + g.module, g.name]))), several = sites.length > 1;
  const keep = { ...(view && { view }), ...(source && { source }), ...(gateway && { gateway }), ...(search && { q: search }) };
  const at = (changes: Record<string, string> = {}) => "/whmcs?" + new URLSearchParams({ ...keep, ...(query.page && { page: query.page }), ...changes }), back = new URLSearchParams(keep).toString();

  const people = search ? await db.whmcsClient.findMany({ where: { OR: (["name", "company", "email"] as const).map(name => ({ [name]: { contains: search } })) }, select: { siteId: true, remoteId: true } }) : [];
  const clientsOf = sites.flatMap(s => { const list = people.filter(p => p.siteId === s.id).map(p => p.remoteId); return list.length ? [{ siteId: s.id, clientId: { in: list } }] : []; }), number = /^#?(\d{1,9})$/.exec(search)?.[1];
  // Payment methods are chosen by name: two sites may each have a Stripe.
  const modules = gateway ? sites.flatMap(s => s.gateways.filter(g => g.name === gateway).map(g => ({ siteId: s.id, gateway: g.module }))) : [];
  // An invoice goes by how it was really paid, where that was corrected.
  const corrected = await db.whmcsPayment.findMany({ where: { gatewayAs: { not: "" }, invoiceId: { gt: 0 } }, select: { siteId: true, invoiceId: true, gateway: true, gatewayAs: true } }), paidBy = new Map(corrected.map(p => [key(p, p.invoiceId), p.gatewayAs]));
  const invoicesBy = modules.flatMap(m => { const here = corrected.filter(p => p.siteId === m.siteId), ids = (list: typeof here) => list.map(p => p.invoiceId); return [{ ...m, remoteId: { notIn: ids(here) } }, { siteId: m.siteId, remoteId: { in: ids(here.filter(p => paidBy.get(key(p, p.invoiceId)) === m.gateway)) } }]; });
  const paymentsBy = modules.flatMap(m => [{ ...m, gatewayAs: "" }, { siteId: m.siteId, gatewayAs: m.gateway }]), from = source ? { siteId: source } : {};
  const methodName = (p: { siteId: string; gateway: string; gatewayAs: string }) => { const name = names.get(p.siteId + " " + methodOf(p)); return name && p.gatewayAs ? `${name}（WHMCS 记为 ${names.get(p.siteId + " " + p.gateway) ?? p.gateway}）` : name; };
  const invoiceWhere: Prisma.WhmcsInvoiceWhereInput = { AND: [from, gateway ? { OR: invoicesBy } : {}, search ? { OR: [{ number: { contains: search } }, ...(number ? [{ remoteId: Number(number) }] : []), ...clientsOf] } : {}] };
  const paymentWhere: Prisma.WhmcsPaymentWhereInput = { AND: [from, gateway ? { OR: paymentsBy } : {}, search ? { OR: [{ transid: { contains: search } }, { description: { contains: search } }, ...(number ? [{ invoiceId: Number(number) }] : []), ...clientsOf] } : {}] };
  const states: Record<keyof typeof invoiceViews, Prisma.WhmcsInvoiceWhereInput> = { "": { gone: false, status: { in: OPEN_STATES } }, paid: { gone: false, status: "Paid" }, closed: { OR: [{ gone: true }, { status: { notIn: [...OPEN_STATES, "Paid"] } }] } };
  const kinds: Record<keyof typeof paymentViews, Prisma.WhmcsPaymentWhereInput> = { book: waitingPayments, booked: bookedPayments, ignored: { state: "已忽略" } };
  const [counts, open, alerts] = await Promise.all([
    Promise.all([...Object.values(states).map(state => db.whmcsInvoice.count({ where: { AND: [invoiceWhere, state] } })), ...Object.values(kinds).map(kind => db.whmcsPayment.count({ where: { AND: [paymentWhere, kind] } }))]),
    db.whmcsInvoice.findMany({ where: { AND: [invoiceWhere, states[""]] }, select: { total: true, received: true, currency: true } }), db.whmcsPayment.count({ where: { ...bookedPayments, alert: { not: "" } } }),
  ]);
  const editing = query.edit === "new" ? null : sites.find(s => s.id === query.edit), adding = query.edit === "new", logged = sites.find(s => s.id === query.log), owed = sumAmounts(open.map(i => ({ amount: left(i), currency: i.currency })));
  const tab = (name: string, text: string, i: number) => ({ href: "/whmcs?" + new URLSearchParams({ ...keep, view: name }), text: `${text} ${counts[i]}`, active: name === view });
  const zone = { timeZone: process.env.TZ || "Asia/Shanghai" }, time = new Intl.DateTimeFormat("zh-CN", { ...zone, dateStyle: "medium", timeStyle: "short" }), exact = new Intl.DateTimeFormat("zh-CN", { ...zone, dateStyle: "medium", timeStyle: "medium" }), total = counts[[...Object.keys(invoiceViews), ...Object.keys(paymentViews)].indexOf(view)];

  return <><PageHead title="WHMCS 账单" description="从 WHMCS 读取待支付和已支付的账单，核对后把收款记入收支。不会改动 WHMCS 里的内容。"><Link className="btn" href={at({ edit: "new" })} scroll={false}>添加站点</Link></PageHead>
    {query.notice && <p className="notice" role="status">{query.notice}</p>}
    {alerts > 0 && <p className="notice warning">有 {alerts} 笔已入账的收付款后来在 WHMCS 里有变动，请到<Link href="/whmcs?view=booked">已入账</Link>核对，它们排在最前面。</p>}
    {!sites.length ? <section className="panel"><div className="empty"><h2>还没有连接 WHMCS</h2>添加站点时选择它归属的主体，填写接口凭证，就可以同步账单和收付款。</div></section> : <>
      <section className="panel flush"><DataTable compact headers={["站点", "归属主体", "自动同步", "上次同步", "操作"]} rows={sites.map(s => { const unset = s.gateways.filter(g => !g.cardId).length; return [
        <span key="name"><strong>{s.name}</strong><small>{s.url.replace("https://", "")}</small></span>, s.entity.name, <span key="auto">{INTERVALS.find(([hours]) => hours === s.everyHours)?.[1]}<small>{s.autoBook ? "收款自动入账" : "收款核对后入账"}</small></span>,
        <span key="last">{s.lastSyncAt ? time.format(s.lastSyncAt) : "还没有同步"}{s.lastError && <small className="bad-text">{s.lastError}</small>}{unset > 0 && <small>{unset} 种支付方式未选收款账户</small>}</span>,
        <span key="actions" className="row-actions"><WhmcsButton op="sync" id={s.id} back={back} label="立即同步" busy="同步中…" className="secondary"/><Link href={at({ edit: s.id })} scroll={false}>设置</Link><Link href={at({ log: s.id })} scroll={false}>日志</Link></span>]; })}/></section>
      <Tabs label="账单和收付款" links={[...Object.entries(invoiceViews), ...Object.entries(paymentViews)].map(([name, text], i) => tab(name, text, i))}/>
      <div className="toolbar"><FilterForm className="actions">{view && <input type="hidden" name="view" value={view}/>}
        {several && <select name="source" aria-label="站点" defaultValue={source} style={{ width: 170 }}><option value="">全部站点</option>{sites.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select>}
        <select name="gateway" aria-label="支付方式" defaultValue={gateway} style={{ width: 170 }}><option value="">全部支付方式</option>{[...new Set(names.values())].sort((a, b) => a.localeCompare(b, "zh")).map(name => <option key={name}>{name}</option>)}</select>
        <input type="search" name="q" aria-label="查找" defaultValue={search} placeholder={view in paymentViews ? "客户、账单号或交易号" : "客户、邮箱或账单号"} style={{ width: 230 }}/></FilterForm>
        {view === "" && owed.length > 0 && <span className="muted">待收 {owed.join("，")}</span>}</div>
      {view in invoiceViews ? <Invoices/> : view === "book" ? <Review/> : <Payments/>}</>}
    {(adding || editing) && <SiteDrawer/>}
    {logged && !adding && !editing && <LogDrawer site={logged}/>}
    {query.open && !adding && !editing && !logged && <InvoiceDrawer id={query.open}/>}
  </>;

  async function clientNames(rows: { siteId: string; clientId: number }[]) {
    const found = await db.whmcsClient.findMany({ where: { OR: sites.map(s => ({ siteId: s.id, remoteId: { in: [...new Set(rows.filter(r => r.siteId === s.id).map(r => r.clientId))] } })) } });
    return new Map(found.map(c => [key(c, c.remoteId), c]));
  }
  async function Invoices() {
    const { skip, take } = await listWindow("/whmcs", total, field("page"));
    const rows = await db.whmcsInvoice.findMany({ where: { AND: [invoiceWhere, states[view as keyof typeof invoiceViews]] }, orderBy: view === "" ? [{ dueOn: { sort: "asc", nulls: "last" } }, { remoteId: "asc" }] : view === "paid" ? [{ paidOn: { sort: "desc", nulls: "last" } }, { remoteId: "desc" }] : [{ issuedOn: "desc" }, { remoteId: "desc" }], skip, take }), who = await clientNames(rows);
    return <section className="panel flush"><DataTable whole headers={["账单", "客户", "账单日期", view === "paid" ? "付款日期" : "付款期限", "支付方式", "金额", "状态"]} numeric={[5]} fit={[0]} empty={search || gateway || source ? "没有符合条件的账单。" : sites.some(s => s.lastSyncAt) ? "这里没有账单。" : "还没有同步过，请点「立即同步」。"} rows={rows.map(i => { const c = who.get(key(i, i.clientId)), rest = left(i); return [
      <Link key="open" href={at({ open: i.id })} scroll={false}><strong style={nowrap}>{i.number || "#" + i.remoteId}</strong>{several && <small>{sites.find(s => s.id === i.siteId)?.name}</small>}</Link>,
      c ? <span key="client"><Words>{c.company || c.name}</Words>{(c.company || c.email) && <small><Words>{c.company ? c.name : c.email}</Words></small>}</span> : "—", <span key="issued" style={nowrap}>{i.issuedOn || "—"}</span>, <span key="due" style={nowrap}>{(view === "paid" ? i.paidOn : i.dueOn) ?? "—"}</span>, names.get(i.siteId + " " + (paidBy.get(key(i, i.remoteId)) ?? i.gateway)) ?? "—",
      <span key="sum" style={nowrap}>{showAmount(i.total, i.currency)}{OPEN_STATES.includes(i.status) && Number(i.received) > 0 && <small>还差 {showAmount(rest, i.currency)}</small>}</span>,
      <span key="state"><Badge>{i.gone ? "WHMCS 已删除" : invoiceState(i, today)}</Badge>{unexplained(i) && <small>缺 {showAmount(rest, i.currency)} 的付款记录</small>}</span>]; })}/><PageFoot total={total} unit="份"/></section>;
  }
  async function Review() {
    const rows = await db.whmcsPayment.findMany({ where: { AND: [paymentWhere, waitingPayments] }, include: { site: true, expense: true }, orderBy: [{ date: "asc" }, { remoteId: "asc" }] });
    if (!rows.length) return <section className="panel"><p className="muted">{search || gateway || source ? "没有符合条件的收付款。" : "全部处理完了。新的收付款会在下次同步后出现在这里。"}</p></section>;
    const [suggested, who, accounts, categories, invoices] = await Promise.all([suggestPayments(db, rows), clientNames(rows), receivingAccounts(), db.category.findMany({ where: { kind: "收入" }, orderBy: { name: "asc" } }), invoicesOf(rows)]);
    return <section className="panel"><PaymentReview key={back} back={back} accounts={accounts.map(c => ({ id: c.id, name: label(c) }))} methods={sites.filter(s => !source || s.id === source).flatMap(s => s.gateways.map(g => ({ id: s.id + " " + g.module, name: [several && s.name, g.name + (s.gateways.some(o => o.id !== g.id && o.name === g.name) ? `（${g.module}）` : "")].filter(Boolean).join(" · ") })))} categories={categories.map(c => ({ id: c.id, name: c.name }))} rows={rows.map(given => { const p = countedAs(given, sites.find(s => s.id === given.siteId)?.gateways.find(g => g.module === methodOf(given))?.feeFrom), c = who.get(key(p, p.clientId)), s = suggested.get(p.id)!, refund = Number(p.amountOut) > 0, invoice = invoices.get(key(p, p.invoiceId)); return {
      id: p.id, date: p.date, who: c ? c.company || c.name : "未注明客户", about: [several && p.site.name, p.invoiceId && "账单 " + (invoice?.number || "#" + p.invoiceId), methodName(p), p.transid, p !== given && `WHMCS 记录 ${showAmount(refund ? given.amountOut : given.amountIn, given.currency)}`, p.description === "Invoice Payment" ? "" : p.description].filter(Boolean).join(" · "),
      amount: showAmount(refund ? p.amountOut : p.amountIn, p.currency), refund, currency: p.currency, invoiceHref: invoice ? at({ open: invoice.id }) : "", ...s, fee: showAmount(s.fee, p.currency).split(" ")[0].replaceAll(",", ""), charged: Number(s.charged) ? showAmount(s.charged, given.currency) : "" }; })}/></section>;
  }
  async function invoicesOf(rows: { siteId: string; invoiceId: number }[]) {
    const found = await db.whmcsInvoice.findMany({ where: { OR: sites.map(s => ({ siteId: s.id, remoteId: { in: [...new Set(rows.filter(r => r.siteId === s.id).map(r => r.invoiceId))] } })) }, select: { id: true, siteId: true, remoteId: true, number: true } });
    return new Map(found.map(i => [key(i, i.remoteId), i]));
  }
  async function Payments() {
    const { skip, take } = await listWindow("/whmcs", total, field("page"));
    const rows = await db.whmcsPayment.findMany({ where: { AND: [paymentWhere, kinds[view as keyof typeof paymentViews]] }, include: { expense: { include: { card: { include: { bank: true } }, payer: true } } }, orderBy: [{ alert: "desc" }, { date: "desc" }, { remoteId: "desc" }], skip, take }), [who, invoices, charges] = await Promise.all([clientNames(rows), invoicesOf(rows), chargedFees(db, rows)]);
    return <section className="panel flush"><DataTable whole headers={["日期", "客户", "账单", "支付方式", "金额", view === "booked" ? "收款账户" : "交易号", "操作"]} numeric={[4]} fit={[0, 2]} empty="这里没有记录。" rows={rows.map(p => { const c = who.get(key(p, p.clientId)), refund = Number(p.amountOut) > 0, invoice = invoices.get(key(p, p.invoiceId)); return [
      p.date, <span key="client">{c ? <Words>{c.company || c.name}</Words> : "—"}{p.alert && <small className="bad-text">{p.alert}</small>}</span>, invoice ? <Link key="invoice" href={at({ open: invoice.id })} scroll={false}>{invoice.number || "#" + p.invoiceId}</Link> : p.invoiceId ? "#" + p.invoiceId : "—", methodName(p) ?? "—",
      <span key="sum" style={nowrap} className={refund ? undefined : "amount-in"}>{refund ? "−" : "+"}{showAmount(refund ? p.amountOut : p.amountIn, p.currency)}{p.actualAmount && p.expense?.originalCurrency === p.actualCurrency && p.actualCurrency !== p.currency && <small>Stripe 实收 {showAmount(p.actualAmount, p.actualCurrency)}</small>}{Number(charges.get(p.id)!.charged) !== 0 && <small>账单手续费 {showAmount(charges.get(p.id)!.charged, p.currency)}</small>}{p.expense && !p.linked && p.expense.fee !== 0n && <small>平台扣除 {formatMoney(p.expense.fee, p.expense.bookedCurrency)} {p.expense.bookedCurrency}</small>}</span>,
      view === "booked" ? <span key="card">{p.expense?.card ? accountName(p.expense.card) : "—"}{p.expense && p.expense.payerId !== p.expense.ownerId && <small>{p.expense.payer.name}代收</small>}{p.linked && <small>对应原有收入</small>}</span> : <span key="transid" className="words">{p.transid || "—"}</span>,
      <span key="actions" className="row-actions">{view === "booked" ? <><Link href={"/expenses/" + p.expenseId}>收支记录</Link>{p.alert && <WhmcsButton op="seen" id={p.id} back={back} label="已核对"/>}<WhmcsButton op="undo" id={p.id} back={back} label="撤销" question={p.linked ? "取消与这笔收入的对应？收入本身保留。" : "从收支里移除这笔，退回待入账？"}/></> : <WhmcsButton op="restore" id={p.id} back={back} label="恢复"/>}</span>]; })}/><PageFoot total={total} unit="笔"/></section>;
  }
  async function InvoiceDrawer({ id }: { id: string }) {
    const invoice = await db.whmcsInvoice.findUnique({ where: { id }, include: { site: { include: { entity: true } }, renewals: { include: { lease: { include: { customer: true, uses: { include: { resource: true } } } } } } } });
    if (!invoice) return <Drawer title="找不到这份账单" closeHref={at()}><p>它可能不在同步范围内了，请返回列表核对。</p></Drawer>;
    const [payments, client, customers] = await Promise.all([db.whmcsPayment.findMany({ where: { siteId: invoice.siteId, invoiceId: invoice.remoteId }, include: { expense: true }, orderBy: { date: "asc" } }), db.whmcsClient.findUnique({ where: { siteId_remoteId: { siteId: invoice.siteId, remoteId: invoice.clientId } }, include: { customer: true } }), db.customer.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, company: true, archived: true } })]);
    const total = new MoneyDecimal(invoice.total).plus(invoice.credit).toFixed(), net = new MoneyDecimal(total).minus(chargedFee(invoice.items, invoice.site.feeItem, total, total, invoice.currency)).toFixed();
    const share = compareShare({ currency: invoice.currency, net, used: invoice.renewals.map(r => ({ leaseId: r.leaseId, name: "", amount: r.amount === null ? "0" : fromMinor(r.amount, r.currency ?? invoice.currency), currency: r.currency ?? invoice.currency })) }, []);
    const items: { text: string; amount: string }[] = invoice.items ? JSON.parse(invoice.items) : [], here = new URLSearchParams([...new URLSearchParams(back), ["open", id]]).toString();
    return <Drawer key={"open" + id} wide title={"账单 " + (invoice.number || "#" + invoice.remoteId)} description={client?.company || client?.name} closeHref={at()}>
      <section><Facts items={[["状态", <Badge key="state">{invoice.gone ? "WHMCS 已删除" : invoiceState(invoice, today)}</Badge>], ["应付金额", showAmount(invoice.total, invoice.currency)], ["已收", Number(invoice.received) ? showAmount(invoice.received, invoice.currency) : ""], ["已退", Number(invoice.refunded) ? showAmount(invoice.refunded, invoice.currency) : ""], ["用余额抵扣", Number(invoice.credit) ? showAmount(invoice.credit, invoice.currency) : ""],
          ["归属主体", invoice.site.entity.name], ["已用来续费", invoice.renewals.length > 0 && <span key="renewals">{invoice.renewals.map(r => <span key={r.id} style={{ display: "block" }}><Link href={"/leases?open=" + r.leaseId}>{leaseTitle(r.lease)}</Link>，至 {r.expiresOn}{r.amount !== null && r.currency && `，${formatMoney(r.amount, r.currency)} ${r.currency}`}</span>)}{share && <small>已续合计 {showAmount(share.taken, invoice.currency)}，账单不含手续费 {showAmount(net, invoice.currency)}{Number(share.gap) > 0 && `，还有 ${showAmount(share.gap, invoice.currency)} 没有对应的租用`}</small>}</span>], ["站点", invoice.site.name], ["账单日期", invoice.issuedOn], ["付款期限", invoice.dueOn], ["付款日期", invoice.paidOn], ["支付方式", names.get(invoice.siteId + " " + (paidBy.get(key(invoice, invoice.remoteId)) ?? invoice.gateway))]]}/>
        {unexplained(invoice) && <p className="notice warning">WHMCS 已标为付清，但缺少 {showAmount(left(invoice), invoice.currency)} 的付款记录，这部分不会入账。请在 WHMCS 的账单里用「添加付款」补上，再同步一次。</p>}
        <p className="row-actions"><a href={`${invoice.site.url}/viewinvoice.php?id=${invoice.remoteId}`} target="_blank" rel="noreferrer">在 WHMCS 打开</a></p></section>
      <section><h3>明细</h3><DataTable headers={["内容", "金额"]} numeric={[1]} empty={invoice.itemStamp ? "没有明细。" : "明细会在下次同步时取回。"} rows={items.map(i => [<span key="text" style={{ whiteSpace: "pre-line" }}>{i.text}</span>, showAmount(i.amount, invoice.currency)])}/></section>
      <section><h3>收付款</h3><DataTable headers={["日期", "支付方式", "交易号", "金额", "入账"]} numeric={[3]} empty="没有收付款记录。" rows={payments.map(p => { const refund = Number(p.amountOut) > 0, done = p.state === "已入账" && p.expense && !p.expense.deleted; return [p.date, methodName(p) ?? "—", <span key="transid" className="words">{p.transid || "—"}</span>, (refund ? "−" : "+") + showAmount(refund ? p.amountOut : p.amountIn, p.currency), done ? <Link key="entry" href={"/expenses/" + p.expenseId}>已入账</Link> : p.state === "已忽略" ? "已忽略" : <Link key="book" href="/whmcs?view=book">待入账</Link>]; })}/></section>
      {client && <section><h3>客户</h3><Facts items={[["名称", client.name], ["公司", client.company], ["邮箱", client.email], ["对应用户", client.customer && <Link href={"/customers?open=" + client.customerId}>{client.customer.name}</Link>]]}/>
        <WhmcsForm op="client" id={client.id} back={here} submitLabel="保存" inline><label>对应「用户管理」里的用户<select name="customerId" defaultValue={client.customerId ?? ""}><option value="">不关联</option>{!client.customerId && <option value="new">按 WHMCS 资料新建用户</option>}{customers.filter(c => !c.archived || c.id === client.customerId).map(c => <option key={c.id} value={c.id}>{c.name}{c.company && `（${c.company}）`}</option>)}</select></label></WhmcsForm></section>}
    </Drawer>;
  }
  function LogDrawer({ site }: { site: typeof sites[number] }) {
    return <Drawer key={"log" + site.id} wide title="同步日志" description={site.name} closeHref={at()}>
      <p className="muted">最近 30 次测试连接和同步的结果，最新的在最前面。</p>
      <DataTable headers={["时间", "操作", "结果"]} empty="还没有测试或同步过。" rows={readLog(site.log).map(l => [<span key="at" style={nowrap}>{exact.format(new Date(l.at))}</span>, <span key="what" style={nowrap}>{l.what}</span>,
        <span key="text"><Badge>{l.ok ? "成功" : "失败"}</Badge><small className={l.ok ? undefined : "bad-text"}>{l.text}</small></span>])}/>
    </Drawer>;
  }
  async function SiteDrawer() {
    const [entities, websites, categories, accounts] = await Promise.all([db.entity.findMany({ where: { OR: [{ archived: false }, { id: editing?.entityId ?? "" }] }, orderBy: [{ type: "desc" }, { name: "asc" }] }), db.website.findMany({ where: { OR: [{ archived: false }, { id: editing?.websiteId ?? "" }] }, orderBy: { name: "asc" } }), db.category.findMany({ where: { kind: "收入" }, orderBy: { name: "asc" } }), receivingAccounts()]);
    return <Drawer key={"edit" + (editing ? editing.id + editing.url : "new")} wide title={editing ? "WHMCS 站点设置" : "添加 WHMCS 站点"} description={editing?.name} closeHref={at()}>
      {query.problem && <p className="notice error" role="alert">{query.problem}</p>}{query.notice && editing && <p className="notice" role="status">{query.notice}</p>}
      {editing && editing.gateways.length > 0 && <section><h3>收款账户和手续费</h3><p className="muted">收款按这里的选择入账。账户属于个人时，自动记为个人代收，出现在「公司间往来」。</p><ul className="hints muted"><li>Stripe、Antom、Cryptomus 等先到平台、再提现的，请在<Link href="/records?tab=cards">银行与账户</Link>用「添加其他账户」各建一个（类型选「其他」），不要直接选银行账户。提现到银行时记一笔转账，否则导入银行流水时会重复计收入。</li><li>对私收款建议在 WHMCS 里单独设一种支付方式，才能对应到个人账户。</li><li>「平台扣除的手续费」是平台实际从收款里扣走的钱，和账单上向客户收取的「{editing.feeItem}」可以不同。默认两者相同；比例不一样时，选「按平台实际费率」填写平台的真实费率。Stripe 等会把实际扣费告诉 WHMCS 的，也可以选「按 WHMCS 记录」。</li><li>网关把账单换成另一种货币收款时，WHMCS 里的金额不是实际收到的。在下面填好 Stripe 密钥后，可以选「以 Stripe 实收的币种、金额和扣费为准」，待入账会改用 Stripe 的数据。已入账的不会自动改动，有变化时会提示。</li><li>每一笔在入账前还可以单独修改并保存。</li><li>WHMCS 里记错的支付方式，可在「待入账」勾选后用「更改支付方式」更正。更正只保存在这里，同步不会覆盖。</li></ul>
        <WhmcsForm op="cards" id={editing.id} back={back} submitLabel="保存收款账户和手续费" inline>{editing.gateways.map(g => <fieldset key={g.id} className="gateway"><legend>{g.name}{editing.gateways.some(o => o.id !== g.id && o.name === g.name) && <small className="muted">（{g.module}）</small>}</legend><label>收款账户<select name={"card:" + g.id} defaultValue={g.cardId ?? ""}><option value="">未选择，核对时再选</option>{accounts.map(c => <option key={c.id} value={c.id}>{label(c)}</option>)}</select></label><FeeFields id={g.id} from={g.feeFrom} rate={g.feeRate} fixed={g.feeFixed} sources={FEE_SOURCES.filter(([value]) => value !== "Stripe" || editing.stripeKey)}/></fieldset>)}</WhmcsForm></section>}
      <section>{editing && <h3>连接和同步</h3>}<WhmcsForm op="save" id={editing?.id} back={back} submitLabel="保存并测试连接" cancelHref={at()}><div className="grid">
        <label className="wide"><span className="required">WHMCS 地址</span><input name="url" required maxLength={300} defaultValue={editing?.url} placeholder="https://example.com/billing" autoComplete="off"/><small>客户登录 WHMCS 的网址，不是后台登录地址。装在子目录里时请带上目录。</small></label>
        <label><span className="required">归属主体</span><select name="entityId" required defaultValue={editing?.entityId ?? ""}><option value="" disabled>请选择</option>{entities.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</select><small>这个站点的收入都归它。</small></label>
        <label>站点名称<input name="name" maxLength={100} defaultValue={editing?.name} placeholder="留空则用域名"/></label>
        <label><span className="required">接口标识（Identifier）</span><input name="identifier" required maxLength={200} defaultValue={editing?.identifier} autoComplete="off"/></label>
        <label><span className={editing ? undefined : "required"}>接口密钥（Secret）</span><input type="password" name="secret" required={!editing} maxLength={200} placeholder={editing ? "已保存，留空则不修改" : ""} autoComplete="new-password"/><small>保存后不再显示。</small></label>
        <label className="wide">访问密钥（选填）<input type="password" name="accessKey" maxLength={200} placeholder={editing?.accessKey ? "已保存，留空则不修改" : ""} autoComplete="new-password"/><small>只有在 WHMCS 的 configuration.php 里设置了 $api_access_key、不用 IP 白名单时才填。</small></label>
        {editing?.accessKey && <label className="wide"><input type="checkbox" name="dropAccessKey"/>清除已保存的访问密钥</label>}
        <label className="wide">Stripe 只读密钥（选填）<input type="password" name="stripeKey" maxLength={300} placeholder={editing?.stripeKey ? "已保存，留空则不修改" : "rk_live_…"} autoComplete="new-password"/><small>用来读取信用卡收款的实收币种、金额和扣费。请在 Stripe 后台的「API 密钥」新建受限密钥，只把 Charges（含退款）和 Balance（含余额交易）设为只读，其余都选无。不接受 sk_ 开头的完整密钥，保存后不再显示。</small></label>
        {editing?.stripeKey && <label className="wide"><input type="checkbox" name="dropStripeKey"/>清除已保存的 Stripe 密钥</label>}
        <label className="wide"><input type="checkbox" name="stripeFees" defaultChecked={editing?.stripeFees ?? true}/>Stripe 另外收取的费用按月记为支出：例如 Radar，交易失败也会收。有支付方式以 Stripe 实收为准并选好收款账户时才记录</label>
        <label><span className="required">从哪天开始同步</span><input type="date" name="startOn" required max={today} defaultValue={editing?.startOn ?? firstDay()}/><small>更早的收付款不会入账，更早但还没付的账单仍会列出。</small></label>
        <label>自动同步<select name="everyHours" defaultValue={editing?.everyHours ?? 24}>{INTERVALS.map(([hours, name]) => <option key={hours} value={hours}>{name}</option>)}</select><small>随时可以手动同步。</small></label>
        <label><span className="required">默认收入分类</span><select name="categoryId" required defaultValue={editing?.categoryId ?? (categories.find(c => c.id === "cat-in-service") ?? categories[0])?.id}>{categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label>对应网站<select name="websiteId" defaultValue={editing?.websiteId ?? ""}><option value="">不指定</option>{websites.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select><small>选填，报表可按网站统计。</small></label>
        <label>账单里的手续费项目<input name="feeItem" maxLength={100} defaultValue={editing?.feeItem ?? "Payment Processing Fee"} autoComplete="off"/><small>账单明细里包含这段文字的项目，算作向客户收取的手续费。</small></label>
        <label className="wide"><input type="checkbox" name="autoBook" defaultChecked={editing?.autoBook}/>同步后自动入账：只处理已选好收款账户、没有疑问的收付款，其余仍等您核对</label></div>
        <details open={!editing}><summary>怎样取得接口凭证</summary><ol className="hints muted"><li>在 WHMCS 后台打开「API 凭证」（Manage API Credentials），先建一个 API 角色，只勾选这几项：{ACTIONS.join("、")}。这些都只能读取。</li><li>用这个角色生成一组新的凭证，把 Identifier 和 Secret 填到上面。</li><li>在「常规设置 → 安全」的 API IP 访问限制里，加入这台服务器的公网 IP。没有加时，测试连接会提示是哪个 IP。</li></ol></details></WhmcsForm></section>
      {editing && <section><h3>删除站点</h3><p className="muted">删除后不再同步，这里的账单副本一并清除。已入账的收入和 WHMCS 里的内容都不受影响。</p><WhmcsButton op="delete" id={editing.id} back={back} label="删除站点" className="link danger-link" question={`删除站点「${editing.name}」？以后重新添加时，已入账的收款会提示可能重复。`}/></section>}
    </Drawer>;
  }
}
