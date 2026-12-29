import type { LeaseLog, Prisma, Resource } from "@prisma/client";
import { CONTRACT_STATES, CYCLES, periodEnd, PURPOSES, RESOURCE_TYPES, vlansOf } from "./business-terms";
import { addDays, validDate } from "./calendar";
import { InvalidRecord } from "./invalid-record";
import { renewalInvoice } from "./lease-invoices";
import { isCurrency, toMinor } from "./money";
import { countSubnets, freeBlocks, networksOverlap, networkTree, nextSubnets, readBlock, readNetwork, subnetPrefixes } from "./network";
import { settleNotices } from "./notices";
import { endedBefore } from "./terms";

type Tx = Prisma.TransactionClient;
export const LEASE_NOTICE = "租用到期", CONTRACT_NOTICE = "合同到期", RELEASE_NOTICE = "自动退租";

export const readField = (form: FormData, key: string, limit = 200) => {
  const value = String(form.get(key) ?? "").trim();
  if (value.length > limit) throw new InvalidRecord(`填写的内容过长，每项最多 ${limit} 个字`);
  return value;
};
export function readMoney(value: string, currency: string) {
  if (!isCurrency(currency)) throw new InvalidRecord("请选择有效的币种");
  if (!value) return null;
  let amount = -1n;
  try { amount = toMinor(value, currency); } catch {}
  if (amount < 0n) throw new InvalidRecord("金额无效，请填写不小于零的数字，并检查小数位数");
  return amount;
}
export function readReminderDays(value: string, fallback: string) {
  const days = (value || fallback).split(/[,，\s]+/).filter(Boolean);
  if (days.some(day => !/^\d{1,3}$/.test(day) || Number(day) > 365)) throw new InvalidRecord("提醒天数须为 0 至 365 的整数，用逗号分隔");
  return [...new Set(days.map(Number))].sort((a, b) => b - a).join(",");
}
function readDate(value: string, label: string) {
  if (!validDate(value)) throw new InvalidRecord("请填写有效的" + label);
  return value;
}
/** Network card addresses, one or several, in one spelling so they can be found again. */
export function readMacs(value: string) {
  return value.split(/[\s,，;；、]+/).filter(Boolean).map(entry => {
    const digits = entry.replace(/[:.-]/g, "").toLowerCase();
    if (!/^[0-9a-f]{12}$/.test(digits)) throw new InvalidRecord("MAC 地址无效：" + entry.slice(0, 40));
    return digits.match(/../g)!.join(":");
  }).join(", ");
}
const optionalDate = (value: string, label: string) => value ? readDate(value, label) : null;

export async function saveCustomer(tx: Tx, id: string, form: FormData) {
  const data = { name: readField(form, "name", 100), company: readField(form, "company"), email: readField(form, "email"), phone: readField(form, "phone", 60),
    wechat: readField(form, "wechat", 100), telegram: readField(form, "telegram", 100), whatsapp: readField(form, "whatsapp", 100), notes: readField(form, "notes", 20000) };
  if (!data.name) throw new InvalidRecord("请填写用户名称");
  if (data.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) throw new InvalidRecord("邮箱格式无效");
  return id ? tx.customer.update({ where: { id }, data }) : tx.customer.create({ data });
}

