import Link from "next/link";
import type { NetworkCheck, Resource, StoredFile } from "@prisma/client";
import { BusinessForm, Facts } from "@/components/business";
import { LOA_CATEGORY } from "@/lib/files";
import { asnOf, rpkiText, type Origin } from "@/lib/network-check";
import { canPreview, FilePreview, fileSize } from "../files/entry-files";

type Props = { resource: Resource & { check: NetworkCheck | null; files: StoredFile[] }; preview?: string; at: (changes: Record<string, string>) => string };

/** What only matters for addresses: how they are announced and who may announce them. */
export function NetworkPanel({ resource, preview, at }: Props) {
  const { check, files } = resource, origins: Origin[] = check ? JSON.parse(check.origins) : [], wanted = asnOf(resource.asn);
  const time = new Intl.DateTimeFormat("zh-CN", { timeZone: process.env.TZ || "Asia/Shanghai", dateStyle: "medium", timeStyle: "short" });
  const strange = wanted !== null && origins.filter(o => o.asn !== wanted), stale = check && check.address !== resource.address;
  const shown = files.find(f => f.id === preview);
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
  </>;
}
