"use client";
import { useState } from "react";
import type { Resource } from "@prisma/client";
import { NotesField } from "@/components/notes-field";
import { PURPOSES, RESOURCE_TYPES } from "@/lib/business-terms";

export function ResourceFields({ entities, initial, entityId, initialType }: { entities: { id: string; name: string }[]; initial: Resource | null; entityId: string; initialType: string }) {
  const [type, setType] = useState(initial?.type ?? initialType);
  const network = type === "IP 地址", server = type === "服务器";
  const text = (name: "vlan" | "gateway" | "mac" | "switchPort" | "powerPort" | "bandwidth" | "traffic", label: string, placeholder?: string) => <label key={name}>{label}<input name={name} maxLength={name === "mac" ? 200 : 100} defaultValue={initial?.[name]} placeholder={placeholder}/></label>;
  return <div className="grid">
    <label><span className="required">所属主体</span><select name="entityId" required defaultValue={entityId}><option value="" disabled>请选择</option>{entities.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
    <label><span className="required">资源类型</span><select name="type" value={type} onChange={event => setType(event.target.value)}>{RESOURCE_TYPES.map(t => <option key={t}>{t}</option>)}</select></label>
    {network && <label className="wide"><span className="required">IP 地址或地址段</span><input name="address" required defaultValue={initial?.address} placeholder="203.0.113.0/24"/><small>支持 IPv4 和 IPv6。整段登记即可，添加后可在详情里拆分成子网出租。</small></label>}
    <label className={network ? undefined : "wide"}><span className={network ? undefined : "required"}>名称</span><input name="name" required={!network} maxLength={100} defaultValue={initial?.name} placeholder={network ? "留空则使用 IP 地址" : type === "服务器" ? "例如 HK-01" : undefined}/></label>
    {network ? <label>ASN<input name="asn" maxLength={40} defaultValue={initial?.asn} placeholder="例如 AS64500"/></label> : <>
      <label className="wide">配置<input name="spec" maxLength={500} defaultValue={initial?.spec} placeholder={type === "服务器" ? "例如 2×E5-2680v4 / 128G / 2×1T SSD" : undefined}/></label>
      <label>{server ? "管理 IP 或方式" : "地址或编号"}<input name="address" maxLength={500} defaultValue={initial?.address} placeholder={server ? "例如 10.0.0.10 或 PIKVM" : undefined}/></label></>}
    {network && [text("vlan", "VLAN", "例如 1001"), text("gateway", "网关")]}
    {server && [text("vlan", "VLAN", "例如 1001，多个用逗号分开"), text("mac", "MAC 地址", "00:11:22:33:44:55"), text("switchPort", "交换机端口"), text("powerPort", "PDU 端口"), text("bandwidth", "带宽", "例如 1Gbps"), text("traffic", "流量", "例如 20T")]}
    <label>机房或地区<input name="location" maxLength={200} defaultValue={initial?.location} placeholder="例如 香港荃湾"/></label>
    <label>供应商<input name="supplier" maxLength={200} defaultValue={initial?.supplier}/></label>
    <label>用途<select name="purpose" defaultValue={initial?.purpose}><option value="">可出租</option>{PURPOSES.map(p => <option key={p}>{p}</option>)}</select><small>自用的不能出租。预留的可以登记租用，登记后预留自动取消。</small></label>
    <NotesField initial={initial?.notes} placeholder="请勿填写服务器密码"/>
  </div>;
}