export async function saveResource(tx: Tx, id: string, form: FormData) {
  const old = id ? await tx.resource.findUniqueOrThrow({ where: { id }, include: { uses: { take: 1 }, contracts: { take: 1 } } }) : null;
  const type = readField(form, "type"), entityId = readField(form, "entityId");
  if (!RESOURCE_TYPES.some(t => t === type)) throw new InvalidRecord("请选择资源类型");
  if (old?.entityId !== entityId) {
    if (!await tx.entity.count({ where: { id: entityId, archived: false } })) throw new InvalidRecord("请选择资源所属主体");
    if (old?.uses.length || old?.contracts.length) throw new InvalidRecord("这个资源已有租用记录或合同，不能改换所属主体。请归档后在新主体下另建");
  }
  const network = type === "IP 地址", address = readField(form, "address", 500);
  const server = type === "服务器", purpose = readField(form, "purpose");
  if (purpose && !PURPOSES.some(p => p === purpose)) throw new InvalidRecord("请选择用途");
  const data = { type, entityId, purpose, vlan: network || server ? vlansOf(readField(form, "vlan", 100)).join(", ") : "", gateway: network ? readField(form, "gateway", 100) : "", mac: server ? readMacs(readField(form, "mac")) : "",
    switchPort: server ? readField(form, "switchPort", 100) : "", powerPort: server ? readField(form, "powerPort", 100) : "", bandwidth: server ? readField(form, "bandwidth", 100) : "", traffic: server ? readField(form, "traffic", 100) : "",
    address: network ? readNetwork(address) : address, asn: network ? readField(form, "asn", 40) : "",
    name: readField(form, "name", 100), location: readField(form, "location"), spec: network ? "" : readField(form, "spec", 500), supplier: readField(form, "supplier"), notes: readField(form, "notes", 20000) };
  if (!data.name) data.name = network ? data.address : "";
  if (!data.name) throw new InvalidRecord("请填写资源名称");
  if (network) await checkUnique(tx, id, data.address);
  if (purpose && id && await tx.resourceUse.count({ where: { resourceId: id, releasedOn: null } })) throw new InvalidRecord(`这个资源正在租用中，退租后才能设为${purpose}`);
  const saved = id ? await tx.resource.update({ where: { id }, data }) : await tx.resource.create({ data });
  // Letters of authorisation belong to whichever subject holds the addresses.
  if (old && old.entityId !== entityId) await tx.storedFile.updateMany({ where: { OR: [{ resourceId: id }, { renewalOf: { resourceId: id } }] }, data: { entityId } });
  if (id && await tx.resourceUse.count({ where: { resourceId: id, releasedOn: null } })) await checkOverlap(tx, [saved]);
  return saved;
}

async function checkUnique(tx: Tx, id: string, address: string) {
  const others = await tx.resource.findMany({ where: { type: "IP 地址", archived: false, id: { not: id } } });
  // Older records may spell the same address another way.
  if (others.some(r => readBlock(r.address) && readNetwork(r.address) === readNetwork(address))) throw new InvalidRecord("已有相同的 IP 地址或地址段：" + address);
}

export const SPLIT_LIMIT = 256;

/** Records parts of an address block as resources of their own, taking the first free ones of the wanted size. */
export async function splitResource(tx: Tx, id: string, form: FormData) {
  const block = await tx.resource.findUniqueOrThrow({ where: { id } });
  if (block.type !== "IP 地址" || block.archived) throw new InvalidRecord("只有使用中的 IP 地址段可以拆分");
  if (block.purpose) throw new InvalidRecord(`这个地址段设为${block.purpose}，请先在编辑里改为可出租再拆分`);
  const rented = await tx.resource.findMany({ where: { type: "IP 地址", uses: { some: { releasedOn: null } } } }), size = readBlock(block.address)!.prefix;
  if (rented.some(r => networksOverlap(r.address, block.address) && readBlock(r.address)!.prefix <= size)) throw new InvalidRecord("这个地址段正在整段租用中，请先办理退租再拆分");
  const prefix = Number(readField(form, "prefix")), wanted = readField(form, "count");
  if (!subnetPrefixes(block.address).includes(prefix)) throw new InvalidRecord("请选择子网大小");
  if (wanted && (!/^\d{1,3}$/.test(wanted) || Number(wanted) < 1 || Number(wanted) > SPLIT_LIMIT)) throw new InvalidRecord(`一次可拆出 1 至 ${SPLIT_LIMIT} 个子网`);
  const active = await tx.resource.findMany({ where: { type: "IP 地址", archived: false } });
  const free = freeBlocks(block.address, networkTree(active).children(id).map(r => r.address)), room = countSubnets(free, prefix);
  if (!room) throw new InvalidRecord(`剩余地址里已没有完整的 /${prefix}，请选择更小的子网`);
  if (wanted ? BigInt(wanted) > room : room > SPLIT_LIMIT) throw new InvalidRecord(wanted ? `剩余地址只够拆出 ${room} 个 /${prefix}` : `剩余地址可拆出 ${room.toLocaleString("en")} 个 /${prefix}，一次最多 ${SPLIT_LIMIT} 个，请填写数量`);
  const parts = nextSubnets(free, prefix, wanted ? Number(wanted) : Number(room));
  const { entityId, type, asn, location, supplier } = block;
  await tx.resource.createMany({ data: parts.map(address => ({ entityId, type, asn, location, supplier, address, name: address })) });
  return parts;
}

