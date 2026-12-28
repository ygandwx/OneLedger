import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { readField, readMacs, renewLease, saveCustomer, saveLease, saveResource } from "./business";
import { cycleName, vlansOf } from "./business-terms";
import { addDays, dateInMonth, todayLocal, validDate } from "./calendar";
import { hostName, saveDomain } from "./domains";
import { InvalidRecord } from "./invalid-record";
import { formatMoney, fromMinor, isCurrency, toMinor } from "./money";
import { networkTree, readBlock, readNetwork } from "./network";
import { daysBetween } from "./recurrence-dates";
import { dateOrderOf, headerText, readCurrency, readDay } from "./statement";
import { isShortened, readWorkbook, type Sheet } from "./table-file";
import { TABLE_FIELDS, TABLE_KEYS, TABLE_KINDS, type TableKind } from "./table-fields";

type Tx = Prisma.TransactionClient;
type Row = { number: number; get: (key: string) => string; joint: (key: string) => boolean };
type Change = { id: string; label: string; from: string; to: string; tick: boolean; field: string; value: string };
type Item = { title: string; detail: string; group: string; changes: Change[]; notes: string[]; apply: (tx: Tx, picked: Map<string, string>) => Promise<void> };
type Settings = { kind: TableKind; entityId: string; currency: string; today: string; mdy: boolean };
type Plan = { items: Item[]; same: number; skipped: string[]; missing: string[] };

const CARD_DATA = /cvv|cvc|安全码|卡号|card\s*(no|number)/i, SECRET = /密码|口令|passw|pwd|密钥|secret|token|private\s*key/i;
const isCardNumber = (text: string) => { const digits = text.replace(/[\s-]/g, ""); return /^\d{13,19}$/.test(digits) && [...digits].reverse().reduce((sum, c, i) => sum + (i % 2 ? (Number(c) * 2 > 9 ? Number(c) * 2 - 9 : Number(c) * 2) : Number(c)), 0) % 10 === 0; };

/** Leaves out what must not get into the ledger: sheets about payment cards, and columns of passwords. */
export function withoutSecrets(sheets: Sheet[]) {
  const left: Sheet[] = [], dropped: string[] = [];
  for (const { name, rows, numbers, shared } of sheets) {
    const titles = rows.slice(0, 60).flatMap(row => row.map((text, column) => ({ text, column }))).filter(c => c.text.length <= 30);
    if (titles.some(t => CARD_DATA.test(t.text))) { dropped.push(`工作表「${name || "未命名"}」含银行卡资料，没有读取`); continue; }
    const hidden = new Set(titles.filter(t => SECRET.test(t.text)).map(t => t.column));
    if (hidden.size) dropped.push(`${name ? `工作表「${name}」的` : ""}密码栏位，没有读取`);
    const shortened = rows.flat().filter(isShortened).length;
    if (shortened) dropped.push(`${name ? `工作表「${name}」的` : ""}${shortened} 个长数字已被 Excel 改成 1.23E+11 这样的写法，没有读取，请把那些列设为文本格式后重新填写`);
    left.push({ name, numbers, shared, rows: rows.map(row => row.map((text, column) => hidden.has(column) || isShortened(text) || isCardNumber(text) ? "" : text)) });
  }
  return { sheets: left, dropped };
}

export type Layout = { kind: TableKind; header: number; columns: string[] };
/** Finds the row of titles and what each column holds, for one kind of table or whichever fits best. */
export function detectTable(rows: string[][], only?: TableKind): Layout | null {
  let best: Layout | null = null, score = 1;
  for (const kind of only ? [only] : Object.keys(TABLE_KINDS) as TableKind[]) rows.slice(0, 60).forEach((cells, header) => {
    const titles = cells.map(headerText), columns = cells.map(() => "");
    for (const field of TABLE_FIELDS[kind]) for (const name of field.names) {
      const at = titles.findIndex((t, i) => t === name && !columns[i]);
      if (at < 0) continue;
      columns[at] = field.key;
      if (!field.many) break;
    }
    const found = columns.filter(Boolean).length;
    if (found > score && columns.some(c => TABLE_KEYS[kind].includes(c))) { best = { kind, header, columns }; score = found; }
  });
  return best;
}

const plain = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const same = (a: string, b: string) => plain(a) === plain(b);
const formOf = (values: Record<string, string | null>, resourceIds: string[] = []) => { const form = new FormData(); for (const [key, value] of Object.entries(values)) form.set(key, value ?? ""); for (const id of resourceIds) form.append("resourceIds", id); return form; };
const change = (item: string, field: string, label: string, from: string, to: string, value = to, tick = !from): Change => ({ id: createHash("sha256").update([item, field, from, value].join("\0")).digest("hex").slice(0, 20), field, label, from, to, value, tick });

