import Link from "next/link";
import { BusinessForm } from "@/components/business";
import { CurrencyOptions } from "@/components/currency-options";
import { DataTable } from "@/components/data-table";
import { DeleteRecord } from "@/components/delete-record";
import { Drawer } from "@/components/drawer";
import { NotesField } from "@/components/notes-field";
import { PageHead } from "@/components/page";
import { requireUser } from "@/lib/auth";
import { todayLocal } from "@/lib/calendar";
import { db } from "@/lib/db";
import { balances, LOAN_TYPES, movements } from "@/lib/intercompany";
import { formatMoney, fromMinor } from "@/lib/money";
import { accountName } from "@/lib/payment";
import { TRANSFER_PURPOSES } from "@/lib/transfer";

type Query = { open?: string; edit?: string; from?: string; to?: string; notice?: string };

export default async function Intercompany({ searchParams }: { searchParams: Promise<Query> }) {
  await requireUser();
  const query = await searchParams, today = todayLocal();
  const [{ list, unsorted }, entities, loan] = await Promise.all([movements(db), db.entity.findMany({ orderBy: [{ type: "asc" }, { name: "asc" }] }), query.edit && query.edit !== "new" ? db.entityLoan.findUnique({ where: { id: query.edit } }) : null]);
  const name = (id: string) => entities.find(e => e.id === id)?.name ?? "未知主体", money = (amount: bigint, currency: string) => formatMoney(amount, currency) + " " + currency;
  const sums = balances(list).sort((a, b) => name(a.debtorId).localeCompare(name(b.debtorId), "zh") || a.currency.localeCompare(b.currency));
  // A pair is addressed the same way whichever side owes at the moment.
  const pairOf = (a: string, b: string) => [a, b].sort().join("_"), at = (changes: Record<string, string> = {}) => "/intercompany?" + new URLSearchParams(changes);
  const [left = "", right = ""] = (query.open ?? "").split("_"), opened = query.open && left !== right && [left, right].every(id => entities.some(e => e.id === id)) ? list.filter(m => pairOf(m.creditorId, m.debtorId) === query.open).sort((a, b) => b.date.localeCompare(a.date)) : null;
  const editing = query.edit === "new" || loan, advances = opened?.filter(m => m.source === "expense") ?? [], mine = sums.filter(s => pairOf(s.creditorId, s.debtorId) === query.open);
  const from = loan?.fromId ?? query.from ?? "", to = loan?.toId ?? query.to ?? "";
  return <><PageHead title="公司间往来" description="公司之间、公司与您个人之间的垫付、代收和借款，按币种分别计算。"><Link className="btn" href={at({ edit: "new" })} scroll={false}>记往来</Link></PageHead>
    {query.notice && <p className="notice" role="status">{query.notice}</p>}
    <section className="panel flush"><h2>谁欠谁</h2><DataTable compact headers={["欠款方", "应付给", "金额", "操作"]} numeric={[2]} empty="目前没有未结清的往来。" rows={sums.map(s => [
      <strong key="debtor">{name(s.debtorId)}</strong>, name(s.creditorId), <strong key="sum">{money(s.amount, s.currency)}</strong>, <Link key="open" href={at({ open: pairOf(s.creditorId, s.debtorId) })} scroll={false}>明细与结清</Link>])}/>
      <p className="muted" style={{ paddingTop: 12 }}>包括收支明细里付款主体与归属主体不同、尚未结清的记录，标为「借款或还款」的转账，以及在这里手动记录的往来。</p></section>
    {unsorted.length > 0 && <section className="panel flush"><h2>待归类的转账 <small>{unsorted.length} 笔</small></h2><DataTable headers={["日期", "转出", "转入", "金额", "用途"]} numeric={[3]} rows={unsorted.map(t => [
      t.date, <span key="from">{t.fromCard.entity.name}<small>{accountName(t.fromCard)}</small></span>, <span key="to">{t.toCard.entity.name}<small>{accountName(t.toCard)}</small></span>, money(t.fromAmount, t.fromCurrency),
      <BusinessForm key={t.id} kind="loan" op="sort" id={t.id} submitLabel="保存" inline><select name="purpose" aria-label="用途" required defaultValue=""><option value="" disabled>请选择</option>{TRANSFER_PURPOSES.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></BusinessForm>])}/>
      <p className="muted" style={{ paddingTop: 12 }}>不同主体账户之间的转账，归类前不计入往来。用来归还垫付款的请选「结清垫付或代收」，再到明细里把对应的垫付标为已结清。</p></section>}
    {query.edit && !editing && <Drawer title="找不到这条往来记录" closeHref={at()}><p>记录可能已被删除，请返回核对。</p></Drawer>}
    {editing && <Drawer key={"edit" + query.edit} title={loan ? "编辑往来" : "记往来"} closeHref={at(query.open ? { open: query.open } : {})}><section>
      <BusinessForm kind="loan" op="save" id={loan?.id} submitLabel="保存" cancelHref={at(query.open ? { open: query.open } : {})}>{query.open && <input type="hidden" name="pair" value={query.open}/>}<div className="grid">
        <label><span className="required">类型</span><select name="type" defaultValue={loan?.type}>{LOAN_TYPES.map(t => <option key={t}>{t}</option>)}</select></label>
        <label><span className="required">日期</span><input type="date" name="date" required max={today} defaultValue={loan?.date ?? today}/></label>
        {([["fromId", "付出方", from], ["toId", "收到方", to]] as const).map(([key, label, value]) => <label key={key}><span className="required">{label}</span><select name={key} required defaultValue={value}><option value="" disabled>请选择</option>{entities.filter(e => !e.archived || e.id === value).map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>)}
        <label><span className="required">金额</span><input name="amount" inputMode="decimal" required defaultValue={loan ? fromMinor(loan.amount, loan.currency) : ""}/></label>
        <label><span className="required">币种</span><select name="currency" defaultValue={loan?.currency ?? "CNY"}><CurrencyOptions/></select></label>
        <NotesField initial={loan?.notes}/></div>
        <p className="muted">付出方借给收到方，收到方就欠付出方。还款时付出方填还钱的一方。已经记在收支明细或转账记录里的，不要在这里重复记录。</p></BusinessForm></section>
      {loan && <section><h3>删除</h3><DeleteRecord kind="loan" id={loan.id} name={`${loan.date} 的${loan.type}`}/></section>}</Drawer>}
    {opened && !editing && <Drawer key={query.open} wide title={`${name(left)} 与 ${name(right)}`} description={mine.map(s => `${name(s.debtorId)} 欠 ${name(s.creditorId)} ${money(s.amount, s.currency)}`).join("；") || "已结清"} closeHref={at()}>
      <section><p className="row-actions"><Link href={at({ edit: "new", open: query.open!, from: left, to: right })} scroll={false}>记往来</Link><Link href="/transfers?new=1">记转账</Link></p>
        <DataTable headers={["日期", "事项", "欠款方", "金额", "操作"]} numeric={[3]} empty="没有未结清的往来。" rows={opened.map(m => [m.date, m.label, name(m.debtorId), money(m.amount, m.currency),
          <Link key="open" href={m.source === "expense" ? "/expenses/" + m.id : m.source === "transfer" ? "/transfers?edit=" + m.id : at({ edit: m.id, open: query.open! })}>{m.source === "loan" ? "编辑" : "查看"}</Link>])}/></section>
      {advances.length > 0 && <section><h3>结清垫付和代收</h3><BusinessForm kind="loan" op="settle" submitLabel="标为已结清" inline><input type="hidden" name="pair" value={query.open}/>
        <div className="pick-list">{advances.map(m => <label key={m.id}><input type="checkbox" name="expenseIds" value={m.id} defaultChecked/><span>{m.date} {m.label}<small>{name(m.debtorId)} 欠 {money(m.amount, m.currency)}</small></span></label>)}</div>
        <p className="muted">钱款结清后在这里标记，它们就不再计入往来。这一步不会生成转账记录。</p></BusinessForm></section>}</Drawer>}
  </>;
}
