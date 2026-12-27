import { after, before, test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { PrismaClient } from "@prisma/client"
import { workbook, type TestSheet } from "./workbook"

const root = mkdtempSync(join(tmpdir(), "oneledger-tables-"))
process.env.DATA_DIR = root
process.env.DATABASE_URL = "file:" + join(root, "ledger.db")
process.env.TZ = "Asia/Shanghai"
let db: PrismaClient
let lib: typeof import("../lib/table-import") & typeof import("../lib/business") & typeof import("../lib/calendar")
function form(values: Record<string, string>, more: [string, string][] = []) { const data = new FormData(); for (const [key, value] of [...Object.entries(values), ...more]) data.append(key, value); return data }
const plan = async (file: Buffer, values: Record<string, string> = {}) => db.$transaction(tx => lib.planTable(tx, file, form(values)))
const changes = (p: Awaited<ReturnType<typeof plan>>) => p.items.flatMap(i => i.changes.map(c => [i.title, c.label, c.from, c.to, c.tick]))
const apply = (file: Buffer, picks: string[], values: Record<string, string> = {}) => db.$transaction(tx => lib.applyTable(tx, file, form(values, picks.map(id => ["picks", id]))))
let today = "", soon = "", later = ""

before(async () => {
  writeFileSync(join(root, "ledger.db"), "")
  execFileSync("npx", ["prisma", "migrate", "deploy"], { env: process.env, stdio: "pipe" })
  ;({ db } = await import("../lib/db"))
  lib = { ...await import("../lib/table-import"), ...await import("../lib/business"), ...await import("../lib/calendar") }
  today = lib.todayLocal(); soon = lib.addDays(today, 5); later = lib.addDays(soon, 30)
  await db.entity.create({ data: { id: "a", type: "公司", name: "示例云 LLC", profile: { create: { fullName: "Example Cloud L.L.C." } } } })
  await db.entity.create({ data: { id: "b", type: "公司", name: "乙公司" } })
  await db.customer.create({ data: { id: "c", name: "甲用户", email: "User@example.com" } })
  await db.resource.create({ data: { id: "s1", entityId: "a", type: "服务器", name: "端口 1 · 型号甲", switchPort: "1", mac: "00:11:22:33:44:55", spec: "型号 甲 / 64G" } })
  await db.resource.create({ data: { id: "s2", entityId: "a", type: "服务器", name: "端口 2 · 型号甲", switchPort: "2" } })
  await db.resource.create({ data: { id: "n1", entityId: "a", type: "IP 地址", name: "203.0.113.0/29", address: "203.0.113.0/29" } })
  await db.lease.create({ data: { id: "l", entityId: "a", customerId: "c", startsOn: lib.addDays(soon, -30), expiresOn: soon, currency: "USD", amount: 10000n, graceDays: 3, uses: { create: [{ resourceId: "s1", startsOn: today }, { resourceId: "n1", startsOn: today }] } } })
  await db.domain.create({ data: { entityId: "a", name: "example.org", registrar: "旧注册商", expiresOn: "2027-05-01" } })
})
after(async () => { await db.$disconnect(); rmSync(root, { recursive: true, force: true }) })

test("银行卡工作表和密码栏位不会读取", async () => {
  const { sheets, dropped } = lib.withoutSecrets([{ name: "卡", numbers: [1, 2], shared: new Set<string>(), rows: [["卡号", "CVV"], ["4111111111111111", "123"]] }, { name: "邮箱", numbers: [1, 2], shared: new Set<string>(), rows: [["邮箱", "密码", "备注"], ["a@example.com", "hunter2", "4111 1111 1111 1111"]] }])
  assert.deepEqual(sheets.map(s => s.rows), [[["邮箱", "", "备注"], ["a@example.com", "", ""]]])
  assert.equal(dropped.length, 2)
  await assert.rejects(plan(workbook([["卡号", "用户"], ["1", "2"]])), /只有银行卡/)
})

test("服务器表按端口和 MAC 找到租用，续费和补充默认勾选", async () => {
  const file = workbook([["SFP端口", "用户邮箱", "状态", "付款周期", "费用", "到期日", "vlan", "MAC", "型号", "内存", "IPV4"],
    ["1", "user@example.com", "租用中", "月付", 120, later, "1001", "00-11-22-33-44-55", "型号甲", "64G", "203.0.113.0/29"],
    ["2", "", "自用", "", "", "", "12", "bad", "", "", ""], ["9", "new@example.com", "租用中", "月付", 50, later, "", "", "型号乙", "", "198.51.100.0/24"]])
  const first = await plan(file)
  assert.equal(first.kind, "server")
  assert.deepEqual(changes(first), [["端口 1 · 型号甲", "VLAN", "", "1001", true], ["端口 2 · 型号甲", "VLAN", "", "12", true], ["端口 2 · 型号甲", "用途", "可出租", "自用", true],
    ["甲用户", "续费至", soon, later, true], ["甲用户", "每期金额", "100.00 USD", "120.00 USD", false]])
  assert.match(first.skipped.join(), /第 3 行：MAC/); assert.match(first.skipped.join(), /端口 9 · 型号乙 不在系统里/)
  const full = await plan(file, { entityId: "a" }), added = full.items.find(i => i.title.startsWith("端口 9"))!
  assert.deepEqual(added.changes.map(c => c.label), ["添加资源", "登记租用"]); assert.match(added.notes.join(), /198\.51\.100\.0\/24/)
  const picks = full.items.flatMap(i => i.changes.filter(c => c.tick).map(c => c.id))
  assert.equal(await apply(file, picks, { entityId: "a" }), picks.length)
  const [old, fresh] = await Promise.all([db.lease.findUniqueOrThrow({ where: { id: "l" }, include: { logs: true } }), db.lease.findFirstOrThrow({ where: { customer: { email: "new@example.com" } }, include: { uses: { include: { resource: true } } } })])
  assert.deepEqual([old.expiresOn, old.amount, old.logs.map(l => l.action)], [later, 10000n, ["续费"]])
  assert.deepEqual([fresh.expiresOn, fresh.amount, fresh.customerIps, fresh.graceDays, fresh.uses[0].resource.switchPort], [later, 5000n, "198.51.100.0/24", null, "9"])
  assert.ok(fresh.startsOn <= today)
  assert.equal((await db.resource.findUniqueOrThrow({ where: { id: "s2" } })).purpose, "自用")
  // What was written matches now, and the old ticks no longer apply.
  assert.deepEqual(changes(await plan(file, { entityId: "a" })), [["甲用户", "每期金额", "100.00 USD", "120.00 USD", false]])
  await assert.rejects(apply(file, picks, { entityId: "a" }), /重新核对/)
})

test("IP 表合并单元格的公司往下填，较早的到期日不默认勾选", async () => {
  const sheet: TestSheet = { name: "IP", merges: ["A2:A3"], rows: [["公司", "IP地址", "ASN", "价格", "续费周期", "到期时间", "用户TG", "合同签署"], ["Example Cloud", "192.0.2.0/25", "64500/64501", 30, "月付", later.replaceAll("-", "/"), "@tester", "否"], ["", "192.0.2.128/25", "", "", "", "", "", ""], ["不存在的公司", "2001:db8::/40", "", "", "", "", "", ""]] }
  const file = workbook([sheet, { name: "说明", rows: [["只是文字", ""], ["x", "y"]] }]), first = await plan(file, { entityId: "b" })
  assert.deepEqual([first.kind, first.sheets], ["network", ["IP", "说明"]])
  assert.match(first.skipped.join(), /第 4 行：没有找到主体/)
  await apply(file, first.items.flatMap(i => i.changes.map(c => c.id)), { entityId: "b" })
  assert.deepEqual((await db.resource.findMany({ where: { address: { in: ["192.0.2.0/25", "192.0.2.128/25", "2001:db8::/40"] } }, orderBy: { address: "asc" } })).map(r => [r.entityId, r.asn]), [["a", "AS64500、AS64501"], ["a", ""], ["b", ""]])
  assert.equal((await db.lease.findFirstOrThrow({ where: { customer: { name: "tester" } } })).contractState, "未签")
  // One price over several rows cannot be told apart, and an address inside a known block is nothing new.
  const joint = await plan(workbook([{ name: "IP", merges: ["B2:B3"], rows: [["IP地址", "价格", "用户TG"], ["192.0.2.0/25", 90, "tester"], ["192.0.2.128/25", "", ""], ["192.0.2.9", "", ""]] }]))
  assert.deepEqual([changes(joint), joint.skipped], [[], ["第 2 行：金额 90 由几行共用（合并单元格），没有核对金额"]])
  // The small blocks of single machines stay out when the block around them is recorded.
  const parts = await plan(workbook([{ name: "IP-VLAN", rows: [["VLAN", "IPv4网段", "IPv6网段"], ["1", "192.0.2.8/29", "2001:db8:77::/48"]] }]))
  assert.ok(parts.skipped.some(s => s === "192.0.2.8/29、2001:db8:77::/48在已登记的地址段内，没有单独登记"), parts.skipped.join())
  const early = structuredClone(sheet.rows); early[1][5] = soon.replaceAll("-", "/")
  const again = await plan(workbook([{ ...sheet, rows: early }]))
  assert.deepEqual(changes(again), [["tester", "到期日", later, soon, false]])
})

test("域名、公司和用户表", async () => {
  const domains = workbook([["主机商", "域名", "到期时间", "续费价格", "CF账号", "登录密码"], ["新注册商", "Example.org", "2028/5/1", "3.50EUR", "cf@example.com", "secret"], ["", "example.net", "2028/6/1", "9", "", ""]])
  const first = await plan(domains, { entityId: "b" })
  assert.deepEqual(changes(first).map(c => [c[0], c[1], c[4]]), [["example.org", "Cloudflare 账号", true], ["example.org", "域名到期", false], ["example.org", "续费价格", true], ["example.net", "添加域名", true]])
  await apply(domains, first.items.flatMap(i => i.changes.filter(c => c.tick).map(c => c.id)), { entityId: "b" })
  const org = await db.domain.findUniqueOrThrow({ where: { name: "example.org" } })
  assert.deepEqual([org.registrar, org.expiresOn, org.renewalPrice, org.renewalCurrency, org.cloudflareAccount], ["旧注册商", "2027-05-01", 350n, "EUR", "cf@example.com"])
  const companies = workbook([["公司名", "注册时间", "注册代理账单", "EIN", "ARIN申请人", "ARIN电话"], ["Example Cloud LLC", "02/21/2025", "01/22/2027", "00-0000000", "Someone", "555"], ["别的公司", "", "", "", "", ""]])
  const second = await plan(companies)
  assert.match(second.skipped.join(), /别的公司/)
  await apply(companies, second.items.flatMap(i => i.changes.map(c => c.id)))
  const profile = await db.companyProfile.findUniqueOrThrow({ where: { entityId: "a" } })
  assert.deepEqual([profile.incorporationDate, profile.agentExpiresOn, profile.ein, profile.arinInfo], ["2025-02-21", "2027-01-22", "00-0000000", "申请人：Someone\n电话：555"])
  const customers = workbook([["用户名称", "邮箱", "微信号"], ["甲用户", "user@example.com", "wx1"], ["丙", "", "wx2"]]), third = await plan(customers, { kind: "customer" })
  await apply(customers, third.items.flatMap(i => i.changes.map(c => c.id)), { kind: "customer" })
  assert.deepEqual((await db.customer.findMany({ where: { wechat: { not: "" } }, orderBy: { wechat: "asc" } })).map(c => c.name), ["甲用户", "丙"])
})

test("新增用户以「用户名称」为准，同名的按 Telegram 区分", async () => {
  await db.customer.create({ data: { id: "same", name: "同名用户", telegram: "@first" } }); await db.customer.create({ data: { id: "tgname", name: "onlytg" } })
  const row = (address: string, name: string, telegram: string) => [address, name, telegram, "已租", "月付", 10, later]
  const file = workbook([["IP 地址", "用户名称", "用户 Telegram", "状态", "付款周期", "每期金额", "到期日期"], row("100.64.0.0/24", "新用户", "@newone"), row("100.64.1.0/24", "新用户", "@newone"), row("100.64.2.0/24", "同名用户", "@second"), row("100.64.3.0/24", "同名用户", "first"), row("100.64.4.0/24", "某某", "@onlytg"), row("100.64.5.0/24", "", "@nameless")])
  const first = await plan(file, { entityId: "b" })
  await apply(file, first.items.flatMap(i => i.changes.map(c => c.id)), { entityId: "b" })
  const leases = await db.lease.findMany({ where: { uses: { some: { resource: { address: { startsWith: "100.64." } } } } }, include: { customer: true, uses: { include: { resource: true } } } })
  const by = new Map(leases.map(l => [l.uses[0].resource.address, l.customer])), at = (n: number) => by.get(`100.64.${n}.0/24`)!
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(n => [at(n).name, at(n).telegram]), [["新用户", "newone"], ["新用户", "newone"], ["同名用户", "second"], ["同名用户", "@first"], ["onlytg", ""], ["nameless", "nameless"]])
  assert.equal(at(0).id, at(1).id); assert.deepEqual([at(3).id, at(4).id], ["same", "tgname"])
  // Everything matches now, and another person of the same name is pointed out.
  assert.deepEqual((await plan(file, { entityId: "b" })).items, [])
  assert.match((await plan(workbook([["IP 地址", "用户名称", "用户 Telegram"], ["100.64.2.0/24", "同名用户", "@third"]]))).items[0].notes.join(), /同名用户（Telegram third）/)
})