function readRows({ rows, numbers, shared }: Sheet, layout: Layout, mdy: boolean): Row[] {
  const fields = TABLE_FIELDS[layout.kind], titles = rows[layout.header] ?? [];
  return rows.slice(layout.header + 1).map((cells, i) => ({ number: numbers[layout.header + 1 + i], joint: (key: string) => layout.columns.some((c, column) => c === key && shared.has(layout.header + 1 + i + ":" + column)), get: (key: string) => {
    const at = layout.columns.flatMap((c, column) => c === key && cells[column] && cells[column] !== "-" ? [column] : []);
    if (!fields.find(f => f.key === key)?.many) return at.length ? cells[at[0]] : "";
    // Facts of different kinds keep their own titles; parts of one machine are written in a row.
    if (key === "arinInfo") return at.map(c => `${titles[c].replace(/^ARIN\s*/i, "")}：${/时间|日期/.test(titles[c]) && /^\d{5}/.test(cells[c]) ? readDay(cells[c], mdy ? "mdy" : "") : cells[c]}`).join("\n");
    return at.map(c => cells[c]).join(key === "ips" ? " " : " / ");
  } })).filter(row => fields.some(f => row.get(f.key)));
}

const addressesOf = (text: string) => text.split(/[\s,，、;；]+/).filter(Boolean).map(entry => { try { return readNetwork(entry); } catch { return ""; } });
const asnsOf = (text: string) => [...text.matchAll(/\d{1,10}/g)].map(m => "AS" + m[0]);
const cycleOf = (text: string) => ({ 月付: 1, 月: 1, 每月: 1, 季付: 3, 季: 3, 季度: 3, 半年付: 6, 半年: 6, 年付: 12, 年: 12, 每年: 12 } as Record<string, number>)[text.trim()] ?? 0;
const contractOf = (text: string) => /^(是|已签|已签署|已签订|yes|y)$/i.test(text) ? "已签" : /^(否|未签|未签署|没有|no|n)$/i.test(text) ? "未签" : "";
const amountOf = (text: string, currency: string) => { const digits = text.replace(/[,，\s]|[^\d.,，\s-]+/g, ""); if (!digits) return null; try { const amount = toMinor(digits, currency); return amount < 0n ? null : amount; } catch { return null; } };
const money = (amount: bigint | null, currency: string) => amount === null ? "" : formatMoney(amount, currency) + " " + currency;
/** The first day of the period that ends on `expiresOn`, going back whole cycles until the period has begun. */
export function startFor(expiresOn: string, months: number, today: string) {
  const [year, month, day] = addDays(expiresOn, 1).split("-").map(Number);
  for (let back = months; ; back += months) { const start = dateInMonth(year, month - back, day); if (start <= today) return start; }
}

const withLease = { entity: true, uses: { where: { releasedOn: null }, include: { lease: { include: { customer: true, uses: { where: { releasedOn: null }, include: { resource: true } } } } } } } satisfies Prisma.ResourceInclude;
type Holding = Prisma.ResourceGetPayload<{ include: typeof withLease }>;
type Held = Holding["uses"][number]["lease"];
type Wanted = { row: Row; expiresOn: string; cycle: number; amount: string; deposit: string; contract: string; ips: string[] };

const leaseForm = (l: Held) => ({ startsOn: l.startsOn, expiresOn: l.expiresOn, prior: l.expiresOn, cycleMonths: String(l.cycleMonths), currency: l.currency, amount: l.amount === null ? "" : fromMinor(l.amount, l.currency), deposit: l.deposit === null ? "" : fromMinor(l.deposit, l.currency),
  contractState: l.contractState, customerIps: l.customerIps, graceDays: l.graceDays === null ? "" : String(l.graceDays), reminderDays: l.reminderDays, notes: l.notes });

