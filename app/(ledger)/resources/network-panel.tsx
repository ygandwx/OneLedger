import Link from "next/link";
import type { AbuseReport, NetworkCheck, Resource, StoredFile } from "@prisma/client";
import { BusinessForm, Facts } from "@/components/business";
import { DataTable } from "@/components/data-table";
import { DeleteRecord } from "@/components/delete-record";
import { Badge } from "@/components/page";
import { todayLocal } from "@/lib/calendar";
import { LOA_CATEGORY } from "@/lib/files";
import { ABUSE_TYPES, asnOf, rpkiText, type Origin } from "@/lib/network-check";
import { canPreview, FilePreview, fileSize } from "../files/entry-files";

type Use = { startsOn: string; releasedOn: string | null; leaseId: string; lease: { customer: { name: string } } };
type Props = { resource: Resource & { check: NetworkCheck | null; abuse: AbuseReport[]; files: StoredFile[]; uses: Use[] }; abuse?: string; preview?: string; at: (changes: Record<string, string>) => string };

/** What only matters for addresses: how they are announced, who may announce them, and complaints about them. */
export function NetworkPanel({ resource, abuse, preview, at }: Props) {
  const { check, files } = resource, origins: Origin[] = check ? JSON.parse(check.origins) : [], wanted = asnOf(resource.asn);
  const time = new Intl.DateTimeFormat("zh-CN", { timeZone: process.env.TZ || "Asia/Shanghai", dateStyle: "medium", timeStyle: "short" });
  const strange = wanted !== null && origins.filter(o => o.asn !== wanted), stale = check && check.address !== resource.address;
  const editing = abuse === "new" ? null : resource.abuse.find(a => a.id === abuse), shown = files.find(f => f.id === preview);
  /** Whoever held the address on the day the complaint came in. */
  const holder = (on: string) => resource.uses.find(u => u.startsOn <= on && (!u.releasedOn || u.releasedOn >= on));
  return <>
    <section><h3>公开信息</h3>
      {check ? <><Facts items={[["注册机构", check.registry || "未知"], ["宣告情况", check.prefix ? "已宣告 " + check.prefix : check.problem.includes("宣告情况") ? "未知" : "没有宣告"],
        ["宣告 ASN", origins.length > 0 && <>{origins.map(o => <span key={o.asn} style={{ display: "block" }}>AS{o.asn}<small> {o.holder}</small></span>)}</>],
        ["RPKI", origins.length > 0 && <>{origins.map(o => <span key={o.asn} style={{ display: "block" }}>{origins.length > 1 && `AS${o.asn} `}<span className={"badge" + (o.rpki === "valid" ? " good" : o.rpki.startsWith("invalid") ? " bad" : "")}>{rpkiText[o.rpki] ?? "未知"}</span></span>)}</>],
        ["反向解析", check.reverseDns], ["登记的投诉邮箱", check.abuseContact]]}/>
        {stale && <p className="notice warning">地址已修改，以上是 {check.address} 的信息，请重新查询。</p>}
        {!stale && strange && strange.length > 0 && <p className="notice warning">实际由 {strange.map(o => "AS" + o.asn).join("、")} 宣告，与登记的 AS{wanted} 不同，请核对。</p>}
        {check.problem && <p className="muted">没有查到：{check.problem}</p>}
        <p className="muted">查询于 {time.format(check.checkedAt)}</p></> : <p className="muted">查询注册机构、宣告的 ASN、RPKI、反向解析和投诉邮箱。查询时会把这段 IP 发送给 RIPEstat 和 DNS 服务器。</p>}
      <BusinessForm kind="resource" op="lookup" id={resource.id} submitLabel={check ? "重新查询" : "查询公开信息"} inline/></section>
    <section><h3>LOA 授权书</h3>
      {files.length > 0 && <ul className="file-list">{files.map(f => <li key={f.id} aria-current={f === shown || undefined}><div><strong>{f.title}</strong><small>{f.originalName} · {fileSize(f.size)}{f.expiresOn && ` · ${f.expiresOn} 到期`}</small></div>
        <span className="row-actions">{canPreview(f) && f !== shown && <Link href={at({ preview: f.id })} scroll={false}>预览</Link>}<a href={"/api/files/" + f.id}>下载</a><Link href={"/files?edit=" + f.id}>管理</Link></span></li>)}</ul>}
      {shown && <FilePreview file={shown}/>}
      {!resource.archived && <form action="/api/files" method="post" encType="multipart/form-data"><input type="hidden" name="resourceId" value={resource.id}/><input type="hidden" name="entityId" value={resource.entityId}/><input type="hidden" name="category" value={LOA_CATEGORY}/>
        <div className="grid"><label className="wide"><span className="required">上传 LOA</span><input type="file" name="file" required/><small>最大 25 MB。PDF 和图片可以在线预览。</small></label><label>标题<input name="title" maxLength={200} placeholder="留空则使用文件名"/></label><label>到期日期<input type="date" name="expiresOn"/><small>填写后到期前会提醒。</small></label></div><p><button>上传</button></p></form>}</section>
    <section><h3>滥用投诉</h3><DataTable headers={["收到日期", "投诉", "当时租用用户", "状态", "操作"]} empty="没有投诉记录。" rows={resource.abuse.map(a => { const use = holder(a.receivedOn); return [
        a.receivedOn, <span key="what">{a.type}<small>{[a.address, a.reporter && "来自 " + a.reporter].filter(Boolean).join(" · ")}</small>{a.detail && <small>{a.detail.slice(0, 120)}</small>}</span>,
        use ? <Link key="who" href={"/leases?open=" + use.leaseId}>{use.lease.customer.name}</Link> : "—", <span key="state"><Badge>{a.handledOn ? "已处理" : "待处理"}</Badge>{a.handledOn && <small>{a.handledOn}</small>}</span>, <Link key="edit" href={at({ abuse: a.id })} scroll={false}>{a.handledOn ? "查看" : "处理"}</Link>]; })}/>
      {abuse && editing !== undefined ? <><BusinessForm key={abuse} kind="abuse" op="save" id={editing?.id} submitLabel={editing ? "保存投诉" : "记录投诉"} cancelHref={at({})}><input type="hidden" name="resourceId" value={resource.id}/><div className="grid" style={{ marginTop: 14 }}>
        <label><span className="required">收到日期</span><input type="date" name="receivedOn" required defaultValue={editing?.receivedOn ?? todayLocal()}/></label>
        <label><span className="required">投诉类型</span><select name="type" defaultValue={editing?.type}>{ABUSE_TYPES.map(t => <option key={t}>{t}</option>)}</select></label>
        <label>涉及的 IP<input name="address" maxLength={100} defaultValue={editing?.address} placeholder="选填，须在这段地址内"/></label>
        <label>投诉方<input name="reporter" maxLength={200} defaultValue={editing?.reporter}/></label>
        <label className="wide">投诉内容<textarea name="detail" maxLength={5000} defaultValue={editing?.detail}/></label>
        <label>处理日期<input type="date" name="handledOn" defaultValue={editing?.handledOn ?? ""}/><small>留空表示待处理。</small></label>
        <label>处理结果<input name="result" maxLength={1000} defaultValue={editing?.result}/></label></div></BusinessForm>
        {editing && <DeleteRecord kind="abuse" id={editing.id} name={editing.receivedOn + " 的投诉"}/>}</>
        : <p><Link className="btn secondary" href={at({ abuse: "new" })} scroll={false}>记录投诉</Link></p>}</section>
  </>;
}