/** Undoes a split. Only parts that are exactly as a split makes them are removed; anything a person filled in is archived. */
export async function mergeResource(tx: Tx, id: string) {
  const active = await tx.resource.findMany({ where: { type: "IP 地址", archived: false }, include: { uses: true, contracts: true, _count: { select: { files: true, abuse: true } } } });
  const tree = networkTree(active), parts = tree.within(id), block = active.find(r => r.id === id);
  if (!block || !parts.length) throw new InvalidRecord("这个地址段没有拆分，请刷新核对");
  // The tree goes by address alone, so it can hold blocks recorded under another subject.
  const foreign = parts.filter(r => r.entityId !== block.entityId);
  if (foreign.length) throw new InvalidRecord("其中有其他主体登记的地址段，不能合并：" + foreign.slice(0, 5).map(r => r.name).join("、") + (foreign.length > 5 ? ` 等 ${foreign.length} 个` : "") + "。请先核对它们的所属主体");
  const rented = parts.filter(r => r.uses.some(u => !u.releasedOn));
  if (rented.length) throw new InvalidRecord("还有租用中的子网，退租后才能合并：" + rented.slice(0, 5).map(r => r.name).join("、") + (rented.length > 5 ? ` 等 ${rented.length} 个` : ""));
  const untouched = (r: Resource) => { const above = tree.parent.get(r.id)!; return r.name === r.address && !r.notes && !r.spec && !r.vlan && !r.gateway && !r.purpose && (["asn", "location", "supplier"] as const).every(key => r[key] === above[key]); };
  const kept = parts.filter(r => r.uses.length || r.contracts.length || r._count.files || r._count.abuse || !untouched(r)).map(r => r.id);
  await tx.resource.updateMany({ where: { id: { in: kept } }, data: { archived: true } });
  await tx.resource.deleteMany({ where: { id: { in: parts.map(r => r.id).filter(part => !kept.includes(part)) } } });
  return { merged: parts.length, archived: kept.length };
}

/** Address blocks may be recorded whole and in parts, but the same address must not be let twice. */
async function checkOverlap(tx: Tx, chosen: Resource[]) {
  const blocks = chosen.filter(r => r.type === "IP 地址");
  if (!blocks.length) return;
  const rented = await tx.resource.findMany({ where: { type: "IP 地址", uses: { some: { releasedOn: null } } } });
  for (const block of blocks) {
    const clash = [...rented, ...blocks].find(other => other.id !== block.id && networksOverlap(block.address, other.address));
    if (clash) throw new InvalidRecord(`${block.address} 与${rented.some(r => r.id === clash.id) ? "租用中" : "所选"}的 ${clash.address} 有重叠，请核对`);
  }
}