/** Rows about one lease together, since one lease may take up several. */
function leaseItem(lease: Held, wanted: Wanted[], known: string[], covered: boolean, today: string): Item | null {
  const key = "lease" + lease.id, changes: Change[] = [], notes: string[] = [], agreed = <T,>(values: T[]) => new Set(values).size === 1 ? values[0] : null;
  const dates = wanted.map(w => w.expiresOn).filter(Boolean), expiresOn = agreed(dates);
  if (dates.length && !expiresOn) notes.push("表格里这份租用的几行到期日不同，请手动核对");
  if (expiresOn && expiresOn !== lease.expiresOn) {
    const later = expiresOn > lease.expiresOn;
    if (!later) notes.push("表格的到期日比系统早，可能表格还没有更新");
    changes.push(change(key, "expiresOn", later ? "续费至" : "到期日", lease.expiresOn, expiresOn, expiresOn, later));
  }
  const cycle = agreed(wanted.map(w => w.cycle).filter(Boolean));
  if (cycle && cycle !== lease.cycleMonths) changes.push(change(key, "cycleMonths", "付款周期", cycleName(lease.cycleMonths), cycleName(cycle), String(cycle)));
  for (const [field, label] of [["amount", "每期金额"], ["deposit", "押金"]] as const) {
    const parts = wanted.map(w => w[field]).filter(Boolean).map(text => amountOf(text, lease.currency));
    if (!parts.length || !covered || parts.includes(null)) continue;
    const sum = parts.reduce<bigint>((a, b) => a + b!, 0n);
    if (sum !== (lease[field] ?? 0n)) changes.push(change(key, field, label, money(lease[field], lease.currency), money(sum, lease.currency), fromMinor(sum, lease.currency)));
  }
  const contract = agreed(wanted.map(w => w.contract).filter(Boolean));
  if (contract && contract !== lease.contractState) changes.push(change(key, "contractState", "合同", lease.contractState, contract));
  const other = [...new Set(wanted.flatMap(w => w.ips))].filter(ip => ip && !known.includes(ip));
  if (other.length) notes.push("表格里的 IP 没有登记给这位用户：" + other.join("、"));
  if (!changes.length && !notes.length) return null;
  return { title: lease.customer.name, detail: lease.uses.map(u => u.resource.name).slice(0, 4).join("、") + (lease.uses.length > 4 ? ` 等 ${lease.uses.length} 项` : ""), group: "租用", changes, notes, apply: async (tx, picked) => {
    let prior = lease.expiresOn;
    const until = picked.get("expiresOn"), terms = leaseForm(lease);
    if (until && until > prior) { await renewLease(tx, lease.id, formOf({ prior, expiresOn: until, amount: picked.get("amount") ?? terms.amount, detail: "按导入的表格" }), today); prior = until; }
    const rest = Object.fromEntries([...picked].filter(([field]) => field !== "expiresOn" || until! < lease.expiresOn));
    if (Object.keys(rest).length) await saveLease(tx, lease.id, formOf({ ...terms, prior, expiresOn: prior, ...rest }, lease.uses.map(u => u.resourceId)), today);
  } };
}

const resourceForm = (r: Holding) => ({ type: r.type, entityId: r.entityId, name: r.name, address: r.address, asn: r.asn, location: r.location, spec: r.spec, supplier: r.supplier, purpose: r.purpose, vlan: r.vlan, gateway: r.gateway, mac: r.mac, switchPort: r.switchPort, powerPort: r.powerPort, bandwidth: r.bandwidth, traffic: r.traffic, notes: r.notes });
const RESOURCE_LABELS = { vlan: "VLAN", gateway: "网关", asn: "ASN", mac: "MAC 地址", switchPort: "交换机端口", powerPort: "PDU 端口", bandwidth: "带宽", traffic: "流量", spec: "配置", address: "管理 IP 或方式", location: "机房或地区", supplier: "供应商" } as const;
type Facts = Partial<Record<keyof typeof RESOURCE_LABELS, string>>;

