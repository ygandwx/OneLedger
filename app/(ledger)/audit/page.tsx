import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { DataTable } from "@/components/data-table";
import { Badge, PageHead } from "@/components/page";
import { auditRunning, describeChanges, type Change } from "@/lib/audit";
import { AUDITED, fieldLabel } from "@/lib/audit-labels";
import { requireUser } from "@/lib/auth";
import { addDays, validDate } from "@/lib/calendar";
import { db } from "@/lib/db";

type Query = Record<string, string | string[] | undefined>;
const ACTIONS = ["新增", "修改", "删除", "恢复"], SIZE = 50;
const Value = ({ value }: { value: string }) => value.length > 120 ? <details><summary>{value.slice(0, 80)}…</summary><span className="audit-full">{value}</span></details> : <>{value || <span className="muted">空</span>}</>;
function Changes({ model, action, list }: { model: string; action: string; list: Change[] }) {
  const edited = list.some(c => c.from && c.to) || action === "修改" || action === "恢复";
  const rows = <ul className="audit-changes">{list.map(c => <li key={c.field}><span className="muted">{fieldLabel(model, c.field) || c.field}</span> {edited ? <><Value value={c.from}/> → <Value value={c.to}/></> : <Value value={c.to || c.from}/>}</li>)}</ul>;
  return edited ? rows : <details><summary>{action === "删除" ? "删除前的内容" : "内容"}（{list.length} 项）</summary>{rows}</details>;
}

export default async function Audit({ searchParams }: { searchParams: Promise<Query> }) {
  await requireUser();
  const query = await searchParams, field = (key: string) => typeof query[key] === "string" ? query[key].trim().slice(0, 200) : "";
  const model = field("model"), action = field("action"), start = field("start"), end = field("end"), q = field("q"), record = field("record");
  const where: Prisma.AuditLogWhereInput = { ...(model && { model }), ...(action && { action }), ...(record && { recordId: record }), ...(q && { OR: [{ title: { contains: q } }, { changes: { contains: q } }] }),
    at: { ...(validDate(start) && { gte: new Date(start + "T00:00:00") }), ...(validDate(end) && { lt: new Date(addDays(end, 1) + "T00:00:00") }) } };
  const [count, running] = await Promise.all([db.auditLog.count({ where }), auditRunning(db)]);
  const pages = Math.max(1, Math.ceil(count / SIZE)), page = Math.min(pages, Math.max(1, Number.parseInt(field("page"), 10) || 1));
  const logs = await db.auditLog.findMany({ where, orderBy: { id: "desc" }, skip: (page - 1) * SIZE, take: SIZE }), changes = await describeChanges(db, logs);
  const at = new Intl.DateTimeFormat("zh-CN", { timeZone: process.env.TZ || "Asia/Shanghai", dateStyle: "short", timeStyle: "medium" });
  const to = (num: number) => "/audit?" + new URLSearchParams(Object.entries({ model, action, start, end, q, record, page: String(num) }).filter(([, v]) => v));
  const filtered = Boolean(model || action || start || end || q || record);
  return <><PageHead title="操作日志" description="每次新增、修改和删除的内容，由数据库自动记录，不能在页面上修改。"/>
    {!running && <p className="notice error" role="alert">操作日志没有启动，目前的修改没有被记录。请重启应用并查看应用日志。</p>}
    <form className="panel"><div className="grid">
      <label>对象<select name="model" defaultValue={model}><option value="">全部</option>{Object.entries(AUDITED).map(([key, { label }]) => <option key={key} value={key}>{label}</option>)}</select></label>
      <label>操作<select name="action" defaultValue={action}><option value="">全部</option>{ACTIONS.map(a => <option key={a}>{a}</option>)}</select></label>
      <label>起始日期<input type="date" name="start" defaultValue={start}/></label><label>截止日期<input type="date" name="end" defaultValue={end}/></label>
      <label>关键词<input name="q" maxLength={200} defaultValue={q} placeholder="名称或内容"/></label>
    </div><div className="actions" style={{ marginTop: 14 }}><button>筛选</button>{filtered && <Link className="btn secondary" href="/audit">清空条件</Link>}</div></form>
    <section className="panel flush"><h2>{record ? "这条记录的全部变更" : "全部变更"} <small>{count} 条</small></h2>
      <DataTable key={page} pageSize={SIZE} headers={["时间", "操作", "对象", "内容"]} empty={filtered ? "没有符合条件的记录。" : "还没有记录。从现在起的修改会列在这里。"} rows={logs.map(log => [
        <span key="at" style={{ whiteSpace: "nowrap" }}>{at.format(log.at)}</span>, <Badge key="action">{log.action}</Badge>,
        <span key="record">{log.title || "未命名"}<small>{AUDITED[log.model]?.label ?? log.model}{!record && <> · <Link href={"/audit?" + new URLSearchParams({ model: log.model, record: log.recordId })}>全部变更</Link></>}</small></span>,
        <Changes key="changes" model={log.model} action={log.action} list={changes.get(log.id) ?? []}/>])}/>
      {pages > 1 && <div className="actions pager">{page > 1 && <Link className="btn secondary" href={to(page - 1)}>上一页</Link>}<span>{page} / {pages}</span>{page < pages && <Link className="btn secondary" href={to(page + 1)}>下一页</Link>}</div>}</section></>;
}
