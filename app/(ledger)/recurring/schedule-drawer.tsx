import Link from "next/link";
import { Facts } from "@/components/business";
import { DataTable } from "@/components/data-table";
import { ConfirmBusiness } from "@/components/delete-record";
import { Drawer } from "@/components/drawer";
import { Notes } from "@/components/notes";
import { Badge } from "@/components/page";
import { LinkedEntries, LinkForm } from "@/components/term-parts";
import { TermFiles } from "../files/entry-files";
import { db } from "@/lib/db";
import { formatMoney } from "@/lib/money";
import { DEPOSIT, readTarget, targetFacts } from "@/lib/terms";
import { linkable, type ScheduleView } from "@/lib/term-view";

const money = (amount: bigint, currency: string) => `${formatMoney(amount, currency)} ${currency}`;

/** All that was and will be paid under one item or repeating bill, period by period. */
export async function ScheduleDrawer({ view, closeHref, link, notice, files, preview = "", fileError = "" }: { view: ScheduleView; closeHref: string; link?: string; notice?: string; files?: string; preview?: string; fileError?: string }) {
  const back = `${view.page}?${view.kind === "item" ? "open" : "plan"}=${view.id}`, word = view.income ? "收" : "付";
  const lines = [...view.rows.map(r => ({ ...r, title: `${r.due} 这一期`, currency: view.currency })), ...view.fees], own = lines.map(l => l.target), attached = lines.find(l => l.target === files), picked = link && own.includes(link) ? readTarget(link) : null, facts = picked && await targetFacts(db, picked);
  const entries = facts ? await linkable(db, { entityId: facts.entityId, kinds: facts.returnable ? ["收入", "支出"] : [facts.direction], party: view.contract?.otherName ?? view.title, near: "due" in picked! ? picked.due : view.fees.find(f => f.target === link)?.due ?? view.rows[0]?.due ?? "2000-01-01", itemId: view.kind === "item" ? view.id : undefined }) : [];
  const actions = (target: string, bare: boolean, count: number) => <span className="row-actions">{bare && <Link href={"/expenses/new?" + new URLSearchParams({ term: target, back })}>{view.income ? "录入收款" : "录入账单"}</Link>}<Link href={back + "&link=" + target + "#link"}>{bare ? "关联已有" : "再关联一笔"}</Link>{(bare || count > 0) && <Link href={back + "&files=" + target + "#files"}>{count ? `附件 ${count} 份` : "上传附件"}</Link>}</span>;
  const deposits = view.fees.filter(f => f.kind === DEPOSIT && f.links.some(l => l.entry.status === "已入账"));
  return <Drawer key={view.id + link + files} wide title={view.title} description={[view.income ? "收入" : "支出", view.entity, view.contract?.title].filter(Boolean).join(" · ")} closeHref={closeHref}>
    {notice && <p className="notice" role="status">{notice}</p>}
    <section><Facts items={[["状态", <Badge key="state">{view.status}</Badge>], ["每期金额", view.amount === null ? "未填" : `${money(view.amount, view.currency)}，${view.cycle}`], ["对方", view.contract?.otherName], ["合同期限", view.contract && `${view.contract.startsOn ?? "未填"} 至 ${view.contract.expiresOn ?? "未填到期日"}`],
      [`已${word}期数`, view.last ? `${view.done} / ${view.rows.length} 期` : `${view.done} 期`], [`已${word}合计`, view.totals.map(t => money(t.amount, t.currency)).join("，") || "还没有"], ["押金", deposits.map(f => `${money(f.amount, f.currency)}，${f.state}`).join("；")]]}/>
      <p className="row-actions" style={{ marginTop: 14 }}><Link href={view.kind === "item" ? view.page + "?edit=" + view.id : "/bills?view=plans&plan=" + view.id} scroll={false}>{view.income ? "编辑循环账单" : "编辑事项"}</Link>{view.kind === "item" && <Link href={view.page + "?manage=" + view.id} scroll={false}>暂停、取消与历史</Link>}{view.kind === "item" && <Link href={"/files?recurringId=" + view.id}>事项文件</Link>}{view.contract ? <Link href={"/contracts?open=" + view.contract.id}>查看合同</Link> : <span className="muted">编辑时可以关联合同</span>}</p>
      {view.notes && <Notes>{view.notes}</Notes>}</section>
    {facts && <LinkForm key={link} files={lines.find(l => l.target === link)!.files} target={link!} back={back} entries={entries} title={"due" in picked! ? `${picked.due} 这一期` : facts.title} hint={"feeId" in picked! && facts.returnable ? "留空时只取还没付清或还没退还的押金，多出的部分照常计入收支。币种和押金不同时，请填写金额。" : view.income ? "留空时按应收金额关联，多出的部分用来结清随首期支付的押金等费用。" : "留空时全部算作本期，首期会先扣除随首期支付的费用。"}/>}
    {attached && <TermFiles term={attached.target} title={attached.title} currency={attached.currency} back={back} preview={preview} error={fileError}/>}
    {view.loose.length > 0 && <p className="notice">有 {view.loose.length} 笔支出选了这个事项，但还没有归到哪一期：{view.loose.slice(0, 5).map(e => `${e.date} ${money(e.bookedAmount, e.bookedCurrency)}`).join("、")}。请在对应的期次点「关联」。</p>}
    {view.fees.length > 0 && <section><h3>押金和一次性费用</h3><DataTable whole headers={["费用", "付款日", "金额", "状态", "收支记录"]} numeric={[2]} rows={view.fees.map(f => [
      <span key="fee">{f.title}{f.title !== f.kind && <small>{f.kind}</small>}</span>, <span key="due">{f.due ?? "—"}{f.withFirst && <small>随首期支付</small>}</span>, money(f.amount, f.currency), <Badge key="state">{f.state}</Badge>, <span key="links"><LinkedEntries links={f.links} back={back}/>{actions(f.target, !f.links.length, f.files)}</span>])}/>
      {view.fees.some(f => f.kind === DEPOSIT) && <p className="muted table-note">押金不计入收入和支出，报表里单独列出。退还时，把退还的那笔收支关联到同一项押金。</p>}</section>}
    <section><h3>每一期</h3><DataTable whole headers={["期次", `应${word}日`, "预计金额", `实${word}金额`, "状态", view.income ? "账单与收支记录" : "收支记录"]} numeric={[2, 3]} empty="还没有期次" rows={view.rows.map((r, i) => { const more = r.expected !== null && r.paid > 0n && r.about === null ? r.paid - r.expected : 0n; return [
      <span key="n" style={{ whiteSpace: "nowrap" }}>第 {i + 1} 期{r.from && <small>{r.from} 至 {r.to}</small>}</span>, r.due, r.expected === null ? "—" : money(r.expected, view.currency),
      <span key="paid">{r.links.some(l => l.entry.status === "已入账") ? <>{[...new Set(r.links.map(l => l.entry.bookedCurrency))].map(c => money(r.links.filter(l => l.entry.bookedCurrency === c && l.entry.status === "已入账").reduce((all, l) => all + l.amount, 0n), c)).join("，")}{r.about !== null && <small>约 {money(r.about, view.currency)}</small>}{more !== 0n && <small>比预计{more > 0n ? "多" : "少"} {formatMoney(more < 0n ? -more : more, view.currency)}</small>}</> : "—"}</span>,
      <Badge key="state">{r.state}</Badge>, <span key="links">{r.bill && <Link href={"/bills?view=all&open=" + r.bill.id} style={{ display: "block" }}>{r.bill.number}<small>账单{r.bill.status}</small></Link>}<LinkedEntries links={r.links} back={back}/>{actions(r.target, !r.links.length, r.files)}{view.undo === r.due && !r.links.length && <ConfirmBusiness kind="term" op="undo" id={view.id} label="撤销完成" question={`把 ${r.due} 这一期恢复为未完成？下次到期会改回这一天。`} fields={{ due: r.due, back }} danger/>}{view.kind === "item" && r.state === "已完成，未登记收支" && <ConfirmBusiness kind="term" op="nocost" id={view.id} label="这一期没有支出" question={`确认 ${r.due} 这一期没有支出？以后不再提示登记。`} fields={{ due: r.due, back }} danger/>}</span>]; })}/>
      <p className="muted table-note">预计金额只是计划，不计入收支；关联了收支明细的才算实际{view.income ? "收入" : "支出"}。{!view.last && "没有到期日，先列到未来一年。"}</p></section>
  </Drawer>;
}
