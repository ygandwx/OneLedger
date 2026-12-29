import Link from "next/link";
import { BusinessForm } from "@/components/business";
import { DataTable } from "@/components/data-table";
import { DeleteRecord } from "@/components/delete-record";
import { Badge, Words } from "@/components/page";
import { ABUSE_TYPES, OTHER_USER, type AbuseRecord } from "@/lib/abuse";
import { todayLocal } from "@/lib/calendar";
import { AbuseUser } from "./abuse-user";

type Props = { resource: { id: string; address: string; archived: boolean }; records: AbuseRecord[]; customers: { id: string; name: string; archived: boolean }[]; abuse?: string; at: (changes?: Record<string, string>) => string };

/** What was reported about a block or an address in it, and who did it. */
export function AbusePanel({ resource, records, customers, abuse, at }: Props) {
  const editing = records.find(a => a.id === abuse), adding = abuse === "new";
  return <section><h3>滥用记录</h3><DataTable headers={["滥用日期", "滥用情况", "滥用用户", "状态", "操作"]} empty="没有滥用记录。" rows={records.map(a => [
      a.receivedOn, <span key="what"><strong>{a.address || a.resource.address}</strong><small>{[a.type, a.reporter && "来自 " + a.reporter, a.resourceId !== resource.id && "记在 " + a.resource.name].filter(Boolean).join(" · ")}</small>{a.detail && <small>{a.detail.slice(0, 120)}</small>}</span>,
      a.abuser ? <span key="who">{a.abuser.id ? <Link href={"/customers?open=" + a.abuser.id}><Words>{a.abuser.name}</Words></Link> : <Words>{a.abuser.name}</Words>}{a.abuser.leaseId && <small><Link href={"/leases?open=" + a.abuser.leaseId}>当天租用</Link></small>}</span> : <span key="who" className="muted">未知，请选择用户</span>,
      <span key="state"><Badge>{a.handledOn ? "已处理" : "待处理"}</Badge>{a.handledOn && <small>{a.handledOn}</small>}</span>, <Link key="edit" href={at({ abuse: a.id })} scroll={false}>{a.handledOn ? "查看" : "处理"}</Link>])}/>
    {editing || adding ? <><BusinessForm key={abuse} kind="abuse" op="save" id={editing?.id} submitLabel={editing ? "保存滥用记录" : "添加滥用记录"} cancelHref={at()}><input type="hidden" name="resourceId" value={editing?.resourceId ?? resource.id}/><div className="grid" style={{ marginTop: 14 }}>
      <label><span className="required">滥用日期</span><input type="date" name="receivedOn" required defaultValue={editing?.receivedOn ?? todayLocal()}/></label>
      <label><span className="required">滥用类型</span><select name="type" defaultValue={editing?.type}>{ABUSE_TYPES.map(t => <option key={t}>{t}</option>)}</select></label>
      <label>涉及的 IP<input name="address" maxLength={100} defaultValue={editing?.address} placeholder={"须在 " + (editing?.resource.address ?? resource.address) + " 内"}/><small>单个 IP 或地址段，不用先拆分。留空表示整段。</small></label>
      <AbuseUser customers={customers} customerId={editing?.customerId ?? ""} userName={editing?.userName ?? ""} other={OTHER_USER}/>
      <label>投诉方或来源<input name="reporter" maxLength={200} defaultValue={editing?.reporter}/></label>
      <label className="wide">说明<textarea name="detail" maxLength={5000} defaultValue={editing?.detail}/></label>
      <label>处理日期<input type="date" name="handledOn" defaultValue={editing?.handledOn ?? ""}/><small>留空表示待处理。</small></label>
      <label>处理结果<input name="result" maxLength={1000} defaultValue={editing?.result}/></label></div></BusinessForm>
      {editing && <DeleteRecord kind="abuse" id={editing.id} name={editing.receivedOn + " 的滥用记录"}/>}</>
      : !resource.archived && <p><Link className="btn secondary" href={at({ abuse: "new" })} scroll={false}>添加滥用记录</Link></p>}</section>;
}