async function take(tx: Tx, leaseId: string, entityId: string, ids: string[], startsOn: string) {
  const chosen = await tx.resource.findMany({ where: { id: { in: ids } }, include: { uses: { where: { releasedOn: null } } } });
  if (chosen.length !== ids.length || chosen.some(r => r.archived)) throw new InvalidRecord("所选资源不可用，请刷新核对");
  if (chosen.some(r => r.entityId !== entityId)) throw new InvalidRecord("一份租用里的资源须属于同一个主体，不同主体请分开登记");
  const busy = chosen.filter(r => r.uses.length);
  if (busy.length) throw new InvalidRecord("已在租用中：" + busy.map(r => r.name).join("、"));
  const kept = chosen.filter(r => r.purpose === "自用");
  if (kept.length) throw new InvalidRecord("设为自用，不能出租：" + kept.map(r => r.name).join("、") + "。要出租请先在资源里改为可出租");
  await checkOverlap(tx, chosen);
  if (chosen.some(r => r.type === "IP 地址")) {
    const tree = networkTree(await tx.resource.findMany({ where: { type: "IP 地址", archived: false } }));
    const split = chosen.find(r => tree.children(r.id).length);
    if (split) throw new InvalidRecord(`${split.name} 已拆分，请选择其中的子网。要整段出租，请先合并子网`);
  }
  // What was held back for someone is let now, and is free again once they leave.
  await tx.resource.updateMany({ where: { id: { in: ids }, purpose: { not: "" } }, data: { purpose: "" } });
  await tx.resourceUse.createMany({ data: ids.map(resourceId => ({ leaseId, resourceId, startsOn })) });
  return chosen.map(r => r.name).join("、");
}

/** Address blocks a customer brings along. They are not ours to let, so they are kept with the lease, one a line. */
export async function readCustomerIps(tx: Tx, value: string) {
  const list = [...new Set(value.split(/[\s,，;；、]+/).filter(Boolean).map(readNetwork))];
  if (list.length > 100) throw new InvalidRecord("客户自带 IP 最多 100 段");
  if (list.length) {
    const ours = await tx.resource.findMany({ where: { type: "IP 地址", archived: false } });
    for (const address of list) {
      const clash = ours.find(r => readBlock(r.address) && networksOverlap(r.address, address));
      if (clash) throw new InvalidRecord(`${address} 与资源管理里的 ${clash.name} 重叠，请在「租用资源」里选择，不要填为客户自带`);
    }
  }
  return list.join("\n");
}

function readTerms(form: FormData) {
  const currency = readField(form, "currency"), cycleMonths = Number(readField(form, "cycleMonths")), grace = readField(form, "graceDays");
  if (!CYCLES.some(([n]) => n === cycleMonths)) throw new InvalidRecord("请选择付款周期");
  if (grace && (!/^\d{1,3}$/.test(grace) || Number(grace) > 365)) throw new InvalidRecord("保留天数须为 0 至 365 的整数");
  const contractState = readField(form, "contractState");
  if (contractState && !CONTRACT_STATES.some(s => s === contractState)) throw new InvalidRecord("请选择合同状态");
  return { currency, cycleMonths, contractState, deposit: readMoney(readField(form, "deposit"), currency), amount: readMoney(readField(form, "amount"), currency), graceDays: grace ? Number(grace) : null,
    reminderDays: readReminderDays(readField(form, "reminderDays"), "7,3,1"), notes: readField(form, "notes", 20000) };
}

