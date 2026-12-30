import type { Prisma } from "@prisma/client";
import { readField } from "./business";
import { validDate } from "./calendar";
import { db } from "./db";
import { InvalidRecord } from "./invalid-record";
import { blockWithin, readBlock, readNetwork } from "./network";

type Tx = Prisma.TransactionClient;
export const ABUSE_TYPES = ["垃圾邮件", "攻击或扫描", "钓鱼或恶意软件", "漏洞或被入侵", "版权投诉", "其他"] as const;
/** Stands for "someone who is not on file" in the list of users. */
export const OTHER_USER = "other";

type Use = { startsOn: string; releasedOn: string | null; leaseId: string; lease: { customer: { id: string; name: string } } };
type Placed = { id: string; address: string; uses: Use[] };
type Report = { resourceId: string; receivedOn: string; address: string; userName: string; customer: { id: string; name: string } | null; resource: { address: string } };
export type Abuser = { id?: string; name: string; leaseId?: string };

/**
 * Who abused the address: the user chosen for the record, or else whoever rented it that day. A block may have been
 * split or merged since, so the smallest recorded block around the address that was let decides.
 */
export function abuserOf(report: Report, resources: Placed[]): Abuser | null {
  if (report.customer) return { id: report.customer.id, name: report.customer.name };
  if (report.userName) return { name: report.userName };
  const where = report.address || report.resource.address, on = report.receivedOn;
  const around = resources.filter(r => blockWithin(where, r.address)).sort((a, b) => readBlock(b.address)!.prefix - readBlock(a.address)!.prefix || Number(b.id === report.resourceId) - Number(a.id === report.resourceId));
  for (const r of around) {
    const use = r.uses.filter(u => u.startsOn <= on && (!u.releasedOn || u.releasedOn >= on)).sort((a, b) => b.startsOn.localeCompare(a.startsOn))[0];
    if (use) return { id: use.lease.customer.id, name: use.lease.customer.name, leaseId: use.leaseId };
  }
  return null;
}
/** Whether a record is told with a block: it was made there, or its address lies in it, however the block is split. */
export const abuseConcerns = (report: Pick<Report, "resourceId" | "address" | "resource">, resource: { id: string; address: string }) =>
  report.resourceId === resource.id || blockWithin(report.address || report.resource.address, resource.address);

/** Every record of abuse, latest first, with who did it. */
export async function readAbuse(reader: Tx = db) {
  const [reports, resources] = await Promise.all([
    reader.abuseReport.findMany({ include: { customer: { select: { id: true, name: true } }, resource: { select: { id: true, name: true, address: true } } }, orderBy: [{ receivedOn: "desc" }, { createdAt: "desc" }] }),
    reader.resource.findMany({ where: { type: "IP 地址", uses: { some: {} } }, select: { id: true, address: true, uses: { select: { startsOn: true, releasedOn: true, leaseId: true, lease: { select: { customer: { select: { id: true, name: true } } } } } } } }),
  ]);
  return reports.map(r => ({ ...r, abuser: abuserOf(r, resources) }));
}
export type AbuseRecord = Awaited<ReturnType<typeof readAbuse>>[number];

export async function saveAbuse(tx: Tx, id: string, resourceId: string, form: FormData) {
  const resource = await tx.resource.findUniqueOrThrow({ where: { id: resourceId } });
  if (resource.type !== "IP 地址") throw new InvalidRecord("只有 IP 地址可以记录滥用");
  const receivedOn = readField(form, "receivedOn"), handledOn = readField(form, "handledOn") || null, type = readField(form, "type"), typed = readField(form, "address", 100), user = readField(form, "user");
  if (!validDate(receivedOn) || (handledOn && !validDate(handledOn))) throw new InvalidRecord("请填写有效的日期");
  if (handledOn && handledOn < receivedOn) throw new InvalidRecord("处理日期不能早于滥用日期");
  if (!ABUSE_TYPES.some(t => t === type)) throw new InvalidRecord("请选择滥用类型");
  const address = typed && readNetwork(typed), userName = user === OTHER_USER ? readField(form, "userName") : "", customerId = user && user !== OTHER_USER ? user : null;
  if (address && !blockWithin(address, resource.address)) throw new InvalidRecord(`${address} 不在 ${resource.address} 内，请核对`);
  if (user === OTHER_USER && !userName) throw new InvalidRecord("请填写滥用用户的名称或邮箱");
  if (customerId && !await tx.customer.count({ where: { id: customerId } })) throw new InvalidRecord("请选择有效的用户");
  const data = { receivedOn, handledOn, type, address, customerId, userName, reporter: readField(form, "reporter"), detail: readField(form, "detail", 5000), result: readField(form, "result", 1000) };
  if (!id) return tx.abuseReport.create({ data: { ...data, resourceId } });
  if (!(await tx.abuseReport.updateMany({ where: { id, resourceId }, data })).count) throw new InvalidRecord("找不到这条滥用记录，请刷新核对");
}
