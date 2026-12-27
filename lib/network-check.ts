import { resolveNs, reverse } from "node:dns/promises";
import type { Prisma } from "@prisma/client";
import { readField } from "./business";
import { validDate } from "./calendar";
import { db } from "./db";
import { InvalidRecord } from "./invalid-record";
import { networksOverlap, readBlock, readNetwork } from "./network";
import { getJson, isPublicAddress, netProblem } from "./public-net";

export const ABUSE_TYPES = ["垃圾邮件", "攻击或扫描", "钓鱼或恶意软件", "版权投诉", "其他"] as const;
export type Origin = { asn: number; holder: string; rpki: string };
export const rpkiText: Record<string, string> = { valid: "有效", invalid_asn: "无效，ASN 不符", invalid_length: "无效，前缀过长", unknown: "未签发 ROA" };
const registries: Record<string, string> = { ripe: "RIPE NCC（欧洲、中东）", apnic: "APNIC（亚太）", arin: "ARIN（北美）", lacnic: "LACNIC（拉美）", afrinic: "AFRINIC（非洲）" };
export const asnOf = (text: string) => { const digits = /^\s*(?:AS)?\s*(\d{1,10})\s*$/i.exec(text)?.[1]; return digits ? Number(digits) : null; };

/** The reverse zone that serves a block: whole /24s for IPv4, four bits a step for IPv6. A single address has a name of its own. */
export function reverseZone(address: string) {
  const block = readBlock(address)!, plain = address.split("/")[0];
  if (block.version === 4) return plain.split(".").slice(0, 3).reverse().join(".") + ".in-addr.arpa";
  const digits = block.first.toString(16).padStart(32, "0").slice(0, Math.min(32, Math.ceil(block.prefix / 4)));
  return [...digits].reverse().join(".") + ".ip6.arpa";
}
async function reverseDns(address: string) {
  const block = readBlock(address)!;
  try {
    if (block.first === block.last) return "PTR " + (await reverse(address)).slice(0, 5).join("、");
    return "由 " + (await resolveNs(reverseZone(address))).sort().slice(0, 6).join("、") + " 解析";
  } catch (error) {
    if (["ENOTFOUND", "ENODATA"].includes((error as { code?: string }).code ?? "")) return "未设置";
    throw error;
  }
}

type Stat<T> = { data: T } | null;
const stat = async <T>(call: string, params: Record<string, string>) => {
  const answer = await getJson(`https://stat.ripe.net/data/${call}/data.json?` + new URLSearchParams(params)) as Stat<T>;
  if (!answer?.data) throw Error("没有返回结果");
  return answer.data;
};

/** Reads what RIPEstat and the DNS publicly say about an address block. Each part that fails is named, the others are kept. */
export async function checkNetwork(id: string) {
  const resource = await db.resource.findUniqueOrThrow({ where: { id } });
  if (resource.type !== "IP 地址") throw new InvalidRecord("只有 IP 地址可以查询");
  const address = readNetwork(resource.address);
  if (!isPublicAddress(address.split("/")[0])) throw new InvalidRecord("这是内网或保留地址，没有公开的注册信息");
  const problems: string[] = [];
  const attempt = <T>(label: string, work: Promise<T>) => work.catch(error => { problems.push(label + "：" + (netProblem(error) || (error instanceof Error ? error.message : "查询失败"))); return null; });
  const [overview, contact, dns] = await Promise.all([
    attempt("宣告情况", stat<{ announced: boolean; resource: string; asns: { asn: number; holder: string }[] }>("prefix-overview", { resource: address })),
    attempt("注册机构", stat<{ authoritative_rir?: string; abuse_contacts?: string[] }>("abuse-contact-finder", { resource: address })),
    attempt("反向解析", reverseDns(address)),
  ]);
  const prefix = overview?.announced ? overview.resource : "";
  const origins: Origin[] = await Promise.all((prefix ? overview!.asns : []).slice(0, 5).map(async ({ asn, holder }) => ({ asn, holder,
    rpki: (await attempt("RPKI", stat<{ status: string }>("rpki-validation", { resource: String(asn), prefix })))?.status ?? "" })));
  const data = { address, checkedAt: new Date(), registry: registries[contact?.authoritative_rir ?? ""] ?? "", prefix, origins: JSON.stringify(origins),
    abuseContact: (contact?.abuse_contacts ?? []).join("、").slice(0, 500), reverseDns: dns ?? "", problem: [...new Set(problems)].join("；").slice(0, 500) };
  await db.networkCheck.upsert({ where: { resourceId: id }, create: { resourceId: id, ...data }, update: data });
  return data.problem;
}

export async function saveAbuse(tx: Prisma.TransactionClient, id: string, resourceId: string, form: FormData) {
  const resource = await tx.resource.findUniqueOrThrow({ where: { id: resourceId } });
  const receivedOn = readField(form, "receivedOn"), handledOn = readField(form, "handledOn") || null, type = readField(form, "type"), typed = readField(form, "address", 100);
  if (!validDate(receivedOn) || (handledOn && !validDate(handledOn))) throw new InvalidRecord("请填写有效的日期");
  if (handledOn && handledOn < receivedOn) throw new InvalidRecord("处理日期不能早于收到日期");
  if (!ABUSE_TYPES.some(t => t === type)) throw new InvalidRecord("请选择投诉类型");
  const address = typed && readNetwork(typed);
  if (address && !networksOverlap(address, resource.address)) throw new InvalidRecord(`${address} 不在 ${resource.address} 内，请核对`);
  const data = { receivedOn, handledOn, type, address, reporter: readField(form, "reporter"), detail: readField(form, "detail", 5000), result: readField(form, "result", 1000) };
  if (!id) return tx.abuseReport.create({ data: { ...data, resourceId } });
  if (!(await tx.abuseReport.updateMany({ where: { id, resourceId }, data })).count) throw new InvalidRecord("找不到这条投诉，请刷新核对");
}