async function planResources(tx: Tx, kind: "server" | "network", rows: Row[], { entityId, currency, today, mdy }: Settings): Promise<Plan> {
  const type = kind === "server" ? "服务器" : "IP 地址", items: Item[] = [], skipped: string[] = [];
  const [all, customers, entities] = await Promise.all([tx.resource.findMany({ where: { archived: false }, include: withLease }), tx.customer.findMany({ where: { archived: false } }), tx.entity.findMany({ where: { archived: false }, include: { profile: true } })]);
  /** Single addresses and the small blocks of one machine (below /24, or /48 and below) are not recorded apart from the recorded block they lie in. */
  const small = new Set<string>();
  const within = (address: string) => {
    const b = readBlock(address); if (!b || blocks.has(address)) return false;
    const host = b.first === b.last, prefix = Number(address.split("/")[1]);
    if (!host && prefix < (address.includes(":") ? 48 : 25) || ![...blocks.values()].some(r => { const a = readBlock(r.address)!; return a.version === b.version && a.first <= b.first && b.last <= a.last; })) return false;
    if (!host) small.add(address);
    return true;
  };
  const own = all.filter(r => r.type === type), tree = networkTree(all.filter(r => r.type === "IP 地址")), blocks = new Map(all.filter(r => r.type === "IP 地址" && readBlock(r.address)).map(r => [readNetwork(r.address), r]));
  const order = mdy ? "mdy" : dateOrderOf(rows.map(r => r.get("expiresOn"))).order, seen = new Set<string>(), wanted = new Map<string, { lease: Held; rows: Wanted[] }>();
  let unchanged = 0;
  /** Every address one customer rents or brings along, whichever lease it is under. */
  const theirs = (customerId: string) => [...new Map(all.flatMap(r => r.uses.map(u => u.lease)).filter(l => l.customerId === customerId).map(l => [l.id, l])).values()].flatMap(l => [...l.uses.map(u => u.resource.address), ...l.customerIps.split("\n")]);
  const only = <T,>(list: T[]) => list.length === 1 ? list[0] : undefined;
  const macs = (text: string) => { try { return text ? readMacs(text).split(", ") : []; } catch { return []; } };
  for (const row of rows) {
    const where = `第 ${row.number} 行`, state = row.get("state"), given = row.get("entity"), subject = given ? findEntity(entities, given) : undefined;
    const targets: { address: string; facts: Facts; found?: Holding; name: string }[] = [];
    if (kind === "server") {
      const mac = macs(row.get("mac")), name = row.get("name"), port = row.get("switchPort"), found = own.find(r => name && same(r.name, name)) ?? only(own.filter(r => mac.some(m => macs(r.mac).includes(m)))) ?? (name ? undefined : only(own.filter(r => port && r.switchPort === port)));
      if (!name && !mac.length && !port) continue;
      if (row.get("mac") && !mac.length) skipped.push(`${where}：MAC 地址无效，没有导入`);
      targets.push({ address: "", name: name || [port && "端口 " + port, row.get("spec").split(" / ")[0]].filter(Boolean).join(" · ").slice(0, 100), found, facts: { vlan: vlansOf(row.get("vlan")).join(", "), mac: mac.join(", "), switchPort: port, powerPort: row.get("powerPort"), spec: row.get("spec"), address: row.get("address"), bandwidth: row.get("bandwidth"), traffic: row.get("traffic"), location: row.get("location"), supplier: row.get("supplier") } });
    } else for (const [field, gate] of [["address", "gateway"], ["address6", "gateway6"]]) for (const address of addressesOf(row.get(field))) {
      if (!address) { skipped.push(`${where}：IP 地址无效`); continue; }
      targets.push({ address, name: address, found: blocks.get(address), facts: { vlan: vlansOf(row.get("vlan")).join(", "), gateway: row.get(gate), asn: asnsOf(row.get("asn")).join("、"), location: row.get("location"), supplier: row.get("supplier") } });
    }
    const target = targets.filter(t => { const key = t.found?.id ?? t.name; return !seen.has(key) && seen.add(key); });
    if (targets.length > target.length) skipped.push(`${where}：与前面的行重复`);
    const purpose = /自用/.test(state) ? "自用" : /预留/.test(state) ? "预留" : "", expiresOn = readDay(row.get("expiresOn"), order);
    if (row.get("expiresOn") && !expiresOn) skipped.push(`${where}：看不懂到期日「${row.get("expiresOn").slice(0, 20)}」`);
    const asked: Wanted = { row, expiresOn, cycle: cycleOf(row.get("cycle")), amount: row.joint("amount") ? "" : row.get("amount"), deposit: row.joint("deposit") ? "" : row.get("deposit"), contract: contractOf(row.get("contractState")), ips: kind === "server" ? addressesOf(row.get("ips")).filter(ip => !within(ip)) : [] };
    if (row.joint("amount") && row.get("amount") && !rows.some(r => r.number === row.number - 1 && r.joint("amount") && r.get("amount") === row.get("amount"))) skipped.push(`${where}：金额 ${row.get("amount")} 由几行共用（合并单元格），没有核对金额`);
    const email = row.get("email"), telegram = row.get("telegram").replace(/^@/, ""), named = row.get("customer"), who = named || telegram || email;
    const customer = findCustomer(customers, { name: who, email, telegram });

    const free: Holding[] = [];
    for (const { found, facts, address } of target) {
      if (!found) continue;
      const changes = (Object.keys(RESOURCE_LABELS) as (keyof Facts)[]).filter(f => facts[f] && !(f === "asn" ? asnsOf(found.asn).sort().join() === asnsOf(facts.asn!).sort().join() : same(found[f], facts[f]!))).map(f => change(found.id, f, RESOURCE_LABELS[f], found[f], facts[f]!));
      const lease = found.uses[0]?.lease, notes: string[] = [];
      if (purpose && purpose !== found.purpose) { if (lease) notes.push(`表格写${purpose}，系统里正租给 ${lease.customer.name}`); else changes.push(change(found.id, "purpose", "用途", found.purpose || "可出租", purpose, purpose, !found.purpose)); }
      if (lease && /空闲|闲置/.test(state)) notes.push(`表格写${state}，系统里正租给 ${lease.customer.name}`);
      if (subject && subject.id !== found.entityId) notes.push(`表格的主体是 ${subject.name}，系统里是 ${found.entity.name}`);
      if (lease && who && (customer ? customer.id !== lease.customerId : !findCustomer([lease.customer], { name: who, email, telegram }))) notes.push(`表格的用户是 ${who}${telegram && same(lease.customer.name, who) ? `（Telegram ${telegram}）` : ""}，系统里租给 ${lease.customer.name}`);
      else if (lease) { const group = wanted.get(lease.id) ?? { lease, rows: [] }; if (!group.rows.some(w => w.row === row)) group.rows.push(asked); wanted.set(lease.id, group); }
      if (!lease && !found.purpose && !purpose && !tree.children(found.id).length) free.push(found);
      if (changes.length || notes.length) items.push({ title: found.name, detail: [found.entity.name, address !== found.name && address].filter(Boolean).join(" · "), group: type, changes, notes, apply: async (inner, picked) => { await saveResource(inner, found.id, formOf({ ...resourceForm(found), ...Object.fromEntries(picked) })); } });
      else unchanged++;
    }

    const fresh = target.filter(t => !t.found && !within(t.address)), home = subject?.id ?? (entities.some(e => e.id === entityId) ? entityId : ""), usable = [...free.filter(r => !home || r.entityId === home || !fresh.length)];
    if (fresh.length && given && !subject) skipped.push(`${where}：没有找到主体「${given}」，或者不止一个` + (home ? "，按所选主体新增" : ""));
    if (fresh.length && !home) { skipped.push(`${where}：${fresh.map(f => f.name).join("、")} 不在系统里，请先选择新增资源的主体`); continue; }
    const letting = Boolean(who && !purpose && !/空闲|闲置|退/.test(state) && (fresh.length || usable.length) && !target.some(t => t.found?.uses.length));
    let offer = "";
    if (letting) {
      if (!asked.expiresOn || !asked.cycle) skipped.push(`${where}：${who} 的租用缺少到期日或付款周期，请手动登记`);
      else if (asked.expiresOn < today) skipped.push(`${where}：${who} 的租用在表格里已于 ${asked.expiresOn} 到期，请核对后手动登记`);
      else offer = [who, (cycleName(asked.cycle)), money(amountOf(asked.amount, currency), currency), asked.expiresOn + " 到期"].filter(Boolean).join("，");
    }
    if (!fresh.length && !offer) continue;
    const key = "row" + target.map(t => t.found?.id ?? t.name).join("|"), changes = fresh.length ? [change(key, "resource", "添加资源", "", fresh.map(f => f.name).join("、"), home + JSON.stringify(fresh.map(f => f.facts)))] : [];
    if (offer) changes.push(change(key, "lease", "登记租用", "", offer, JSON.stringify([asked.amount, asked.deposit, asked.contract, asked.ips])));
    const brought = asked.ips.filter(ip => ip && ![...blocks.values()].some(r => r.address === ip) && !tree.order.some(r => { const a = readBlock(r.address), b = readBlock(ip); return a && b && a.version === b.version && a.first <= b.last && b.first <= a.last; }));
    const ours = asked.ips.flatMap(ip => { const r = blocks.get(ip); return r && !r.uses.length && !r.purpose && !tree.children(r.id).length && r.entityId === (fresh.length ? home : usable[0]?.entityId) ? [r.id] : []; });
    const notes = [offer && "起租日按到期日和付款周期倒推，登记后请核对", offer && brought.length && "记为客户自带 IP：" + brought.join("、"), asked.ips.length > brought.length + ours.length && offer && "有 IP 没能一起登记，请登记后核对"].filter((n): n is string => Boolean(n));
    items.push({ title: fresh.length ? fresh.map(f => f.name).join("、") : usable.map(r => r.name).join("、"), detail: fresh.length ? entities.find(e => e.id === home)!.name : usable[0].entity.name, group: fresh.length ? type : "租用", changes, notes, apply: async (inner, picked) => {
      const ids = fresh.length ? [] : usable.map(r => r.id);
      for (const f of fresh) ids.push((await saveResource(inner, "", formOf({ type, entityId: home, name: f.name, ...(kind === "network" && { address: f.address }), ...f.facts, purpose }))).id);
      if (!picked.has("lease")) return;
      const buyer = customer ?? await findOrAddCustomer(inner, { name: who, email, telegram });
      await saveLease(inner, "", formOf({ customerId: buyer.id, startsOn: startFor(asked.expiresOn, asked.cycle, today), expiresOn: asked.expiresOn, cycleMonths: String(asked.cycle), currency, amount: plainAmount(asked.amount, currency), deposit: plainAmount(asked.deposit, currency), contractState: asked.contract, customerIps: brought.join("\n"), notes: "开始日期：按导入表格的到期日和付款周期倒推" }, [...ids, ...ours]), today);
    } });
  }
  for (const { lease, rows: found } of wanted.values()) {
    const item = leaseItem(lease, found, theirs(lease.customerId), lease.uses.every(u => u.resource.type === type ? seen.has(u.resourceId) : kind === "server" && u.resource.type === "IP 地址"), today);
    if (item) items.push(item); else unchanged++;
  }
  if (small.size) skipped.push(`${[...small].slice(0, 2).join("、")}${small.size > 2 ? ` 等 ${small.size} 个小段` : ""}在已登记的地址段内，没有单独登记`);
  return { items, same: unchanged, skipped, missing: kind === "server" ? own.filter(r => !seen.has(r.id)).map(r => r.name) : [] };
}
const plainAmount = (text: string, currency: string) => { const amount = amountOf(text, currency); return amount === null ? "" : fromMinor(amount, currency); };
type Who = { name: string; email: string; telegram: string };
/** The address or Telegram account tells who it is before the name does. Two people of one name are told apart by Telegram. */
function findCustomer<C extends Who>(all: C[], { name, email, telegram }: Who): C | undefined {
  const account = (text: string) => text.trim().replace(/^@/, "").toLowerCase(), theirs = account(telegram);
  return all.find(c => email && c.email.toLowerCase() === email.toLowerCase()) ?? all.find(c => theirs && account(c.telegram) === theirs)
    ?? all.find(c => name && same(c.name, name) && !(theirs && c.telegram)) ?? all.find(c => theirs && !c.telegram && account(c.name) === theirs);
}
async function findOrAddCustomer(tx: Tx, who: Who) {
  // An earlier row of the same table may have added them.
  return findCustomer(await tx.customer.findMany({ where: { archived: false } }), who) ?? await saveCustomer(tx, "", formOf(who));
}
type Subject = { id: string; name: string; profile: { fullName: string } | null };
/** Names are written with and without dots, spaces and endings. A shortened name counts when it can only mean one. */
export function findEntity<T extends Subject>(entities: T[], text: string): T | undefined {
  const wanted = plain(text), names = (e: T) => [plain(e.name), plain(e.profile?.fullName ?? "")].filter(Boolean);
  if (!wanted) return;
  const exact = entities.filter(e => names(e).includes(wanted));
  if (exact.length) return exact.length === 1 ? exact[0] : undefined;
  const near = wanted.length < 4 ? [] : entities.filter(e => names(e).some(n => n.startsWith(wanted)));
  return near.length === 1 ? near[0] : undefined;
}

