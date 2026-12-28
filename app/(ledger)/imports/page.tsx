import Link from "next/link";
import { ActionForm } from "@/components/action-form";
import { CurrencyOptions } from "@/components/currency-options";
import { DataTable } from "@/components/data-table";
import { Drawer } from "@/components/drawer";
import { Badge, PageHead, Tabs } from "@/components/page";
import { currencyNote } from "@/lib/account-currencies";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { importAccounts, readSettings, suggestRows } from "@/lib/imports";
import { formatMoney } from "@/lib/money";
import { accountName, canFundWallet, isWallet } from "@/lib/payment";
import { COLUMN_NAMES, columnsProblem, type Column } from "@/lib/statement";
import { templateHref } from "@/lib/table-templates";
import { submitImport } from "./actions";
import { ImportButton, ImportReview } from "./review";

type Query = { batch?: string; view?: string; columns?: string; new?: string; notice?: string; error?: string };
const views = { "": "待处理", done: "已入账", skipped: "已忽略" } as const;

export default async function Imports({ searchParams }: { searchParams: Promise<Query> }) {
  await requireUser();
  const query = await searchParams;
  return query.batch ? <Batch id={query.batch} query={query}/> : <List query={query}/>;
}

const label = (c: { name: string; type: string; currency: string; extraCurrencies: string; last4: string | null; bank: { name: string } | null; entity: { name: string } }) => [accountName(c), c.last4 && "尾号 " + c.last4, currencyNote(c), c.entity.name].filter(Boolean).join(" · ");

async function List({ query }: { query: Query }) {
  const [batches, accounts] = await Promise.all([db.importBatch.findMany({ include: { card: { include: { bank: true } }, rows: { select: { state: true, date: true } } }, orderBy: { createdAt: "desc" } }), query.new ? importAccounts() : []]);
  return <><PageHead title="流水导入" description="上传银行、支付宝或微信的流水，核对后批量记入收支。"><a className="btn secondary" href={templateHref("statement")} download>下载 CSV 模板</a><Link className="btn" href="/imports?new=1" scroll={false}>导入流水</Link></PageHead>
    {query.notice && <p className="notice" role="status">{query.notice}</p>}
    <section className="panel flush"><DataTable headers={["文件", "账户", "日期范围", "待处理", "已入账", "已忽略", "操作"]} numeric={[3, 4, 5]} empty="还没有导入过流水。" rows={batches.map(b => { const n = (state: string) => b.rows.filter(r => r.state === state).length, days = b.rows.map(r => r.date).sort(); return [
      <Link key="open" href={"/imports?batch=" + b.id}><strong>{b.fileName}</strong></Link>, accountName(b.card), days.length ? `${days[0]} 至 ${days.at(-1)}` : "待设置各列", n("待处理"), n("已入账"), n("已忽略"),
      <span key="actions" className="row-actions"><Link href={"/imports?batch=" + b.id}>{n("待处理") || !days.length ? "继续核对" : "查看"}</Link></span>]; })}/></section>
    {query.new && <Drawer title="导入流水" closeHref="/imports">{query.error && <p className="notice" role="alert">{query.error}</p>}
      {accounts.length ? <section><form action="/api/imports" method="post" encType="multipart/form-data"><div className="grid">
        <label className="wide"><span className="required">流水属于哪个账户</span><select name="cardId" required defaultValue=""><option value="" disabled>请选择</option>{accounts.map(c => <option key={c.id} value={c.id}>{label(c)}</option>)}</select></label>
        <label className="wide"><span className="required">流水文件</span><input type="file" name="file" accept=".csv,.txt,.xlsx" required/><small>CSV 或 xlsx，最大 8 MB，一次最多 5,000 行。</small></label></div><p><button>上传并核对</button></p></form>
        <ul className="muted hints"><li>支付宝：在账单页申请「用于个人对账」的明细，解压后上传 CSV。</li><li>微信：在账单页下载「用于个人对账」的账单，解压后上传。</li><li>银行：在网银的交易明细里导出 CSV 或 Excel。</li><li>只有 PDF 月结单，或想自己整理时：<a href={templateHref("statement")} download>下载 CSV 模板</a>，按列填写后上传。</li><li>上传后只是待核对，确认入账前不会影响收支和报表。</li></ul></section>
        : <p>请先在「银行与账户」添加<Link href="/records?tab=cards">支付账户</Link>。</p>}</Drawer>}
  </>;
}