export async function saveLease(tx: Tx, id: string, form: FormData, today: string) {
  const terms = { ...readTerms(form), customerIps: await readCustomerIps(tx, readField(form, "customerIps", 5000)) }, ids = [...new Set(form.getAll("resourceIds").map(String))];
  if (!ids.length) throw new InvalidRecord("请至少选择一个资源");
  const startsOn = readDate(readField(form, "startsOn"), "开始日期");
  const expiresOn = readField(form, "expiresOn") ? readDate(readField(form, "expiresOn"), "到期日期") : periodEnd(startsOn, terms.cycleMonths);
  if (expiresOn < startsOn) throw new InvalidRecord("到期日期不能早于开始日期");
  if (!id) {
    const customerId = readField(form, "customerId");
    if (!await tx.customer.count({ where: { id: customerId, archived: false } })) throw new InvalidRecord("请选择租用用户");
    if (terms.graceDays !== null && addDays(expiresOn, terms.graceDays) < today) throw new InvalidRecord("按填写的到期日和保留天数，这份租用今天就会自动退租。请核对日期，或把保留天数留空");
    const first = await tx.resource.findUnique({ where: { id: ids[0] } });
    if (!first) throw new InvalidRecord("所选资源不可用，请刷新核对");
    const lease = await tx.lease.create({ data: { ...terms, customerId, entityId: first.entityId, startsOn, expiresOn } });
    const names = await take(tx, lease.id, first.entityId, ids, startsOn);
    await tx.leaseLog.create({ data: { leaseId: lease.id, action: "开通", date: today, startsOn, expiresOn, amount: terms.amount, currency: terms.currency, detail: names } });
    return lease;
  }
  const lease = await tx.lease.findUniqueOrThrow({ where: { id }, include: { uses: { where: { releasedOn: null }, include: { resource: true } } } });
  if (lease.status !== "租用中") throw new InvalidRecord("这份租用已退租，请先恢复再修改");
  if (lease.expiresOn !== readField(form, "prior")) throw new InvalidRecord("到期日已更新，请刷新核对后再保存");
  if (terms.graceDays !== null && addDays(expiresOn, terms.graceDays) < today) throw new InvalidRecord("按填写的到期日和保留天数，这份租用今天就会自动退租。请续费、办理退租，或把保留天数留空");
  const dropped = lease.uses.filter(use => !ids.includes(use.resourceId)), added = ids.filter(r => !lease.uses.some(use => use.resourceId === r));
  const changes: string[] = [];
  if (dropped.length) {
    for (const use of dropped) await tx.resourceUse.update({ where: { id: use.id }, data: { releasedOn: today < use.startsOn ? use.startsOn : today } });
    changes.push("释放 " + dropped.map(use => use.resource.name).join("、"));
  }
  if (added.length) changes.push("新增 " + await take(tx, id, lease.entityId, added, today < startsOn ? startsOn : today));
  if (startsOn !== lease.startsOn || expiresOn !== lease.expiresOn) changes.push(`起止日期由 ${lease.startsOn} 至 ${lease.expiresOn} 改为 ${startsOn} 至 ${expiresOn}`);
  await tx.lease.update({ where: { id }, data: { ...terms, startsOn, expiresOn } });
  if (startsOn !== lease.startsOn) await tx.resourceUse.updateMany({ where: { leaseId: id, startsOn: lease.startsOn, releasedOn: null }, data: { startsOn } });
  if (changes.length) await tx.leaseLog.create({ data: { leaseId: id, action: "变更", date: today, detail: changes.join("；") } });
  if (expiresOn !== lease.expiresOn) await settleNotices(tx, LEASE_NOTICE, id);
  return lease;
}

export async function renewLease(tx: Tx, id: string, form: FormData, today: string) {
  const lease = await tx.lease.findUniqueOrThrow({ where: { id } });
  const expiresOn = readDate(readField(form, "expiresOn"), "新到期日");
  if (expiresOn <= lease.expiresOn) throw new InvalidRecord("新到期日须晚于当前到期日 " + lease.expiresOn);
  const amount = readMoney(readField(form, "amount"), lease.currency);
  const chosen = readField(form, "invoiceId"), invoice = chosen ? await renewalInvoice(tx, lease, chosen) : null;
  // Matching the date the person saw keeps a double click from renewing twice.
  const moved = await tx.lease.updateMany({ where: { id, status: "租用中", expiresOn: readField(form, "prior") }, data: { expiresOn } });
  if (!moved.count) throw new InvalidRecord("这份租用刚刚更新过，请刷新核对");
  await tx.leaseLog.create({ data: { leaseId: id, action: "续费", date: today, startsOn: addDays(lease.expiresOn, 1), expiresOn, amount, currency: lease.currency, invoiceId: invoice?.id, detail: [invoice && "WHMCS 账单 " + invoice.name, readField(form, "detail")].filter(Boolean).join("；") } });
  await settleNotices(tx, LEASE_NOTICE, id);
  return expiresOn;
}

/** The renewal that set the day a lease ends now, which is the one that can be taken back. */
export const lastRenewal = <T extends Pick<LeaseLog, "action" | "startsOn" | "expiresOn">>(lease: { status: string; expiresOn: string; logs: T[] }) =>
  lease.status === "租用中" ? lease.logs.find(l => l.action === "续费" && l.startsOn && l.expiresOn === lease.expiresOn) ?? null : null;