async function planDomains(tx: Tx, rows: Row[], { entityId, currency, mdy }: Settings): Promise<Plan> {
  const [all, entities] = await Promise.all([tx.domain.findMany({ include: { entity: true, certificates: true } }), tx.entity.findMany({ where: { archived: false }, include: { profile: true } })]);
  const order = mdy ? "mdy" : dateOrderOf(rows.map(r => r.get("expiresOn"))).order, seen = new Set<string>(), items: Item[] = [], skipped: string[] = [];
  let unchanged = 0;
  for (const row of rows) {
    const where = `第 ${row.number} 行`, name = hostName(row.get("name"));
    if (!name) { if (row.get("name")) skipped.push(`${where}：域名无效「${row.get("name").slice(0, 40)}」`); continue; }
    if (seen.has(name)) { skipped.push(`${where}：${name} 重复`); continue; }
    seen.add(name);
    const found = all.find(d => d.name === name), price = row.get("renewal"), priced = readCurrency(price.replace(/[\d.,\s]/g, "")) || found?.renewalCurrency || currency, amount = price ? amountOf(price, priced) : null;
    const expiresOn = readDay(row.get("expiresOn"), order), facts = { registrar: row.get("registrar"), loginAccount: row.get("loginAccount"), cloudflareAccount: row.get("cloudflareAccount") }, labels = { registrar: "注册商", loginAccount: "登录账号", cloudflareAccount: "Cloudflare 账号" };
    if (row.get("expiresOn") && !expiresOn) skipped.push(`${where}：看不懂到期日「${row.get("expiresOn").slice(0, 20)}」`);
    if (!found) {
      const given = row.get("entity"), home = (given && findEntity(entities, given)?.id) || (entities.some(e => e.id === entityId) ? entityId : "");
      if (!home) { skipped.push(`${where}：${name} 不在系统里，请先选择新增资料的主体`); continue; }
      items.push({ title: name, detail: entities.find(e => e.id === home)!.name, group: "域名", notes: [], changes: [change("new" + name, "domain", "添加域名", "", [facts.registrar, expiresOn && expiresOn + " 到期", amount !== null && "续费 " + money(amount, priced), facts.loginAccount].filter(Boolean).join("，") || name, JSON.stringify([home, expiresOn, price, facts]))],
        apply: async inner => { await saveDomain(inner, "", formOf({ name, entityId: home, expiresOn, ...facts, renewalPrice: amount === null ? "" : fromMinor(amount, priced), renewalCurrency: priced })); } });
      continue;
    }
    // Registrars are looked up under their registered names, so a table only fills in a missing one.
    const changes = (Object.keys(facts) as (keyof typeof facts)[]).filter(f => facts[f] && facts[f] !== found[f] && !(f === "registrar" && found.registrar)).map(f => change(found.id, f, labels[f], found[f], facts[f])), notes: string[] = [];
    // Registries and shops write the same expiry a day or so apart.
    if (expiresOn && (!found.expiresOn || Math.abs(daysBetween(expiresOn, found.expiresOn)) > 3)) { const later = !found.expiresOn || expiresOn > found.expiresOn; changes.push(change(found.id, "expiresOn", "域名到期", found.expiresOn ?? "", expiresOn, expiresOn, !found.expiresOn)); if (!later) notes.push("表格的到期日比系统早，系统里的日期来自注册局查询"); }
    if (amount !== null && (amount !== found.renewalPrice || priced !== found.renewalCurrency)) changes.push(change(found.id, "renewalPrice", "续费价格", money(found.renewalPrice, found.renewalCurrency ?? priced), money(amount, priced), fromMinor(amount, priced) + " " + priced));
    if (!changes.length) { unchanged++; continue; }
    items.push({ title: name, detail: found.entity.name + (found.archived ? " · 已归档" : ""), group: "域名", changes, notes, apply: async (inner, picked) => {
      const { renewalPrice, ...rest } = Object.fromEntries(picked), [value, unit] = renewalPrice?.split(" ") ?? [found.renewalPrice === null ? "" : fromMinor(found.renewalPrice, found.renewalCurrency!), found.renewalCurrency];
      await saveDomain(inner, found.id, formOf({ name, entityId: found.entityId, expiresOn: found.expiresOn, registrar: found.registrar, loginAccount: found.loginAccount, cloudflareAccount: found.cloudflareAccount, reminderDays: found.reminderDays, notes: found.notes,
        hosts: found.certificates.map(c => c.host + ":" + c.port).join("\n"), ...rest, renewalPrice: value, renewalCurrency: unit }));
    } });
  }
  return { items, same: unchanged, skipped, missing: all.filter(d => !d.archived && !seen.has(d.name)).map(d => d.name) };
}