async function Batch({ id, query }: { id: string; query: Query }) {
  const batch = await db.importBatch.findUnique({ where: { id }, include: { card: { include: { bank: true } }, rows: { include: { expense: true }, orderBy: [{ date: "asc" }, { position: "asc" }] } } });
  if (!batch) return <><PageHead title="找不到这份流水"/><p><Link href="/imports">返回流水导入</Link></p></>;
  const settings = readSettings(batch), view = Object.hasOwn(views, query.view ?? "") ? query.view as keyof typeof views ?? "" : "", state = views[view], pending = batch.rows.filter(r => r.state === "待处理");
  const table: string[][] = batch.table ? JSON.parse(batch.table) : [], unset = Boolean(columnsProblem(settings.columns)), done = batch.rows.filter(r => r.state === "已入账").length, arranging = table.length > 0 && !done && (unset || query.columns === "1");
  const [suggested, categories, owners, cards] = view || !pending.length ? [new Map(), [], [], []] as const : await Promise.all([suggestRows(db, batch.card, pending), db.category.findMany({ orderBy: { name: "asc" } }), db.entity.findMany({ where: { archived: false }, orderBy: [{ type: "asc" }, { name: "asc" }], select: { id: true, name: true } }), importAccounts()]);
  const websites = suggested.size ? new Map((await db.website.findMany()).map(w => [w.id, w.name])) : new Map<string, string>();
  const at = (changes: Record<string, string> = {}) => "/imports?" + new URLSearchParams({ batch: id, ...changes }), money = (r: { amount: bigint; currency: string }) => formatMoney(r.amount, r.currency) + " " + r.currency;
  return <><p><Link href="/imports">返回流水导入</Link></p><PageHead title={batch.fileName} description={accountName(batch.card) + "，确认入账前不会影响收支和报表。"}>
      {done > 0 && <ImportButton id={id} op="undo" label="撤销入账" question={`把这份流水记入的 ${done} 笔从收支里移除，退回待处理？`}/>}{table.length > 0 && !done && !arranging && <Link href={at({ columns: "1" })}>设置各列</Link>}
      <ImportButton id={id} op="delete" label="删除流水" question="删除这份流水？已入账的收支不受影响。"/></PageHead>
    {query.notice && <p className="notice" role="status">{query.notice}</p>}
    {settings.unsureDates && !arranging && !view && <p className="notice warning">日期像 03/04/2026 这样，无法判断先日还是先月，目前按「日/月/年」读取。不对时请在「<Link href={at({ columns: "1" })}>设置各列</Link>」里更改。</p>}
    {Boolean(settings.shortened) && !arranging && <p className="notice warning">有 {settings.shortened} 行的流水号已被 Excel 改成 2.02E+19 这样的写法，不同的流水可能变成同一个号码，所以没有保存，也不用来判断重复。需要流水号时，请上传没有用 Excel 保存过的原文件，或把那一列设为文本格式后重新填写。</p>}
    {Boolean(settings.unreadable) && !arranging && <p className="notice warning">有 {settings.unreadable} 行读不出金额，没有列出，请对照原文件核对。</p>}
    {arranging ? <Columns id={id} table={table} settings={settings} cancel={unset ? "/imports" : at()} account={batch.card}/> : <>
      <Tabs label="处理状态" links={Object.entries(views).map(([key, name]) => ({ href: at(key ? { view: key } : {}), text: `${name} ${batch.rows.filter(r => r.state === name).length}`, active: key === view }))}/>
      <section className="panel">{!view ? pending.length ? <ImportReview key={pending.length + pending[0].id} id={id} rows={pending.map(r => { const s = suggested.get(r.id)!; return { id: r.id, date: r.date, kind: r.kind, amount: money(r), counterparty: r.counterparty, description: r.description, method: r.method, note: r.note, duplicate: s.duplicate, website: websites.get(s.websiteId ?? "") ?? "", categoryId: s.categoryId, ownerId: s.ownerId, source: s.source }; })}
          categories={{ 支出: categories.filter(c => c.kind === "支出"), 收入: categories.filter(c => c.kind === "收入") }} owners={[...owners]}
          sources={isWallet(batch.card.type) ? [{ id: batch.cardId, name: "余额" }, ...cards.filter(c => canFundWallet(c.type)).map(c => ({ id: c.id, name: label(c) }))] : null}/> : <p className="muted">全部处理完了。自己账户之间的转账请记在<Link href="/transfers">转账记录</Link>。</p>
        : <DataTable headers={["日期", "对方与说明", "金额", state === "已入账" ? "收支记录" : "原因", "操作"]} numeric={[2]} empty="这里没有记录。" rows={batch.rows.filter(r => r.state === state).map(r => [
          <span key="date" style={{ whiteSpace: "nowrap" }}>{r.date}</span>, <span key="who">{r.counterparty || r.description || "—"}{r.counterparty && <small>{r.description}</small>}</span>, <span key="sum" className={r.kind === "收入" ? "amount-in" : undefined}>{r.kind === "收入" ? "+" : "−"}{money(r)}</span>,
          state === "已入账" ? r.expense && !r.expense.deleted ? <Link key="entry" href={"/expenses/" + r.expenseId}>查看</Link> : "已移除" : <Badge key="why">{r.note || "手动忽略"}</Badge>, state === "已忽略" ? <ImportButton key="restore" id={id} op="restore" row={r.id} label="恢复"/> : "—"])}/>}</section></>}
  </>;
}

