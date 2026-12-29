import { after, before, test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { PrismaClient } from "@prisma/client"
import { filingNote, filings } from "../lib/compliance"
import { getJson, isPublicAddress } from "../lib/public-net"

const root = mkdtempSync(join(tmpdir(), "oneledger-operations-"))
process.env.DATA_DIR = root
process.env.DATABASE_URL = "file:" + join(root, "ledger.db")
process.env.TZ = "Asia/Shanghai"
const TODAY = "2026-12-24"
let db: PrismaClient
let lib: typeof import("../lib/compliance") & typeof import("../lib/domains") & typeof import("../lib/network-check") & typeof import("../lib/abuse") & typeof import("../lib/due-items") & typeof import("../lib/business") & typeof import("../lib/files")
function form(values: Record<string, string>) { const data = new FormData(); for (const [key, value] of Object.entries(values)) data.set(key, value); return data }

before(async () => {
  writeFileSync(join(root, "ledger.db"), "")
  execFileSync("npx", ["prisma", "migrate", "deploy"], { env: process.env, stdio: "pipe" })
  ;({ db } = await import("../lib/db"))
  lib = { ...await import("../lib/compliance"), ...await import("../lib/domains"), ...await import("../lib/network-check"), ...await import("../lib/abuse"), ...await import("../lib/due-items"), ...await import("../lib/business"), ...await import("../lib/files") }
  await db.entity.create({ data: { id: "uk", type: "公司", name: "示例", profile: { create: { fullName: "Example Ltd", jurisdiction: "英国", incorporationDate: "2024-12-04", fiscalYearEnd: "12-31" } } } })
  await db.entity.create({ data: { id: "co2", type: "公司", name: "乙" } })
})
after(async () => { await db.$disconnect(); rmSync(root, { recursive: true, force: true }) })

const company = (jurisdiction: string, incorporationDate: string | null, fiscalYearEnd: string | null = null, state = "", fullName = "Example LLC") => ({ jurisdiction, incorporationDate, fiscalYearEnd, state, fullName })
const dates = (profile: ReturnType<typeof company>, today = TODAY) => Object.fromEntries(filings(profile, today).map(f => [f.key, f.due]))

test("各注册地的申报日期按成立日和财年推算", () => {
  const hk = dates(company("中国香港", "2026-04-02"))
  assert.deepEqual([hk["hk-nar1"], hk["hk-br"], hk["hk-profits"]], ["2027-05-14", "2027-04-02", "2028-05-02"])
  const uk = dates(company("英国", "2024-12-04", "12-31"))
  assert.deepEqual([uk["uk-cs"], uk["uk-accounts"], uk["uk-ctpay"], uk["uk-ct600"]], ["2027-12-17", "2027-09-30", "2027-10-01", "2026-12-31"])
  assert.equal(dates(company("新加坡", "2026-04-22", "02-28"))["sg-ar"], "2027-09-30")
  assert.equal(dates(company("新加坡", "2026-04-22"))["sg-ar"], null)
  assert.equal(dates(company("美国", "2025-02-21", null, "科罗拉多州"))["us-co"], "2027-04-30")
  assert.equal(dates(company("美国", "2025-12-21", null, "科罗拉多州"))["us-co"], "2027-02-28")
  assert.equal(dates(company("美国", "2025-05-21", null, "怀俄明州"))["us-wy"], "2027-05-01")
  assert.deepEqual(Object.keys(dates(company("美国", "2025-05-21", null, "新墨西哥州"))), ["us-5472", "agent"])
  assert.ok(filingNote(company("美国", null, null, "俄亥俄州")) && !filingNote(company("美国", null, null, "俄亥俄州", "Example Inc.")))
  // Nothing is due in the year a company was set up.
  assert.deepEqual([dates(company("中国大陆", "2026-02-01"), "2026-03-01")["cn-report"], dates(company("中国大陆", "2026-02-01"), "2026-11-01")["cn-quarter"]], ["2027-06-30", "2027-01-15"])
  assert.equal(dates(company("中国大陆", "2020-02-01"), "2026-06-30")["cn-report"], "2026-06-30")
})

test("核对后的事项加入周期提醒，不重复，不需要的不再建议", async () => {
  const review = (values: Record<string, string>) => db.$transaction(tx => lib.reviewFilings(tx, "uk", form(values), TODAY))
  await assert.rejects(review({ "choice:uk-accounts": "add", "due:uk-accounts": "2026-01-01" }), /年度账目/)
  assert.equal(await review({ "choice:uk-accounts": "add", "due:uk-accounts": "2027-09-30", "choice:agent": "skip", "choice:uk-cs": "later" }), 1)
  assert.equal(await review({ "choice:uk-accounts": "add", "due:uk-accounts": "2027-09-30" }), 0)
  const item = await db.recurringItem.findFirstOrThrow({ where: { entityId: "uk" } })
  assert.deepEqual([item.anchorDay, item.frequency, item.type, item.autoGenerate], [31, "每年", "年报", false])
  assert.equal(await db.complianceSkip.count(), 1)
  await review({ "choice:agent": "later" })
  assert.equal(await db.complianceSkip.count(), 0)
  assert.equal(await review({ "choice:agent": "add", "due:agent": "2027-03-05" }), 1)
  assert.equal((await db.recurringItem.findFirstOrThrow({ where: { complianceKey: "agent" } })).anchorDay, 5)
})

test("域名和网址的写法，注册局的答复", () => {
  assert.deepEqual([lib.hostName("https://Example.com/a"), lib.hostName("例子.中国"), lib.hostName("1.2.3.4"), lib.hostName("localhost"), lib.hostName("a b.com")], ["example.com", "xn--fsqu00a.xn--fiqs8s", "", "", ""])
  assert.deepEqual(lib.readHosts("example.com\nhttps://www.example.com:8443/x, example.com"), [{ host: "example.com", port: 443 }, { host: "www.example.com", port: 8443 }])
  assert.throws(() => lib.readHosts("127.0.0.1"), /网址无效/)
  assert.deepEqual(lib.readRdap({ events: [{ eventAction: "expiration", eventDate: "2027-05-01T20:00:00Z" }], entities: [{ roles: ["registrar"], vcardArray: ["vcard", [["version", {}, "text", "4.0"], ["fn", {}, "text", "Example Registrar"]]] }] }), { expiresOn: "2027-05-02", registrar: "Example Registrar" })
  assert.deepEqual(lib.readWhois("Domain Name: example.cn\r\nSponsoring Registrar: 示例\r\nExpiration Time: 2027-03-17 12:48:36\r\n"), { expiresOn: "2027-03-17", registrar: "示例" })
  assert.equal(lib.readWhois("registrar:\nname:       X\nexpire:     2033-11-13\n").expiresOn, "2033-11-13")
  assert.equal(lib.readWhois("Expiry date:  01-May-2027").expiresOn, "2027-05-01")
  assert.deepEqual(lib.readWhois("No match"), { expiresOn: "", registrar: "" })
})

test("只查询公网地址", async () => {
  for (const inside of ["127.0.0.1", "10.1.2.3", "172.18.0.2", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fe80::1", "fd00::1", "::ffff:10.0.0.1", "2001:db8::1", "2002:a00:1::", "64:ff9b::a00:1", "x"]) assert.ok(!isPublicAddress(inside), inside)
  for (const outside of ["1.1.1.1", "2606:4700::1111", "2a01:4f8::1"]) assert.ok(isPublicAddress(outside), outside)
  await assert.rejects(getJson("http://example.com/"), /无效/)
  await assert.rejects(getJson("https://127.0.0.1/"), /无效/)
  await assert.rejects(getJson("https://localhost/"))
})

test("域名和证书到期提醒，归档后停止", async () => {
  const save = (values: Record<string, string>, id = "") => db.$transaction(tx => lib.saveDomain(tx, id, form({ entityId: "uk", ...values })))
  const { id } = await save({ name: "Example.com", hosts: "example.com www.example.com", expiresOn: "2027-01-20" })
  await assert.rejects(save({ name: "example.com" }), /已有这个域名/)
  const certificate = await db.certificate.findFirstOrThrow({ where: { host: "www.example.com" } })
  await db.certificate.update({ where: { id: certificate.id }, data: { expiresOn: "2026-12-20" } })
  const due = async (horizon = 30) => (await lib.dueEvents(TODAY, horizon)).filter(e => e.href.startsWith("/domains")).map(e => [e.kind, e.title, e.daysBefore])
  assert.deepEqual(await due(), [["证书到期", "www.example.com · 证书到期", -4], ["域名到期", "example.com · 域名到期", 27]])
  await save({ name: "example.com", hosts: "example.com", expiresOn: "2027-01-20" }, id)
  assert.equal(await db.certificate.count(), 1)
  await db.$transaction(tx => lib.closeDomain(tx, id, false))
  assert.deepEqual(await due(), [])
  await db.$transaction(tx => lib.closeDomain(tx, id, true))
  assert.deepEqual([await db.domain.count(), await db.certificate.count()], [0, 0])
})

test("IP 的反向区域、投诉记录和 LOA，合并子网时保留", async () => {
  assert.deepEqual([lib.reverseZone("198.51.100.8/29"), lib.reverseZone("2001:db8::/32"), lib.reverseZone("2001:db8::/33")], ["100.51.198.in-addr.arpa", "8.b.d.0.1.0.0.2.ip6.arpa", "0.8.b.d.0.1.0.0.2.ip6.arpa"])
  assert.deepEqual([lib.asnOf("AS64500"), lib.asnOf(" 64500 "), lib.asnOf("无")], [64500, 64500, null])
  const block = await db.resource.create({ data: { entityId: "uk", type: "IP 地址", name: "198.51.100.0/24", address: "198.51.100.0/24" } })
  await assert.rejects(lib.checkNetwork(block.id), /保留地址/)
  await db.$transaction(tx => lib.splitResource(tx, block.id, form({ prefix: "26", count: "4" })))
  const [a, b] = await db.resource.findMany({ where: { address: { endsWith: "/26" } }, orderBy: { address: "asc" } })
  const report = (values: Record<string, string>, id = "") => db.$transaction(tx => lib.saveAbuse(tx, id, a.id, form({ receivedOn: "2026-12-01", type: "垃圾邮件", ...values })))
  await assert.rejects(report({ address: "203.0.113.9" }), /不在/)
  await assert.rejects(report({ handledOn: "2026-11-01" }), /不能早于/)
  await report({ address: "198.51.100.0" })
  const upload = form({ title: "LOA", entityId: "uk", category: lib.LOA_CATEGORY, resourceId: b.id })
  upload.set("file", new File(["%PDF-1.4"], "loa.pdf"))
  await lib.storeUpload(upload)
  upload.set("entityId", "co2")
  await assert.rejects(lib.storeUpload(upload), /不匹配/)
  await assert.rejects(db.$transaction(tx => lib.deleteBusiness(tx, "resource", b.id)), /归档/)
  assert.deepEqual(await db.$transaction(tx => lib.mergeResource(tx, block.id)), { merged: 4, archived: 2 })
  assert.deepEqual([await db.abuseReport.count(), await db.storedFile.count({ where: { resourceId: b.id } })], [1, 1])
})

test("滥用记录能找到当时的用户，不管地址段有没有拆分", async () => {
  const who = (id: string) => ({ lease: { customer: { id, name: id } }, leaseId: "l-" + id })
  const blocks = [
    { id: "whole", address: "203.0.113.0/24", uses: [{ ...who("old"), startsOn: "2026-01-01", releasedOn: "2026-03-01" }] },
    { id: "part", address: "203.0.113.64/26", uses: [{ ...who("new"), startsOn: "2026-04-01", releasedOn: null }] },
  ]
  const report = { resourceId: "whole", receivedOn: "2026-05-01", address: "203.0.113.70", userName: "", customer: null, resource: { address: "203.0.113.0/24" } }
  assert.equal(lib.abuserOf(report, blocks)?.name, "new")
  assert.equal(lib.abuserOf({ ...report, receivedOn: "2026-02-01" }, blocks)?.name, "old")
  assert.equal(lib.abuserOf({ ...report, address: "203.0.113.9" }, blocks), null)
  assert.equal(lib.abuserOf({ ...report, address: "" }, blocks), null)
  assert.deepEqual(lib.abuserOf({ ...report, userName: "someone@example.com" }, blocks), { name: "someone@example.com" })
  assert.deepEqual(lib.abuserOf({ ...report, customer: { id: "x", name: "选定" } }, blocks), { id: "x", name: "选定" })
  assert.deepEqual([lib.abuseConcerns(report, blocks[0]), lib.abuseConcerns(report, blocks[1]), lib.abuseConcerns({ ...report, address: "" }, blocks[1]), lib.abuseConcerns({ ...report, resourceId: "part", address: "", resource: blocks[1] }, blocks[0])], [true, true, false, true])

  const block = await db.resource.create({ data: { entityId: "uk", type: "IP 地址", name: "198.18.0.0/24", address: "198.18.0.0/24" } }), user = await db.customer.create({ data: { name: "示例用户" } })
  const save = (values: Record<string, string>) => db.$transaction(tx => lib.saveAbuse(tx, "", block.id, form({ receivedOn: "2026-12-02", type: "漏洞或被入侵", address: "198.18.0.8", ...values })))
  await assert.rejects(save({ user: "other" }), /名称或邮箱/)
  await assert.rejects(save({ user: "missing" }), /有效的用户/)
  await assert.rejects(save({ address: "198.18.0.0/23" }), /不在/)
  await save({ user: user.id, userName: "不会保存" })
  await save({ user: "other", userName: "someone@example.com" })
  const saved = (await lib.readAbuse()).filter(a => a.resourceId === block.id)
  assert.deepEqual(saved.map(a => a.abuser?.name).sort(), ["someone@example.com", "示例用户"])
  assert.equal(saved.find(a => a.customerId)?.userName, "")
  await assert.rejects(db.$transaction(tx => lib.deleteBusiness(tx, "customer", user.id)), /滥用记录/)
})