/** Takes back a renewal made by mistake. Its invoice can then be used again. */
export async function undoLeaseRenewal(tx: Tx, id: string, logId: string, today: string) {
  const lease = await tx.lease.findUniqueOrThrow({ where: { id }, include: { logs: { orderBy: { createdAt: "desc" } } } }), log = lastRenewal(lease);
  if (!log || log.id !== logId) throw new InvalidRecord("只能撤销最近一次续费，请刷新核对");
  const expiresOn = addDays(log.startsOn!, -1);
  if (lease.graceDays !== null && addDays(expiresOn, lease.graceDays) < today) throw new InvalidRecord(`撤销后到期日是 ${expiresOn}，已超过保留天数，今天就会自动退租。请先编辑这份租用，把「到期后保留天数」留空`);
  await tx.lease.update({ where: { id }, data: { expiresOn } });
  await tx.leaseLog.delete({ where: { id: log.id } });
  await tx.leaseLog.create({ data: { leaseId: id, action: "变更", date: today, detail: [`撤销续费，到期日由 ${log.expiresOn} 改回 ${expiresOn}`, log.detail].filter(Boolean).join("；") } });
  await settleNotices(tx, LEASE_NOTICE, id);
  return expiresOn;
}

/** Renews several leases of one customer together: all of them or, when one cannot be, none. */
export async function renewLeases(tx: Tx, customerId: string, form: FormData, today: string) {
  const ids = [...new Set(form.getAll("leaseIds").map(String))];
  if (!ids.length) throw new InvalidRecord("请至少勾选一份租用");
  const leases = await tx.lease.findMany({ where: { id: { in: ids }, customerId }, include: { customer: true, uses: { where: { releasedOn: null }, include: { resource: true } } } });
  if (leases.length !== ids.length) throw new InvalidRecord("所选租用不可用，请刷新核对");
  for (const lease of leases) {
    const one = new FormData();
    for (const key of ["prior", "expiresOn", "amount"]) one.set(key, readField(form, `${key}:${lease.id}`));
    for (const key of ["detail", "invoiceId"]) one.set(key, readField(form, key));
    try { await renewLease(tx, lease.id, one, today); } catch (error) { throw error instanceof InvalidRecord ? new InvalidRecord(`${leaseTitle(lease)}：${error.message}`) : error; }
  }
  return leases.length;
}

/** Ends a lease and frees everything it held. The history stays. */
export async function endLease(tx: Tx, id: string, on: string, reason: string, today: string, action = "退租") {
  readDate(on, "退租日期");
  if (on > today) throw new InvalidRecord("退租日期不能晚于今天");
  const lease = await tx.lease.findUniqueOrThrow({ where: { id }, include: { uses: { where: { releasedOn: null }, include: { resource: true } } } });
  if (lease.status !== "租用中") throw new InvalidRecord("这份租用已经退租");
  if (lease.uses.some(use => use.startsOn > on)) throw new InvalidRecord("退租日期不能早于资源的开始日期");
  await tx.lease.update({ where: { id }, data: { status: "已退租", endedOn: on, endReason: reason } });
  await tx.resourceUse.updateMany({ where: { leaseId: id, releasedOn: null }, data: { releasedOn: on, closedByLease: true } });
  await tx.leaseLog.create({ data: { leaseId: id, action, date: on, detail: [reason, "释放 " + lease.uses.map(use => use.resource.name).join("、")].filter(Boolean).join("；") } });
  await settleNotices(tx, LEASE_NOTICE, id);
}

