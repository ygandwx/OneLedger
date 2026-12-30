import Link from "next/link";
import { BusinessForm } from "./business";
import { ConfirmBusiness } from "./delete-record";
import { noteTitle } from "@/lib/notes";
import { formatMoney } from "@/lib/money";
import type { Link as Linked, linkable } from "@/lib/term-view";

/** The entries that paid for something, each leading to its record and its invoice. */
export function LinkedEntries({ links, back }: { links: Linked[]; back: string }) {
  return <>{links.map(l => <span key={l.id || l.entry.id} style={{ display: "block" }}>
    <Link href={"/expenses/" + l.entry.id}>{l.entry.date} {formatMoney(l.amount, l.entry.bookedCurrency)} {l.entry.bookedCurrency}</Link>
    {l.amount !== l.entry.bookedAmount && <small>这笔共 {formatMoney(l.entry.bookedAmount, l.entry.bookedCurrency)} {l.entry.bookedCurrency}</small>}
    {l.before !== l.amount && <small>已退款 {formatMoney(l.before - l.amount, l.entry.bookedCurrency)} {l.entry.bookedCurrency}</small>}
    <span className="row-actions"><Link href={"/expenses?files=" + l.entry.id}>{l.entry._count.files ? `账单 ${l.entry._count.files} 份` : "上传账单"}</Link>
      {l.id && <ConfirmBusiness kind="term" op="unlink" id={l.id} label="取消关联" question="取消这笔收支与本期的关联？收支记录会保留。" fields={{ back }} danger/>}</span></span>)}</>;
}

/** Chooses an existing entry for one period or fee. */
export function LinkForm({ target, title, back, entries, hint, files }: { files: number; target: string; title: string; back: string; entries: Awaited<ReturnType<typeof linkable>>; hint: string }) {
  return <section id="link"><h3>关联已有收支：{title}</h3>{files > 0 && <p className="muted">已上传的 {files} 份附件会一起带到所选的收支。</p>}{entries.length ? <BusinessForm kind="term" op="link" submitLabel="关联" cancelHref={back} inline>
    <input type="hidden" name="target" value={target}/><input type="hidden" name="back" value={back}/>
    <div className="grid"><label className="wide"><span className="required">收支记录</span><select name="expenseId" required defaultValue="" data-autofocus><option value="" disabled>请选择</option>{entries.map(e => <option key={e.id} value={e.id}>{[e.date, `${e.kind} ${formatMoney(e.free, e.bookedCurrency)} ${e.bookedCurrency}`, e.website?.name || e.counterparty || noteTitle(e.notes), e.free !== e.bookedAmount && `共 ${formatMoney(e.bookedAmount, e.bookedCurrency)}，其余已关联或退款`, e.status === "待确认" && "待确认"].filter(Boolean).join(" · ")}</option>)}</select></label>
      <label>用于本项的金额<input name="amount" inputMode="decimal" placeholder="留空自动分配"/><small>{hint}</small></label></div></BusinessForm>
    : <p className="muted">没有可以关联的收支，请先录入。</p>}</section>;
}