function Columns({ id, table, settings, cancel, account }: { id: string; table: string[][]; settings: ReturnType<typeof readSettings>; cancel: string; account: { currency: string; extraCurrencies: string } }) {
  const width = Math.max(...table.map(r => r.length)), titles = table[settings.header] ?? [], letter = (i: number) => (i > 25 ? String.fromCharCode(64 + Math.floor(i / 26)) : "") + String.fromCharCode(65 + i % 26);
  return <section className="panel"><h2>设置各列</h2>{Boolean(columnsProblem(settings.columns)) && <p className="notice">没有自动认出这份文件的格式，请对照下面的内容选择各列。</p>}
    <ActionForm action={submitImport} submitLabel="按此读取" cancelHref={cancel}><input type="hidden" name="id" value={id}/><input type="hidden" name="op" value="columns"/><div className="grid">
      <label><span className="required">标题在第几行</span><input type="number" name="header" min={1} max={table.length} required defaultValue={settings.header + 1}/></label>
      <label>日期写法<select name="dateOrder" defaultValue={settings.dateOrder}><option value="">自动判断</option><option value="dmy">日/月/年</option><option value="mdy">月/日/年</option></select></label>
      <label>没有币种列时的币种<select name="currency" defaultValue={settings.currency}><CurrencyOptions account={account}/></select></label>
      {(Object.keys(COLUMN_NAMES) as Column[]).map(key => <label key={key}>{COLUMN_NAMES[key]}<select name={"column:" + key} defaultValue={settings.columns[key] ?? ""}><option value="">没有这一列</option>{Array.from({ length: width }, (_, i) => <option key={i} value={i}>{letter(i)}{titles[i] && ` · ${titles[i].slice(0, 30)}`}</option>)}</select></label>)}</div></ActionForm>
    <h3 style={{ marginTop: 22 }}>文件前 30 行</h3><div className="raw-table"><table><thead><tr><th>行</th>{Array.from({ length: width }, (_, i) => <th key={i}>{letter(i)}</th>)}</tr></thead><tbody>{table.slice(0, 30).map((row, n) => <tr key={n}><td>{n + 1}</td>{Array.from({ length: width }, (_, i) => <td key={i}>{row[i]?.slice(0, 60)}</td>)}</tr>)}</tbody></table></div></section>;
}