/** Takes back an ended lease, provided what it held is still free. */
export async function resumeLease(tx: Tx, id: string, form: FormData, today: string) {
  const lease = await tx.lease.findUniqueOrThrow({ where: { id }, include: { customer: true, uses: { where: { closedByLease: true } } } });
  if (lease.status !== "已退租") throw new InvalidRecord("这份租用仍在进行");
  if (lease.customer.archived) throw new InvalidRecord("用户已归档，请先恢复用户");
  const expiresOn = readDate(readField(form, "expiresOn"), "到期日期");
  if (expiresOn < today || expiresOn < lease.startsOn) throw new InvalidRecord("恢复后的到期日期不能早于今天");
  const ids = lease.uses.map(use => use.resourceId);
  await tx.lease.update({ where: { id }, data: { status: "租用中", endedOn: null, endReason: "", expiresOn } });
  await tx.resourceUse.updateMany({ where: { leaseId: id, closedByLease: true }, data: { closedByLease: false } });
  const names = await take(tx, id, lease.entityId, ids, today);
  await tx.leaseLog.create({ data: { leaseId: id, action: "恢复", date: today, expiresOn, detail: names } });
}

export async function deleteLease(tx: Tx, id: string) {
  if (await tx.leaseLog.count({ where: { leaseId: id, action: { notIn: ["开通", "变更"] } } })) throw new InvalidRecord("已有续费或退租记录，需保留历史，不能删除");
  if (await tx.bill.count({ where: { leases: { some: { id } } } })) throw new InvalidRecord("这份租用已开过账单，不能删除，请改为办理退租");
  await settleNotices(tx, LEASE_NOTICE, id);
  await tx.lease.delete({ where: { id } });
}

/** Releases what was not renewed within its grace days, and says which leases those were. */
export async function endUnrenewed(tx: Tx, today: string) {
  const late = await tx.lease.findMany({ where: { status: "租用中", graceDays: { not: null }, expiresOn: { lt: today } }, include: { customer: true, entity: true, uses: { where: { releasedOn: null }, include: { resource: true } } } });
  const ended = late.filter(lease => addDays(lease.expiresOn, lease.graceDays!) < today && lease.uses.every(use => use.startsOn <= today));
  for (const lease of ended) await endLease(tx, lease.id, today, `${lease.expiresOn} 到期后 ${lease.graceDays} 天内未续费`, today, RELEASE_NOTICE);
  return ended.map(lease => ({ id: lease.id, expiresOn: lease.expiresOn, title: leaseTitle(lease), entity: lease.entity.name }));
}

export function leaseTitle(lease: { customer: { name: string }; uses: { resource: { name: string } }[] }) {
  const names = lease.uses.map(use => use.resource.name);
  return lease.customer.name + " · " + names.slice(0, 2).join("、") + (names.length > 2 ? ` 等 ${names.length} 项` : "");
}

export async function saveContract(tx: Tx, id: string, form: FormData) {
  const old = id ? await tx.contract.findUniqueOrThrow({ where: { id }, include: { resources: true } }) : null;
  const entityId = readField(form, "entityId"), customerId = readField(form, "customerId") || null;
  if (old?.entityId !== entityId && !await tx.entity.count({ where: { id: entityId, archived: false } })) throw new InvalidRecord("请选择我方主体");
  if (customerId && old?.customerId !== customerId && !await tx.customer.count({ where: { id: customerId, archived: false } })) throw new InvalidRecord("请选择有效的用户");
  const currency = readField(form, "currency"), amount = readMoney(readField(form, "amount"), currency);
  const data = { title: readField(form, "title"), number: readField(form, "number", 100), entityId, customerId,
    ourName: readField(form, "ourName"), ourNumber: readField(form, "ourNumber", 100), ourAddress: readField(form, "ourAddress", 500), ourContact: readField(form, "ourContact"),
    otherName: readField(form, "otherName"), otherNumber: readField(form, "otherNumber", 100), otherAddress: readField(form, "otherAddress", 500), otherContact: readField(form, "otherContact"),
    signedOn: optionalDate(readField(form, "signedOn"), "签订日期"), startsOn: optionalDate(readField(form, "startsOn"), "生效日期"), expiresOn: optionalDate(readField(form, "expiresOn"), "到期日期"),
    amount, currency: amount === null ? null : currency, reminderDays: readReminderDays(readField(form, "reminderDays"), "30,7,1"), notes: readField(form, "notes", 20000) };
  if (!data.title) throw new InvalidRecord("请填写合同名称");
  if (!data.ourName || !data.otherName) throw new InvalidRecord("请填写合同双方的名称");
  if (data.startsOn && data.expiresOn && data.startsOn > data.expiresOn) throw new InvalidRecord("到期日期不能早于生效日期");
  const ids = [...new Set(form.getAll("resourceIds").map(String))];
  const chosen = await tx.resource.findMany({ where: { id: { in: ids } } });
  if (chosen.length !== ids.length || chosen.some(r => r.archived && !old?.resources.some(o => o.id === r.id))) throw new InvalidRecord("所选资源不可用，请刷新核对");
  const resources = ids.map(resource => ({ id: resource }));
  if (!old) return tx.contract.create({ data: { ...data, resources: { connect: resources } } });
  // A signed copy belongs to whichever subject the contract names.
  if (old.entityId !== entityId) await tx.storedFile.updateMany({ where: { OR: [{ contractId: id }, { renewalOf: { contractId: id } }] }, data: { entityId } });
  if (old.expiresOn !== data.expiresOn) await settleNotices(tx, CONTRACT_NOTICE, id);
  return tx.contract.update({ where: { id }, data: { ...data, resources: { set: resources } } });
}