const PROFILE_FIELDS = ["registrationNumber", "incorporationDate", "registeredAddress", "agentExpiresOn", "ein", "asn", "arinOrg", "arinInfo"] as const;
async function planCompanies(tx: Tx, rows: Row[], { mdy }: Settings): Promise<Plan> {
  const all = await tx.entity.findMany({ where: { type: "公司", archived: false }, include: { profile: true } }), items: Item[] = [], skipped: string[] = [], seen = new Set<string>(), dates = ["incorporationDate", "agentExpiresOn"];
  const order = mdy ? "mdy" : dateOrderOf(rows.flatMap(r => dates.map(d => r.get(d)))).order;
  let unchanged = 0;
  for (const row of rows) {
    const name = row.get("name"), company = name ? findEntity(all, name) : undefined;
    if (!name) continue;
    if (!company) { skipped.push(`第 ${row.number} 行：系统里没有「${name.slice(0, 60)}」，请先在「个人与公司」添加`); continue; }
    if (seen.has(company.id)) { skipped.push(`第 ${row.number} 行：${name} 重复`); continue; }
    seen.add(company.id);
    const profile = company.profile, notes: string[] = [];
    const changes = PROFILE_FIELDS.flatMap(field => {
      const raw = row.get(field), to = dates.includes(field) ? readDay(raw, order) : raw.slice(0, 2000), from = profile?.[field] ?? "";
      if (raw && !to) notes.push(`看不懂日期「${raw.slice(0, 20)}」`);
      if (!to || same(from, to)) return [];
      return [change(company.id, field, TABLE_FIELDS.company.find(f => f.key === field)!.label, from, to, to, !from || (field === "agentExpiresOn" && to > from))];
    });
    if (!changes.length && !notes.length) { unchanged++; continue; }
    items.push({ title: company.name, detail: profile?.fullName !== company.name ? profile?.fullName ?? "" : "", group: "公司档案", changes, notes, apply: async (inner, picked) => {
      const data = Object.fromEntries(picked);
      await inner.companyProfile.upsert({ where: { entityId: company.id }, create: { entityId: company.id, fullName: name.slice(0, 200), ...data }, update: data });
    } });
  }
  return { items, same: unchanged, skipped, missing: all.filter(e => !seen.has(e.id)).map(e => e.name) };
}

