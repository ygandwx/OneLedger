import { after, before, test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { PrismaClient } from "@prisma/client"
import { leaseState, periodEnd } from "../lib/business-terms"
import { isBareProfile, readState } from "../lib/jurisdictions"
import { addressCount, blockText, countSubnets, freeBlocks, networksOverlap, networkTree, nextSubnets, readBlock, readNetwork, sizeText, totalSize } from "../lib/network"

const root = mkdtempSync(join(tmpdir(), "oneledger-business-"))
process.env.DATA_DIR = root
process.env.DATABASE_URL = "file:" + join(root, "ledger.db")
delete process.env.TELEGRAM_BOT_TOKEN
delete process.env.TELEGRAM_CHAT_ID
const TODAY = "2026-12-24"
let db: PrismaClient
let lib: typeof import("../lib/business") & typeof import("../lib/due-items") & typeof import("../lib/reminders") & typeof import("../lib/files")

function form(values: Record<string, string>, resources: string[] = []) {
  const data = new FormData()
  for (const [key, value] of Object.entries(values)) data.set(key, value)
  for (const id of resources) data.append("resourceIds", id)
  return data
}
const terms = { customerId: "cu", startsOn: "2026-11-25", expiresOn: "", cycleMonths: "1", amount: "99.5", currency: "USD", graceDays: "3", reminderDays: "" }
const lease = (values: Record<string, string>, resources: string[], id = "", today = TODAY) => db.$transaction(tx => lib.saveLease(tx, id, form({ ...terms, ...values }, resources), today))
const free = async (id: string) => await db.resourceUse.count({ where: { resourceId: id, releasedOn: null } }) === 0
const resource = (id: string, extra = {}) => db.resource.create({ data: { id, entityId: "co", type: "服务器", name: id, ...extra } })

before(async () => {
  writeFileSync(join(root, "ledger.db"), "")
  execFileSync("npx", ["prisma", "migrate", "deploy"], { env: process.env, stdio: "pipe" })
  ;({ db } = await import("../lib/db"))
  lib = { ...await import("../lib/business"), ...await import("../lib/due-items"), ...await import("../lib/reminders"), ...await import("../lib/files") }
  await db.entity.createMany({ data: [{ id: "co", type: "公司", name: "甲" }, { id: "co2", type: "公司", name: "乙" }] })
  await db.customer.create({ data: { id: "cu", name: "客户" } })
})
after(async () => { await db.$disconnect(); rmSync(root, { recursive: true, force: true }) })

test("注册州只用于美国，且不算作历史资料", () => {
  assert.equal(readState("美国", "新墨西哥州"), "新墨西哥州")
  assert.equal(readState("英国", "新墨西哥州"), "")
  assert.throws(() => readState("美国", "不存在"), /列表/)
  const blank = { entityId: "x", fullName: "A", jurisdiction: "美国", state: "科罗拉多州", registrationNumber: "", agentSiteId: null, agentFee: null, agentCurrency: "USD", incorporationDate: null, registeredAddress: "", officeAddress: "", fiscalYearEnd: null, directors: "", shareholders: "", secretaryCompany: "", agentExpiresOn: null, ein: "", asn: "", arinOrg: "", arinInfo: "", notes: "" }
  assert.ok(isBareProfile(blank, "A"))
})

test("IP 地址段的格式、重叠和数量", () => {
  assert.equal(readNetwork(" 203.0.113.0/24 "), "203.0.113.0/24")
  assert.equal(readNetwork("2001:DB8::/32"), "2001:db8::/32")
  for (const bad of ["", "203.0.113.5/24", "300.1.1.1", "203.0.113.0/33", "abc", "1.2.3.4/8/9"]) assert.throws(() => readNetwork(bad), /IP/)
  assert.ok(networksOverlap("203.0.113.0/24", "203.0.113.200"))
  assert.ok(!networksOverlap("203.0.113.0/25", "203.0.113.128/25"))
  assert.ok(networksOverlap("2001:db8::/32", "2001:db8:1::/48"))
  assert.ok(!networksOverlap("::/0", "1.2.3.4"))
  assert.equal(addressCount("203.0.113.0/29"), 8)
})

test("IPv6 写法统一，剩余地址和下一个子网推算正确", () => {
  assert.equal(readNetwork("2001:0DB8:0000:0000:0000:0000:0000:0001"), "2001:db8::1")
  assert.equal(readNetwork("2001:db8:0:1:0:0:0:0/64"), "2001:db8:0:1::/64")
  assert.equal(readNetwork("::/0"), "::/0"); assert.equal(readNetwork("1:0:2:3:4:5:6:7"), "1:0:2:3:4:5:6:7")
  assert.equal(readNetwork("203.0.113.8/32"), "203.0.113.8")
  const free = freeBlocks("203.0.113.0/24", ["203.0.113.0/26", "203.0.113.128/28"])
  assert.deepEqual(free.map(blockText), ["203.0.113.64/26", "203.0.113.144/28", "203.0.113.160/27", "203.0.113.192/26"])
  assert.equal(countSubnets(free, 26), 2n); assert.equal(countSubnets(free, 25), 0n); assert.equal(totalSize(free), 176n)
  assert.deepEqual(nextSubnets(free, 27, 3), ["203.0.113.64/27", "203.0.113.96/27", "203.0.113.160/27"])
  const wide = freeBlocks("2001:db8::/32", ["2001:db8::/48"])
  assert.equal(countSubnets(wide, 48), 65535n)
  assert.deepEqual(nextSubnets(wide, 48, 2), ["2001:db8:1::/48", "2001:db8:2::/48"])
  assert.equal(sizeText(totalSize(wide), 6), "65,535 个 /48"); assert.equal(sizeText(totalSize([readBlock("2001:db8::/64")!]), 6), "1 个 /64")
  assert.deepEqual(freeBlocks("203.0.113.0/31", ["203.0.113.0", "203.0.113.1"]), [])
  const ip = (id: string, address: string) => ({ id, type: "IP 地址", address })
  const tree = networkTree([ip("d", "10.0.0.0/26"), ip("a", "10.0.0.0/8"), ip("c", "10.0.0.0/24"), ip("e", "10.0.1.0/24"), ip("x", "::/0")])
  assert.deepEqual([tree.parent.get("d")?.id, tree.children("a").map(r => r.id), tree.within("a").length, tree.parent.has("x")], ["c", ["c", "e"], 3, false])
})

test("租期按开始日推算，月末不漂移", () => {
  assert.equal(periodEnd("2026-12-27", 1), "2027-01-26")
  assert.equal(periodEnd("2027-01-31", 1), "2027-02-27")
  assert.equal(periodEnd("2027-01-31", 1, "2027-02-27"), "2027-03-30")
  assert.equal(periodEnd("2026-01-01", 12), "2026-12-31")
  assert.equal(leaseState({ status: "租用中", expiresOn: "2026-12-23" }, TODAY), "待续费")
  assert.equal(leaseState({ status: "租用中", expiresOn: "2026-12-31" }, TODAY), "即将到期")
})

test("同一资源不能同时租给两人，续费后保留每期历史，重复提交不会续两次", async () => {
  await resource("s1"); await resource("s2"); await resource("other", { entityId: "co2" })
  const first = await lease({}, ["s1", "s2"])
  assert.equal(first.expiresOn, "2026-12-24")
  await assert.rejects(lease({}, ["s1"]), /已在租用中/)
  await resource("s3")
  await assert.rejects(lease({}, ["s3", "other"]), /同一个主体/)
  assert.ok(await free("s3"))
  const renew = () => db.$transaction(tx => lib.renewLease(tx, first.id, form({ prior: "2026-12-24", expiresOn: "2027-01-24", amount: "88" }), TODAY))
  await renew()
  await assert.rejects(renew(), /晚于当前到期日|刚刚更新/)
  const logs = await db.leaseLog.findMany({ where: { leaseId: first.id }, orderBy: { createdAt: "asc" } })
  assert.deepEqual(logs.map(l => [l.action, l.startsOn, l.expiresOn, l.amount]), [["开通", "2026-11-25", "2026-12-24", 9950n], ["续费", "2026-12-25", "2027-01-24", 8800n]])
  await assert.rejects(db.$transaction(tx => lib.deleteLease(tx, first.id)), /保留历史/)
  // Swapping a resource frees the old one and keeps its dates.
  await lease({ prior: "2027-01-24", expiresOn: "2027-01-24" }, ["s1", "s3"], first.id)
  assert.ok(await free("s2")); assert.ok(!await free("s3"))
  await assert.rejects(db.$transaction(tx => lib.archiveBusiness(tx, "resource", "s1", true)), /正在租用中/)
  await assert.rejects(db.$transaction(tx => lib.archiveBusiness(tx, "customer", "cu", true)), /退租/)
  await db.$transaction(tx => lib.endLease(tx, first.id, TODAY, "不再需要", TODAY))
  assert.ok(await free("s1") && await free("s3"))
  await assert.rejects(db.$transaction(tx => lib.deleteBusiness(tx, "resource", "s1")), /租用记录/)
  // Taking it up again brings back what it held at the end, not what was swapped out.
  await db.$transaction(tx => lib.resumeLease(tx, first.id, form({ expiresOn: "2027-02-24" }), TODAY))
  assert.ok(!await free("s1") && !await free("s3") && await free("s2"))
  await db.$transaction(tx => lib.endLease(tx, first.id, TODAY, "", TODAY))
  await lease({}, ["s1"])
  await assert.rejects(db.$transaction(tx => lib.resumeLease(tx, first.id, form({ expiresOn: "2027-02-24" }), TODAY)), /已在租用中/)
  assert.equal((await db.lease.findUniqueOrThrow({ where: { id: first.id } })).status, "已退租")
})

test("数据库本身不允许一个资源有两段未释放的租用", async () => {
  await resource("db1")
  const l = await lease({}, ["db1"])
  await assert.rejects(db.resourceUse.create({ data: { leaseId: l.id, resourceId: "db1", startsOn: TODAY } }), /Unique/)
})

test("重叠的 IP 地址段不能同时出租", async () => {
  await resource("net", { type: "IP 地址", address: "198.51.100.0/24" }); await resource("part", { type: "IP 地址", address: "198.51.100.8/29" })
  await assert.rejects(lease({}, ["net", "part"]), /重叠/)
  await lease({}, ["part"])
  await assert.rejects(lease({}, ["net"]), /重叠/)
})

test("地址段拆成子网分别出租，退租后可合并回整段", async () => {
  const split = (id: string, prefix: string, count = "") => db.$transaction(tx => lib.splitResource(tx, id, form({ prefix, count })))
  const merge = (id: string) => db.$transaction(tx => lib.mergeResource(tx, id))
  await resource("v4", { type: "IP 地址", address: "192.0.2.0/24", asn: "AS1", location: "香港" }); await resource("v6", { type: "IP 地址", address: "2001:db8::/32" })
  assert.deepEqual(await split("v4", "26", "2"), ["192.0.2.0/26", "192.0.2.64/26"])
  assert.deepEqual(await split("v4", "25", "1"), ["192.0.2.128/25"])
  await assert.rejects(split("v4", "26", "1"), /没有完整/)
  await assert.rejects(split("s1", "26", "1"), /IP 地址段/)
  assert.equal((await split("v6", "48", "3")).at(-1), "2001:db8:2::/48")
  await assert.rejects(split("v6", "48"), /65,533/); await assert.rejects(split("v6", "48", "257"), /256/); await assert.rejects(split("v6", "32", "1"), /子网大小/)
  const part = await db.resource.findFirstOrThrow({ where: { address: "192.0.2.64/26" } })
  assert.deepEqual([part.entityId, part.asn, part.location, part.name], ["co", "AS1", "香港", "192.0.2.64/26"])
  await assert.rejects(lease({}, ["v4"]), /已拆分/)
  const rented = await lease({}, [part.id])
  await assert.rejects(split(part.id, "27"), /整段租用中/)
  await assert.rejects(merge("v4"), /192.0.2.64\/26/)
  await db.$transaction(tx => lib.endLease(tx, rented.id, TODAY, "", TODAY))
  // A subnet can itself be split; merging takes in every level and keeps what has a history.
  assert.equal((await split(part.id, "28")).length, 4)
  assert.deepEqual(await merge("v4"), { merged: 7, archived: 1 })
  assert.equal((await db.resource.findUniqueOrThrow({ where: { id: part.id } })).archived, true)
  await lease({}, ["v4"])
  await assert.rejects(db.$transaction(tx => lib.saveResource(tx, "", form({ type: "IP 地址", entityId: "co", address: "2001:0db8:0::/32" }))), /已有相同/)
})

test("合并不会动其他主体的地址段，也不删除手动填写过的子网", async () => {
  const merge = (id: string) => db.$transaction(tx => lib.mergeResource(tx, id))
  const ip = (id: string, address: string, extra = {}) => resource(id, { type: "IP 地址", address, name: address, location: "香港", ...extra })
  await ip("m", "10.9.0.0/24"); await ip("m1", "10.9.0.0/26"); await ip("m2", "10.9.0.64/26", { name: "客户专用" }); await ip("m3", "10.9.0.128/26", { location: "东京" })
  await ip("theirs", "10.9.0.0/28", { entityId: "co2" })
  await assert.rejects(merge("m"), /其他主体.*10\.9\.0\.0\/28/)
  assert.equal(await db.resource.count({ where: { id: { in: ["m1", "m2", "m3", "theirs"] }, archived: false } }), 4)
  await db.resource.update({ where: { id: "theirs" }, data: { address: "10.10.0.0/28" } })
  assert.deepEqual(await merge("m"), { merged: 3, archived: 2 })
  assert.deepEqual((await db.resource.findMany({ where: { id: { in: ["m1", "m2", "m3", "theirs"] } }, orderBy: { id: "asc" } })).map(r => [r.id, r.archived]), [["m2", true], ["m3", true], ["theirs", false]])
})

test("到期未续费先每天提醒，过了保留天数自动退租并释放资源；留空则不自动退租", async () => {
  await resource("late"); await resource("kept")
  const late = await lease({ startsOn: "2026-11-21", expiresOn: "2026-12-20", graceDays: "4" }, ["late"])
  const kept = await lease({ startsOn: "2026-10-01", expiresOn: "2026-10-31", graceDays: "" }, ["kept"])
  await lib.runDaily(TODAY)
  assert.ok(!await free("late"))
  assert.deepEqual((await lib.dueEvents(TODAY, 30)).filter(e => e.id === late.id).map(e => [e.kind, e.daysBefore, e.handle]), [["租用到期", -4, true]])
  await lib.runDaily("2026-12-25"); await lib.runDaily("2026-12-25")
  assert.ok(await free("late")); assert.ok(!await free("kept"))
  const ended = await db.lease.findUniqueOrThrow({ where: { id: late.id }, include: { logs: { where: { action: "自动退租" } } } })
  assert.deepEqual([ended.status, ended.endedOn, ended.logs.length], ["已退租", "2026-12-25", 1])
  assert.equal(await db.notification.count({ where: { itemType: "自动退租", itemId: late.id } }), 1)
  assert.equal(await db.notification.count({ where: { itemType: "租用到期", itemId: late.id, read: false } }), 0)
  assert.equal((await db.lease.findUniqueOrThrow({ where: { id: kept.id } })).status, "租用中")
  await assert.rejects(lease({ startsOn: "2026-01-01", expiresOn: "2026-01-31" }, ["late"]), /自动退租/)
})

test("合同关联多个资源和已签文件，更换主体时文件一起更换", async () => {
  await resource("c1"); await resource("c2"); await resource("c3", { entityId: "co2" })
  const base = { title: "租用合同", entityId: "co", customerId: "cu", ourName: "甲", otherName: "客户公司", currency: "USD", amount: "", startsOn: "2026-01-01", expiresOn: "2026-12-30" }
  const contract = await db.$transaction(tx => lib.saveContract(tx, "", form(base, ["c1", "c2"])))
  assert.equal(await db.resource.count({ where: { contracts: { some: { id: contract.id } } } }), 2)
  // What another subject owns, or what is rented out at the moment, can be linked as well.
  await db.$transaction(tx => lib.saveContract(tx, contract.id, form(base, ["c1", "c3"])))
  assert.deepEqual((await db.resource.findMany({ where: { contracts: { some: { id: contract.id } } }, orderBy: { id: "asc" } })).map(r => r.id), ["c1", "c3"])
  const upload = form({ contractId: contract.id, entityId: "co", category: "合同" })
  upload.set("file", new File(["%PDF-1.4 signed"], "signed.pdf"))
  const file = await lib.storeUpload(upload)
  assert.deepEqual([file.contractId, file.title, file.mimeType], [contract.id, "signed", "application/pdf"])
  await assert.rejects(db.$transaction(tx => lib.deleteBusiness(tx, "contract", contract.id)), /文件/)
  await db.$transaction(tx => lib.saveContract(tx, contract.id, form({ ...base, entityId: "co2" }, ["c3"])))
  assert.equal((await db.storedFile.findUniqueOrThrow({ where: { id: file.id } })).entityId, "co2")
  assert.deepEqual((await lib.dueEvents(TODAY, 30)).filter(e => e.id === contract.id).map(e => [e.kind, e.daysBefore]), [["合同到期", 6]])
  await db.$transaction(tx => lib.endContract(tx, contract.id, TODAY, "", TODAY))
  assert.equal((await lib.dueEvents(TODAY, 30)).filter(e => e.id === contract.id).length, 0)
})

test("自用不能出租，预留租出后取消，MAC 和 VLAN 统一写法", async () => {
  const save = (values: Record<string, string>, id = "") => db.$transaction(tx => lib.saveResource(tx, id, form({ type: "服务器", entityId: "co", name: "S", ...values })))
  const own = await save({ purpose: "自用", mac: "AA-BB-CC-00-11-22", vlan: "1001，1002" }), held = await save({ name: "H", purpose: "预留" })
  assert.deepEqual([own.mac, own.vlan], ["aa:bb:cc:00:11:22", "1001, 1002"])
  await assert.rejects(save({ mac: "xyz" }), /MAC/)
  await assert.rejects(save({ purpose: "别的" }), /用途/)
  await assert.rejects(lease({}, [own.id]), /自用/)
  await lease({ expiresOn: "2027-01-20" }, [held.id])
  assert.equal((await db.resource.findUniqueOrThrow({ where: { id: held.id } })).purpose, "")
  await assert.rejects(save({ name: "H", purpose: "自用" }, held.id), /租用中/)
})

test("押金、合同和客户自带 IP 随租用保存", async () => {
  await resource("dep"); await resource("mine", { type: "IP 地址", address: "100.64.0.0/22" })
  await assert.rejects(lease({ customerIps: "100.64.1.0/24" }, ["dep"]), /重叠/)
  await assert.rejects(lease({ contractState: "x" }, ["dep"]), /合同/)
  const saved = await lease({ deposit: "300", contractState: "未签", customerIps: "198.18.5.0/24, 3FFF::/32\n198.18.5.0/24", expiresOn: "2027-01-20" }, ["dep"])
  assert.deepEqual([saved.deposit, saved.contractState, saved.customerIps], [30000n, "未签", "198.18.5.0/24\n3fff::/32"])
})

test("同一用户的多份租用一起续费，有一份不行就都不改", async () => {
  await db.customer.create({ data: { id: "many", name: "多份" } })
  await resource("j1"); await resource("j2")
  const [a, b] = [await lease({ customerId: "many", expiresOn: "2026-12-31" }, ["j1"]), await lease({ customerId: "many", expiresOn: "2027-01-10" }, ["j2"])]
  const renew = (second: string, customer = "many") => { const f = form({ detail: "转账", [`prior:${a.id}`]: "2026-12-31", [`expiresOn:${a.id}`]: "2027-01-31", [`amount:${a.id}`]: "99.5", [`prior:${b.id}`]: "2027-01-10", [`expiresOn:${b.id}`]: second, [`amount:${b.id}`]: "" }); f.append("leaseIds", a.id); f.append("leaseIds", b.id); return db.$transaction(tx => lib.renewLeases(tx, customer, f, TODAY)) }
  await assert.rejects(renew("2027-01-10"), /j2：新到期日/)
  await assert.rejects(renew("2027-02-10", "cu"), /不可用/)
  assert.equal((await db.lease.findUniqueOrThrow({ where: { id: a.id } })).expiresOn, "2026-12-31")
  assert.equal(await renew("2027-02-10"), 2)
  assert.deepEqual((await db.leaseLog.findMany({ where: { action: "续费", detail: "转账" }, orderBy: { expiresOn: "asc" } })).map(l => [l.expiresOn, l.amount]), [["2027-01-31", 9950n], ["2027-02-10", null]])
})

test("用 WHMCS 账单续费，每份账单对一份租用只用一次，可以撤销", async () => {
  const { leaseInvoices } = await import("../lib/lease-invoices")
  await db.customer.create({ data: { id: "payer", name: "付款人" } })
  await db.whmcsSite.create({ data: { id: "ws", name: "站点", url: "https://my.example.com", entityId: "co", categoryId: (await db.category.findFirstOrThrow({ where: { kind: "收入" } })).id, identifier: "x", secret: "x", startOn: "2026-01-01" } })
  assert.equal(await leaseInvoices(db, "payer"), null)
  await db.whmcsClient.createMany({ data: [{ siteId: "ws", remoteId: 1, name: "付款人", customerId: "payer" }, { siteId: "ws", remoteId: 2, name: "别人" }] })
  const invoice = (remoteId: number, extra = {}) => db.whmcsInvoice.create({ data: { id: "wi" + remoteId, siteId: "ws", remoteId, clientId: 1, issuedOn: "2026-12-01", status: "Paid", currency: "USD", total: "99.5", received: "99.5", items: JSON.stringify([{ text: "Server (01/01/2027 - 31/01/2027)\nOS", amount: "99.5" }]), ...extra } })
  const pay = (remoteId: number, state = "待入账", extra = {}) => db.whmcsPayment.create({ data: { siteId: "ws", remoteId, invoiceId: remoteId, clientId: 1, date: "2026-12-20", currency: "USD", amountIn: "99.5", state, ...extra } })
  await invoice(1); await pay(1)
  await invoice(2, { clientId: 2 }); await pay(2)
  await invoice(3, { status: "Unpaid", received: "0" }); await invoice(4); await pay(4, "已忽略"); await invoice(5, { status: "Refunded" }); await pay(5)
  // Refunded in full while WHMCS still calls it paid, in part, and paid from credit.
  await invoice(6, { refunded: "99.5" }); await pay(6)
  const offered = (await leaseInvoices(db, "payer"))!
  assert.deepEqual([offered.unpaid, offered.invoices.map(i => [i.name, i.state, i.lines])], [1, [["#1", "待入账", [{ text: "Server (01/01/2027 - 31/01/2027)", amount: "99.5", from: "2027-01-01", to: "2027-01-31" }]]]])
  await resource("w1"); await resource("w2")
  const [a, b] = [await lease({ customerId: "payer", expiresOn: "2026-12-31" }, ["w1"]), await lease({ customerId: "payer", expiresOn: "2026-12-31" }, ["w2"])]
  const renew = (id: string, prior: string, expiresOn: string, invoiceId: string) => db.$transaction(tx => lib.renewLease(tx, id, form({ prior, expiresOn, amount: "99.5", invoiceId }), TODAY))
  for (const other of ["wi2", "wi3", "wi4", "wi5", "wi6", "none"]) await assert.rejects(renew(a.id, "2026-12-31", "2027-01-31", other), /不能用来续费/)
  assert.equal(await renew(a.id, "2026-12-31", "2027-01-31", "wi1"), "2027-01-31")
  await assert.rejects(renew(a.id, "2027-01-31", "2027-02-28", "wi1"), /已经给这份租用续过费/)
  // One invoice may pay for several leases.
  await renew(b.id, "2026-12-31", "2027-01-31", "wi1")
  const log = await db.leaseLog.findFirstOrThrow({ where: { leaseId: a.id, action: "续费" } })
  assert.deepEqual([log.invoiceId, log.detail], ["wi1", "WHMCS 账单 #1"])
  await assert.rejects(db.$transaction(tx => lib.undoLeaseRenewal(tx, b.id, log.id, TODAY)), /最近一次/)
  await assert.rejects(db.$transaction(tx => lib.undoLeaseRenewal(tx, a.id, log.id, "2027-01-20")), /保留天数/)
  assert.equal(await db.$transaction(tx => lib.undoLeaseRenewal(tx, a.id, log.id, TODAY)), "2026-12-31")
  await renew(a.id, "2026-12-31", "2027-01-31", "wi1")
  await invoice(7, { refunded: "9.5" }); await pay(7); await invoice(8, { total: "0", credit: "99.5", received: "0", paidOn: "2026-12-21" })
  assert.deepEqual((await leaseInvoices(db, "payer"))!.invoices.filter(i => i.name !== "#1").map(i => [i.name, i.state, i.total, i.refunded, i.paidOn]).sort(), [["#7", "待入账", "99.5", "9.5", "2026-12-20"], ["#8", "余额支付", "99.5", "0", "2026-12-21"]])
  // The history stays when the site is taken out.
  await db.whmcsSite.delete({ where: { id: "ws" } })
  assert.deepEqual((await db.leaseLog.findMany({ where: { leaseId: a.id, action: "续费" } })).map(l => [l.invoiceId, l.detail]), [[null, "WHMCS 账单 #1"]])
})