export async function endContract(tx: Tx, id: string, on: string, reason: string, today: string) {
  readDate(on, "终止日期");
  if (on > today) throw new InvalidRecord("终止日期不能晚于今天");
  const ended = await tx.contract.updateMany({ where: { id, status: "有效" }, data: { status: "已终止", endedOn: on, endReason: reason } });
  if (!ended.count) throw new InvalidRecord("这份合同已终止，请刷新核对");
  await settleNotices(tx, CONTRACT_NOTICE, id);
  for (const item of await tx.recurringItem.findMany({ where: { contractId: id }, include: { contract: true } })) if (endedBefore(item, item.nextDue)) await settleNotices(tx, "周期事项", item.id);
}

/** Records with history are archived instead of deleted. */
export async function archiveBusiness(tx: Tx, kind: "customer" | "resource" | "contract", id: string, archived: boolean) {
  if (kind === "customer") {
    if (archived && await tx.lease.count({ where: { customerId: id, status: "租用中" } })) throw new InvalidRecord("该用户还有租用中的资源，请先办理退租");
    await tx.customer.update({ where: { id }, data: { archived } });
  } else if (kind === "resource") {
    if (archived && await tx.resourceUse.count({ where: { resourceId: id, releasedOn: null } })) throw new InvalidRecord("该资源正在租用中，请先办理退租");
    const resource = await tx.resource.update({ where: { id }, data: { archived } });
    if (!archived && resource.type === "IP 地址") await checkUnique(tx, id, resource.address);
  } else {
    await tx.contract.update({ where: { id }, data: { archived } });
    if (archived) await settleNotices(tx, CONTRACT_NOTICE, id);
  }
}

export async function deleteBusiness(tx: Tx, kind: "customer" | "resource" | "contract", id: string) {
  if (kind === "customer") {
    const { _count: n } = await tx.customer.findUniqueOrThrow({ where: { id }, select: { _count: true } });
    if (n.leases + n.contracts + n.bills + n.abuse) throw new InvalidRecord("该用户已有租用记录、合同、账单或滥用记录，需保留历史，请改用归档");
    return (await tx.customer.delete({ where: { id } })).name;
  }
  if (kind === "resource") {
    const { _count: n } = await tx.resource.findUniqueOrThrow({ where: { id }, select: { _count: true } });
    if (n.uses + n.contracts + n.files + n.abuse) throw new InvalidRecord("该资源已有租用记录、合同、文件或滥用记录，需保留历史，请改用归档");
    return (await tx.resource.delete({ where: { id } })).name;
  }
  if (await tx.storedFile.count({ where: { contractId: id } })) throw new InvalidRecord("该合同已上传文件，请改用归档。确实要删除时，先在「文件与发票」归档并永久删除这些文件");
  await settleNotices(tx, CONTRACT_NOTICE, id);
  return (await tx.contract.delete({ where: { id } })).title;
}