const CONTACTS = { company: "公司", email: "邮箱", telegram: "Telegram", wechat: "微信号", whatsapp: "WhatsApp", phone: "电话" } as const;
async function planCustomers(tx: Tx, rows: Row[]): Promise<Plan> {
  const all = await tx.customer.findMany(), items: Item[] = [], skipped: string[] = [], seen = new Set<string>();
  let unchanged = 0;
  for (const row of rows) {
    const name = row.get("name"), facts = Object.fromEntries((Object.keys(CONTACTS) as (keyof typeof CONTACTS)[]).map(k => [k, row.get(k)])) as Record<keyof typeof CONTACTS, string>;
    if (!name) continue;
    const found = all.find(c => facts.email && c.email.toLowerCase() === facts.email.toLowerCase()) ?? all.find(c => same(c.name, name)), key = found?.id ?? plain(name);
    if (seen.has(key)) { skipped.push(`第 ${row.number} 行：${name} 重复`); continue; }
    seen.add(key);
    if (!found) { items.push({ title: name, detail: "", group: "用户", notes: [], changes: [change("new" + key, "customer", "添加用户", "", Object.values(facts).filter(Boolean).join("，") || name, JSON.stringify(facts))], apply: async inner => { await saveCustomer(inner, "", formOf({ name, ...facts })); } }); continue; }
    const changes = (Object.keys(CONTACTS) as (keyof typeof CONTACTS)[]).filter(k => facts[k] && facts[k].toLowerCase() !== found[k].toLowerCase()).map(k => change(found.id, k, CONTACTS[k], found[k], facts[k]));
    if (!changes.length) { unchanged++; continue; }
    items.push({ title: found.name, detail: found.archived ? "已归档" : "", group: "用户", changes, notes: [], apply: async (inner, picked) => { await saveCustomer(inner, found.id, formOf({ name: found.name, notes: found.notes, ...Object.fromEntries((Object.keys(CONTACTS) as (keyof typeof CONTACTS)[]).map(k => [k, found[k]])), ...Object.fromEntries(picked) })); } });
  }
  return { items, same: unchanged, skipped, missing: all.filter(c => !c.archived && !seen.has(c.id)).map(c => c.name) };
}

