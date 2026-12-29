import Link from "next/link";
import { BusinessForm, Facts } from "@/components/business";
import { DataTable } from "@/components/data-table";
import { ConfirmBusiness } from "@/components/delete-record";
import { Drawer } from "@/components/drawer";
import { FilterForm } from "@/components/filter-form";
import { Notes } from "@/components/notes";
import { NotesField } from "@/components/notes-field";
import { PageHead } from "@/components/page";
import { requireUser } from "@/lib/auth";
import { todayLocal, validDate } from "@/lib/calendar";
import { db } from "@/lib/db";
import { entryNet } from "@/lib/expense-form";
import { isMainland } from "@/lib/jurisdictions";
import { formatMoney } from "@/lib/money";
import { accountName } from "@/lib/payment";
import { claimAmount, claimState, CLAIM_STATES, companyFinder, FUND_ACTIONS, type FundTotals, fundTotals, payeeOf, readFunds, stillHeld, stillLent } from "@/lib/petty-cash";
import { PETTY_TYPE } from "@/lib/records";
import { fundKind } from "@/lib/transfer";
import { Claims } from "./claims";

type Query = Record<string, string | string[] | undefined>;
const money = (amount: bigint, currency: string) => formatMoney(amount, currency) + " " + currency;

export default async function PettyCash({ searchParams }: { searchParams: Promise<Query> }) {
  await requireUser();
  const query = await searchParams, today = todayLocal(), field = (key: string) => typeof query[key] === "string" ? query[key] : "";
  const [{ people, transfers, entries, claimCompanies }, entities] = await Promise.all([readFunds(db), db.entity.findMany({ where: { type: "公司", archived: false }, include: { profile: { select: { jurisdiction: true } } }, orderBy: { name: "asc" } })]);
  const companies = entities.filter(e => isMainland({ type: e.type, jurisdiction: e.profile?.jurisdiction })), several = new Set(people.map(p => p.entityId)).size > 1;
  const personName = (p: typeof people[number]) => p.accountHolder || p.name, fullName = (p: typeof people[number]) => personName(p) + (several ? " · " + p.entity.name : "");
  const standing = people.map(person => ({ person, sums: fundTotals(person.id, transfers, entries) })).filter(({ person, sums }) => !person.archived || sums.some(s => stillHeld(s) || s.waiting || stillLent(s)));
  const each = (sums: FundTotals[], fallback: string, of: (s: FundTotals) => bigint) => { const lines = (sums.length ? sums : [null]).map(s => s ? money(of(s), s.currency) : "0.00 " + fallback); return <>{lines.map(line => <span key={line} style={{ display: "block" }}>{line}</span>)}</>; };
  /** Which way the money still has to go. */
  const owing = (sums: FundTotals[], fallback: string) => sums.length ? <>{sums.map(s => { const held = stillHeld(s); return <span key={s.currency} style={{ display: "block" }}><strong>{money(held < 0n ? -held : held, s.currency)}</strong>{held < 0n && <small>公司应付给对方</small>}{s.waiting !== 0n && <small>{held - s.waiting < 0n ? `待报销通过后公司应付 ${money(s.waiting - held, s.currency)}` : `待报销通过后还剩 ${money(held - s.waiting, s.currency)}`}</small>}</span>; })}</> : "0.00 " + fallback;

  const chosen = people.find(p => p.id === field("person")), state = CLAIM_STATES.find(s => s === field("state")) ?? "", group = field("group") === "none" ? "none" : claimCompanies.find(c => c.id === field("group"))?.id ?? "", start = field("start"), end = field("end"), search = field("q").trim().toLowerCase();
  const filters = new URLSearchParams(Object.entries({ person: chosen?.id ?? "", state, group, start, end, q: field("q") }).filter(([, value]) => value)), at = (panel: Record<string, string> = {}) => { const next = new URLSearchParams(filters); for (const [key, value] of Object.entries(panel)) next.set(key, value); return "/petty-cash" + (next.size ? "?" + next : ""); };
  const companyAt = companyFinder(claimCompanies), nameOf = (e: typeof entries[number]) => companyAt(payeeOf(e))?.name ?? payeeOf(e), holder = new Map(people.map(p => [p.id, p]));
  // Spending refunded in full leaves nothing to claim.
  const claims = entries.filter(e => e.kind === "支出" && claimAmount(e) !== 0n), shown = claims.filter(e => (!chosen || e.cardId === chosen.id) && (!state || claimState(e) === state) && (!group || (companyAt(payeeOf(e))?.id ?? "none") === group) && (!validDate(start) || e.date >= start) && (!validDate(end) || e.date <= end)
    && (!search || [nameOf(e), payeeOf(e), e.orderNumber, e.notes, e.category.name, formatMoney(claimAmount(e), e.bookedCurrency), formatMoney(claimAmount(e), e.bookedCurrency).replaceAll(",", "")].some(text => text.toLowerCase().includes(search))));
  const within = (id: string) => claims.filter(e => companyAt(payeeOf(e))?.id === id), sumOf = (list: typeof claims) => [...new Set(list.map(e => e.bookedCurrency))].map(c => money(list.filter(e => e.bookedCurrency === c).reduce((sum, e) => sum + claimAmount(e), 0n), c)), managed = claimCompanies.find(c => c.id === field("manage"));
  const opened = people.find(p => p.id === field("open")), into = field("into"), adding = field("new"), movesOf = (id: string) => transfers.filter(t => t.fromCardId === id || t.toCardId === id);
  const accounts = adding === "move" ? await db.card.findMany({ where: { archived: false, type: { not: PETTY_TYPE }, entityId: { in: people.map(p => p.entityId) } }, include: { bank: true }, orderBy: [{ bank: { name: "asc" } }, { name: "asc" }] }) : [];
  const active = people.filter(p => !p.archived), target = active.find(p => p.id === into) ?? (active.length === 1 ? active[0] : undefined);

  return <><PageHead title="备用金与借款" description="中国大陆公司付给个人的备用金、报销款和借款，以及他们垫付后等待报销的支出。">
      {companies.length > 0 && <Link className="btn secondary" href={at({ new: "person" })} scroll={false}>添加人员</Link>}{active.length > 0 && <Link className="btn" href={at({ new: "move" })} scroll={false}>记领用或归还</Link>}</PageHead>
    {field("notice") && <p className="notice" role="status">{field("notice")}</p>}
    <section className="panel flush"><h2>每人情况</h2><DataTable compact headers={["人员", "备用金净领用", "已付报销款", "已报销", "还需核销或退回", "待报销", "借款未还", "操作"]} numeric={[1, 2, 3, 4, 5, 6]} empty={companies.length ? "还没有人员，请先点「添加人员」。" : "还没有注册地为中国大陆的公司。请先在「个人与公司」填写公司的注册地。"} rows={standing.map(({ person, sums }) => [
      <span key="who"><strong>{personName(person)}</strong><small>{person.entity.name}{person.archived && " · 已归档"}</small></span>, each(sums, person.currency, s => s.given + s.received), each(sums, person.currency, s => s.paid), each(sums, person.currency, s => s.approved), owing(sums, person.currency),
      each(sums, person.currency, s => s.waiting), each(sums, person.currency, stillLent), <span className="row-actions" key="open"><Link href={at({ open: person.id })} scroll={false}>往来明细</Link><Link href={"/petty-cash?person=" + person.id} scroll={false}>凭证</Link></span>])}/>
      <p className="muted" style={{ paddingTop: 12 }}>还需核销或退回 = 备用金净领用 + 已付报销款 − 已报销。借款单独计算，只有归还才会减少。</p></section>
    {(claims.length > 0 || claimCompanies.length > 0) && <section className="panel flush"><h2>自定义公司 <small>{claimCompanies.length} 家</small><Link className="fold-all" href={at({ new: "company" })} scroll={false}>新建</Link></h2>
      <DataTable compact headers={["名称", "收款方", "凭证", "合计", "操作"]} numeric={[2, 3]} empty="还没有自定义公司。新建后，在下面勾选凭证，再选择公司加入。" rows={claimCompanies.map(c => { const list = within(c.id); return [<strong key="name">{c.name}</strong>, `${c.payees.length} 个`, `${list.length} 笔`, <span key="sum">{list.length ? sumOf(list).map(s => <span key={s} style={{ display: "block" }}>{s}</span>) : "—"}</span>,
        <span className="row-actions" key="open"><Link href={"/petty-cash?group=" + c.id} scroll={false}>查看凭证</Link><Link href={at({ manage: c.id })} scroll={false}>管理</Link></span>]; })}/></section>}
    <FilterForm className="panel"><div className="grid">
      <label>人员<select name="person" defaultValue={chosen?.id ?? ""}><option value="">全部</option>{people.map(p => <option key={p.id} value={p.id}>{fullName(p)}</option>)}</select></label>
      <label>报销状态<select name="state" defaultValue={state}><option value="">全部</option>{CLAIM_STATES.map(s => <option key={s}>{s}</option>)}</select></label>
      <label>起始日期<input type="date" name="start" defaultValue={start}/></label><label>截止日期<input type="date" name="end" defaultValue={end}/></label>
      <label>自定义公司<select name="group" defaultValue={group}><option value="">全部</option><option value="none">未加入</option>{claimCompanies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      <label>搜索<input type="search" name="q" defaultValue={field("q")} placeholder="收款方、发票号码、分类、备注或金额"/></label></div>
      {filters.size > 0 && <div className="actions" style={{ marginTop: 14 }}><Link className="btn secondary" href="/petty-cash" scroll={false}>清空条件</Link></div>}</FilterForm>
    <section className="panel"><h2>垫付凭证 <small>{shown.length} 笔，{new Set(shown.map(nameOf)).size} 家公司或个人</small></h2>
      <Claims today={today} companies={claimCompanies.map(c => ({ id: c.id, name: c.name }))} back={"/petty-cash?" + filters} empty={filters.size ? "没有符合条件的凭证。" : "还没有垫付凭证。记支出时，把支付账户选为这个人的备用金账户，就会出现在这里。"}
        repayments={transfers.filter(t => holder.has(t.toCardId) && fundKind(t.fundKind) !== "借款").map(t => ({ id: t.id, cardId: t.toCardId, label: `${t.date} ${fundKind(t.fundKind)} ${money(t.toAmount, t.toCurrency)}` }))}
        rows={shown.map(e => { const amount = claimAmount(e); return { id: e.id, cardId: e.cardId!, person: fullName(holder.get(e.cardId!)!), date: e.date, who: nameOf(e), payee: payeeOf(e), merged: claimCompanies.some(c => c.payees.some(p => p.payee === payeeOf(e))), amount: money(amount, e.bookedCurrency), value: String(amount), currency: e.bookedCurrency, state: claimState(e), files: e._count.files,
          about: [e.category.name, e.orderNumber && "发票或单号 " + e.orderNumber, e.refunds.length > 0 && "已扣除退款"].filter(Boolean).join(" · "),
          more: [e.claimedOn && claimState(e) === "已报销" && `${e.claimedOn} 报销`, e.claimTransfer && `对应 ${e.claimTransfer.date} 的${fundKind(e.claimTransfer.fundKind)} ${money(e.claimTransfer.toAmount, e.claimTransfer.toCurrency)}`, claimState(e) === "已退回" && (e.claimNote ? "退回原因：" + e.claimNote : "不计入支出")].filter(Boolean).join(" · ") }; })}/></section>
    {field("open") && !adding && (opened ? <Drawer key={opened.id} wide title={personName(opened)} description={opened.entity.name} closeHref={at()}>
      <section>{fundTotals(opened.id, transfers, entries).map(s => <Facts key={s.currency} items={[["备用金净领用", money(s.given, s.currency)], ["已付报销款", s.paid ? money(s.paid, s.currency) : null], ["代公司收款", s.received ? money(s.received, s.currency) : null], ["已报销", money(s.approved, s.currency)], ["还需核销或退回", stillHeld(s) < 0n ? `公司应付给对方 ${money(-stillHeld(s), s.currency)}` : money(stillHeld(s), s.currency)], ["待报销", money(s.waiting, s.currency)], ["借款", s.lent || s.repaid ? `借出 ${money(s.lent, s.currency)}，已还 ${money(s.repaid, s.currency)}，未还 ${money(stillLent(s), s.currency)}` : null]]}/>)}
        {opened.notes && <div style={{ marginTop: 12 }}><Notes>{opened.notes}</Notes></div>}
        <p className="row-actions" style={{ marginTop: 12 }}>{!opened.archived && <Link href={at({ new: "move", into: opened.id })} scroll={false}>记领用或归还</Link>}<Link href={"/petty-cash?person=" + opened.id}>查看凭证</Link><Link href={"/records?tab=cards&edit=" + opened.id}>编辑资料</Link></p></section>
      <section><h3>公司与{personName(opened)}的往来</h3><DataTable headers={["日期", "事项", "金额", "公司账户", "操作"]} numeric={[2]} empty="还没有往来。" rows={[
        ...movesOf(opened.id).map(t => { const got = t.toCardId === opened.id, kind = fundKind(t.fundKind), tied = t.claims.reduce((sum, c) => sum + claimAmount(c), 0n), other = got ? t.fromCard : t.toCard; return { date: t.date, cells: [t.date, <span key="kind">{kind === "备用金" ? got ? "领用备用金" : "退回备用金" : kind === "借款" ? got ? "借出" : "归还借款" : got ? "支付报销款" : "退回报销款"}{t.claims.length > 0 && <small>对应 {t.claims.length} 笔凭证，共 {money(tied, t.claims[0].bookedCurrency)}</small>}{t.notes && <Notes>{t.notes}</Notes>}</span>,
          <span key="sum">{got ? "" : "−"}{got ? money(t.toAmount, t.toCurrency) : money(t.fromAmount + t.fee, t.fromCurrency)}</span>, accountName(other), <Link key="edit" href={"/transfers?edit=" + t.id}>编辑</Link>] }; }),
        ...entries.filter(e => e.cardId === opened.id && e.kind === "收入").map(e => ({ date: e.date, cells: [e.date, <span key="kind">代公司收款<small>{payeeOf(e)}</small></span>, money(entryNet(e), e.bookedCurrency), "—", <Link key="edit" href={"/expenses/" + e.id}>编辑</Link>] })),
      ].sort((a, b) => b.date.localeCompare(a.date)).map(r => r.cells)}/></section></Drawer> : <Drawer title="找不到这个人" closeHref={at()}><p>记录可能已被删除，请返回核对。</p></Drawer>)}
    {adding === "company" && <Drawer title="新建自定义公司" closeHref={at()}><section><BusinessForm kind="fund" op="company" submitLabel="新建" cancelHref={at()}><input type="hidden" name="back" value={at() + (filters.size ? "" : "?")}/>
      <label><span className="required">名称</span><input name="name" required maxLength={100} data-autofocus placeholder="例如 京东"/></label><p className="muted">只用于把垫付凭证归到一起显示，发票上的收款方不会改动。</p></BusinessForm></section></Drawer>}
    {field("manage") && !adding && (managed ? <Drawer key={managed.id} title={managed.name} description={[`${within(managed.id).length} 笔凭证`, ...sumOf(within(managed.id))].join(" · ")} closeHref={at()}>
      <section><h3>名称</h3><BusinessForm kind="fund" op="company" id={managed.id} submitLabel="保存名称" inline><input type="hidden" name="back" value={at({ manage: managed.id })}/><label><span className="required">名称</span><input name="name" required maxLength={100} defaultValue={managed.name}/></label></BusinessForm></section>
      <section><h3>已加入的收款方 <small>{managed.payees.length} 个</small></h3>{managed.payees.length ? <BusinessForm key={managed.payees.length} kind="fund" op="dropPayees" submitLabel="移出勾选的收款方" inline><input type="hidden" name="back" value={at({ manage: managed.id })}/>
        <ul className="payee-list">{managed.payees.map(({ payee }) => { const list = claims.filter(e => payeeOf(e) === payee); return <li key={payee}><label><input type="checkbox" name="payees" value={payee}/><span>{payee}<small>{list.length} 笔{list.length > 0 && "，" + sumOf(list).join("、")}</small></span></label></li>; })}</ul></BusinessForm>
        : <p className="muted">还没有收款方。在垫付凭证里勾选后，选择「{managed.name}」并点「加入」。</p>}</section>
      <section><h3>删除</h3><p className="muted">只删除这家自定义公司，凭证都会保留，并恢复按原收款方显示。</p><ConfirmBusiness kind="fund" op="dropCompany" id={managed.id} label="删除自定义公司" question={`删除自定义公司「${managed.name}」？其中 ${managed.payees.length} 个收款方会恢复单独显示，凭证不会删除。`} danger fields={{ back: at() + (filters.size ? "" : "?") }}/></section>
    </Drawer> : <Drawer title="找不到这家自定义公司" closeHref={at()}><p>它可能已被删除，请返回核对。</p></Drawer>)}
    {adding === "person" && <Drawer title="添加人员" closeHref={at()}><section><BusinessForm kind="fund" op="person" submitLabel="添加" cancelHref={at()}><div className="grid">
      <label><span className="required">公司</span><select name="entityId" required defaultValue={companies.length === 1 ? companies[0].id : ""}><option value="" disabled>请选择</option>{companies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      <label><span className="required">姓名</span><input name="name" required maxLength={50} data-autofocus/></label></div>
      <p className="muted">会为这个人建立一个账户，也显示在「银行与账户」。他用自己的钱替公司付款时，记支出选这个账户，公司之后再报销。</p></BusinessForm></section></Drawer>}
    {adding === "move" && active.length > 0 && <Drawer key={"move" + into} title="记领用或归还" closeHref={into ? at({ open: into }) : at()}><section><BusinessForm kind="fund" op="move" submitLabel="保存" cancelHref={into ? at({ open: into }) : at()}><div className="grid">
      <label><span className="required">人员</span><select name="cardId" required defaultValue={target?.id ?? ""}><option value="" disabled>请选择</option>{active.map(p => <option key={p.id} value={p.id}>{fullName(p)}</option>)}</select></label>
      <label><span className="required">事项</span><select name="action" required defaultValue="give">{Object.entries(FUND_ACTIONS).map(([key, a]) => <option key={key} value={key}>{a.label}</option>)}</select></label>
      <label><span className="required">日期</span><input type="date" name="date" required max={today} defaultValue={today}/></label>
      <label><span className="required">金额</span><input name="amount" inputMode="decimal" required/><small>{[...new Set((target ? [target] : active).map(p => p.currency))].join("、")}。其他币种请在「转账记录」登记。</small></label>
      <label className="wide"><span className="required">公司账户</span><select name="accountId" required defaultValue=""><option value="" disabled>请选择</option>{accounts.filter(a => !target || several || a.entityId === target.entityId).map(a => <option key={a.id} value={a.id}>{accountName(a)}{several && " · " + entities.find(e => e.id === a.entityId)?.name}</option>)}</select></label>
      <label>流水号<input name="reference" maxLength={200}/></label><NotesField/></div>
      <p className="muted">会生成一笔转账记录。本金不计入收支，请不要在「转账记录」里再记一次。</p></BusinessForm></section></Drawer>}
  </>;
}