/** Reads an uploaded table against the ledger. Nothing of the file is kept: applying reads it again. */
export async function planTable(tx: Tx, bytes: Buffer, form: FormData) {
  const { sheets, dropped } = withoutSecrets(readWorkbook(bytes)), names = sheets.map((s, i) => s.name || `表 ${i + 1}`);
  if (!sheets.length) throw new InvalidRecord("这个文件只有银行卡资料，没有读取");
  const asked = readField(form, "kind"), only = Object.hasOwn(TABLE_KINDS, asked) ? asked as TableKind : undefined, picked = readField(form, "sheet"), found = sheets.map(s => detectTable(s.rows, only));
  const at = picked && names.includes(picked) ? names.indexOf(picked) : Math.max(0, found.findIndex(Boolean)), { rows } = sheets[at], layout = found[at] ?? (only ? null : detectTable(rows));
  const view = { sheets: names, sheet: names[at], dropped, kind: layout?.kind ?? only ?? "" };
  if (!layout) return { ...view, header: 0, columns: [], items: [], same: 0, skipped: ["没有认出这张表的标题行，请换一张工作表，或选择表格内容"], missing: [] };
  let chosen: unknown;
  try { chosen = JSON.parse(readField(form, "columns", 5000) || "null"); } catch { throw new InvalidRecord("栏位设置无效，请刷新后重试"); }
  // A choice of columns belongs to the sheet and kind it was made for.
  if (Array.isArray(chosen) && chosen.length === layout.columns.length) layout.columns = chosen.map(key => TABLE_FIELDS[layout.kind].some(f => f.key === key) ? String(key) : "");
  const currency = readField(form, "currency") || "USD", data = rows.slice(layout.header + 1);
  if (!isCurrency(currency)) throw new InvalidRecord("请选择有效的币种");
  const settings: Settings = { kind: layout.kind, entityId: readField(form, "entityId"), currency, today: todayLocal(), mdy: readField(form, "dates") === "mdy" };
  if (!validDate(settings.today)) throw new InvalidRecord("系统日期无效");
  const list = readRows(sheets[at], layout, settings.mdy), { kind } = layout;
  const plan = kind === "server" || kind === "network" ? await planResources(tx, kind, list, settings) : kind === "domain" ? await planDomains(tx, list, settings) : kind === "company" ? await planCompanies(tx, list, settings) : await planCustomers(tx, list);
  return { ...view, header: layout.header, columns: rows[layout.header].map((title, i) => ({ title, field: layout.columns[i] ?? "", sample: data.map(r => r[i]).find(Boolean)?.slice(0, 40) ?? "" })), ...plan };
}
export type TablePlan = Awaited<ReturnType<typeof planTable>>;
/** What the page needs to show, without the functions that carry it out. */
export const planView = (plan: TablePlan) => ({ ...plan, missing: plan.missing.slice(0, 200), skipped: plan.skipped.slice(0, 200), items: plan.items.map(({ apply: _apply, changes, ...item }) => ({ ...item, changes: changes.map(({ id, label, from, to, tick }) => ({ id, label, from, to, tick })) })) });
export type TableView = ReturnType<typeof planView>;

/** Carries out the ticked changes, all or none. A change the ledger has moved past no longer matches and stops it. */
export async function applyTable(tx: Tx, bytes: Buffer, form: FormData) {
  const plan = await planTable(tx, bytes, form), wanted = new Set(form.getAll("picks").map(String));
  if (!wanted.size) throw new InvalidRecord("请至少勾选一项");
  const known = plan.items.flatMap(i => i.changes).filter(c => wanted.has(c.id)).length;
  if (known !== wanted.size) throw new InvalidRecord("系统里的资料刚有变化，请重新核对");
  for (const item of plan.items) {
    const picked = item.changes.filter(c => wanted.has(c.id));
    if (!picked.length) continue;
    try { await item.apply(tx, new Map(picked.map(c => [c.field, c.value]))); } catch (error) { throw error instanceof InvalidRecord ? new InvalidRecord(`${item.title}：${error.message}`) : error; }
  }
  return known;
}
