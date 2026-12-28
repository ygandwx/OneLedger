import { after, before, test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync, spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import type { IncomingMessage, ServerResponse } from "node:http"
import { createServer, type Server } from "node:https"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { OffsiteBackup, PrismaClient } from "@prisma/client"
import { AUDITED, CURRENCY_OF, NOT_AUDITED, QUIET, fieldLabel } from "../lib/audit-labels"
import { putFile, s3Url, signS3, targetProblem, transport, tryTarget, type Target } from "../lib/offsite-target"

const root = mkdtempSync(join(tmpdir(), "oneledger-audit-"))
process.env.DATA_DIR = root
process.env.DATABASE_URL = "file:" + join(root, "ledger.db")
process.env.TZ = "Asia/Shanghai"
let db: PrismaClient, server: Server
let lib: typeof import("../lib/audit") & typeof import("../lib/offsite")
const files = new Map<string, Buffer>(), seen: string[] = []
let answer: ((request: IncomingMessage, response: ServerResponse) => boolean) | undefined

before(async () => {
  writeFileSync(join(root, "ledger.db"), "")
  execFileSync("npx", ["prisma", "migrate", "deploy"], { env: process.env, stdio: "pipe" })
  ;({ db } = await import("../lib/db"))
  lib = { ...await import("../lib/audit"), ...await import("../lib/offsite") }
  await lib.installAudit(db)
  execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-keyout", join(root, "key.pem"), "-out", join(root, "cert.pem"), "-days", "2", "-subj", "/CN=files.example.com", "-addext", "subjectAltName=DNS:files.example.com"], { stdio: "pipe" })
  server = createServer({ key: readFileSync(join(root, "key.pem")), cert: readFileSync(join(root, "cert.pem")) }, (request, response) => {
    seen.push(`${request.method} ${request.url}`)
    const parts: Buffer[] = []
    request.on("data", part => parts.push(part)).on("end", () => {
      if (answer?.(request, response)) return
      const path = request.url!, file = files.get(path)
      if (request.method === "PUT") { files.set(path, Buffer.concat(parts)); return response.writeHead(201).end() }
      if (!file) return response.writeHead(404).end()
      if (request.method === "DELETE") { files.delete(path); return response.writeHead(204).end() }
      response.writeHead(200, { "Content-Length": file.length }).end(request.method === "HEAD" ? undefined : file)
    })
  })
  await new Promise<void>(done => server.listen(0, "127.0.0.1", done))
  const { port } = server.address() as AddressInfo
  transport.options = { ca: readFileSync(join(root, "cert.pem")), port, lookup: (_name, options, callback) => options.all ? (callback as never as (e: null, a: object[]) => void)(null, [{ address: "127.0.0.1", family: 4 }]) : callback(null, "127.0.0.1", 4) }
})
after(async () => { server.close(); await db.$disconnect(); rmSync(root, { recursive: true, force: true }) })

const dav: Target = { kind: "WebDAV", config: { url: "https://files.example.com/dav/ledger/", username: "me" }, secret: "pw" }
function form(values: Record<string, string>) { const data = new FormData(); for (const [key, value] of Object.entries(values)) data.set(key, value); return data }
const last = async (where = {}) => { const log = await db.auditLog.findFirstOrThrow({ where, orderBy: { id: "desc" } }); return { log, list: (await lib.describeChanges(db, [log])).get(log.id)! } }

test("每张表都已决定是否记录，每个字段都有中文名称", async () => {
  const tables = await db.$queryRawUnsafe<{ name: string }[]>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite%' AND name NOT LIKE '\\_%' ESCAPE '\\'")
  assert.deepEqual(tables.map(t => t.name).sort(), [...Object.keys(AUDITED), ...NOT_AUDITED].sort())
  const missing: string[] = []
  for (const model of Object.keys(AUDITED)) for (const { name, type } of await db.$queryRawUnsafe<{ name: string; type: string }[]>(`SELECT name, type FROM pragma_table_info('${model}')`)) {
    if (name === "id" || QUIET.has(name)) continue
    if (!fieldLabel(model, name)) missing.push(`${model}.${name}`)
    if (type === "BIGINT" && !CURRENCY_OF[`${model}.${name}`]) missing.push(`${model}.${name} 币种`)
  }
  assert.deepEqual(missing, [])
})

test("记录新增、修改和删除，金额带币种，关联显示名称", async () => {
  await db.entity.create({ data: { id: "me", type: "个人", name: "本人" } })
  await db.entity.create({ data: { id: "co", type: "公司", name: "甲's" } })
  await db.card.create({ data: { id: "c", entityId: "me", type: "银行账户", name: "户头", accountNumber: "6222000011112222", currency: "CNY" } })
  await db.expense.create({ data: { id: "e", date: "2026-12-01", payerId: "me", ownerId: "me", cardId: "c", categoryId: "cat-other", counterparty: "房东", originalAmount: 9007199254740993n, originalCurrency: "CNY", bookedAmount: 1050n, bookedCurrency: "CNY", status: "已入账" } })
  const card = await last({ model: "Card" })
  assert.deepEqual([card.log.action, card.log.title, card.list.find(c => c.field === "accountNumber")!.to, card.log.changes.includes("6222")], ["新增", "户头", "…2222", false])
  const made = await last({ model: "Expense" })
  assert.deepEqual([made.log.title, made.list.find(c => c.field === "originalAmount")!.to, made.list.find(c => c.field === "ownerId")!.to], ["2026-12-01 房东", "90,071,992,547,409.93 CNY", "本人"])
  await db.expense.update({ where: { id: "e" }, data: { bookedAmount: 2000n, ownerId: "co", settled: true } })
  assert.deepEqual((await last()).list, [{ field: "ownerId", from: "本人", to: "甲's" }, { field: "bookedAmount", from: "10.50 CNY", to: "20.00 CNY" }, { field: "settled", from: "否", to: "是" }])
  assert.ok(Math.abs((await last()).log.at.getTime() - Date.now()) < 60000)
  const before = await db.auditLog.count()
  await db.expense.update({ where: { id: "e" }, data: { settled: true } })
  await db.user.create({ data: { username: "me", passwordHash: "hidden-one", totpSecret: "hidden-two" } })
  await db.user.update({ where: { id: 1 }, data: { lastTotpStep: 5 } })
  await assert.rejects(db.$transaction(async tx => { await tx.entity.update({ where: { id: "me" }, data: { name: "x" } }); throw Error("撤回") }))
  assert.equal(await db.auditLog.count(), before + 1)
  await db.user.update({ where: { id: 1 }, data: { passwordHash: "hidden-three" } })
  const secret = await last()
  assert.deepEqual(secret.list, [{ field: "passwordHash", from: "（不显示）", to: "（已设置，不显示）" }])
  assert.equal(await db.auditLog.count({ where: { changes: { contains: "hidden-" } } }), 0)
  await db.expense.update({ where: { id: "e" }, data: { deleted: true } })
  assert.equal((await last()).log.action, "删除")
  await db.expense.delete({ where: { id: "e" } })
  await db.entity.delete({ where: { id: "co" } })
  assert.deepEqual([(await last()).log.action, (await last()).log.title, (await last()).list.find(c => c.field === "name")!.from], ["删除", "甲's", "甲's"])
  // The name of a deleted subject is still known from the log.
  assert.equal((await last({ model: "Expense", action: "修改" })).list[0].to, "甲's")
})

test("重复启动不会重复记录，迁移前会移除触发器", async () => {
  await lib.installAudit(db)
  const before = await db.auditLog.count()
  await db.entity.update({ where: { id: "me" }, data: { notes: "改" } })
  assert.equal(await db.auditLog.count(), before + 1)
  assert.equal(await lib.auditRunning(db), true)
  execFileSync("node", ["scripts/prepare-db.mjs"], { env: process.env, stdio: "pipe" })
  assert.equal(await lib.auditRunning(db), false)
  execFileSync("npx", ["prisma", "migrate", "deploy"], { env: process.env, stdio: "pipe" })
  await lib.installAudit(db)
})

test("S3 签名与 AWS 文档示例一致，按服务选择地址格式", () => {
  const s3 = { region: "us-east-1", keyId: "AKIAIOSFODNN7EXAMPLE" }, secret = "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", at = new Date("2013-05-24T00:00:00Z")
  const get = signS3("GET", new URL("https://examplebucket.s3.amazonaws.com/test.txt"), { Range: "bytes=0-9", "x-amz-content-sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855" }, s3, secret, at)
  assert.match(get.authorization, /SignedHeaders=host;range;x-amz-content-sha256;x-amz-date,Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41$/)
  const url = (endpoint: string, bucket = "box") => s3Url({ endpoint, bucket, prefix: "a b/c", ...s3 }, "x.olb").href
  assert.deepEqual([url("https://id.r2.cloudflarestorage.com"), url("https://s3.oss-cn-hangzhou.aliyuncs.com"), url("https://s3.us-east-1.amazonaws.com", "my.box"), url("https://notaliyuncs.com")],
    ["https://id.r2.cloudflarestorage.com/box/a%20b/c/x.olb", "https://box.s3.oss-cn-hangzhou.aliyuncs.com/a%20b/c/x.olb", "https://s3.us-east-1.amazonaws.com/my.box/a%20b/c/x.olb", "https://notaliyuncs.com/box/a%20b/c/x.olb"])
})

test("填写异地备份：只接受 https 域名，换位置要重填密钥", () => {
  const s3 = { kind: "S3", endpoint: "id.r2.cloudflarestorage.com", bucket: "box", prefix: "/a/", keyId: "K", secret: "S", passphrase: "twelve chars!", confirm: "twelve chars!", enabled: "on" }
  const read = (changes: Record<string, string>, row: OffsiteBackup | null = null) => lib.readOffsiteForm(form({ ...s3, ...changes }), row)
  assert.deepEqual(read({}), { enabled: true, passphrase: "twelve chars!", target: { kind: "S3", secret: "S", config: { endpoint: "https://id.r2.cloudflarestorage.com", region: "auto", bucket: "box", prefix: "a", keyId: "K" } } })
  for (const [changes, problem] of [[{ endpoint: "http://x.example.com" }, /https/], [{ endpoint: "https://10.0.0.1" }, /IP/], [{ endpoint: "https://a.example.com/box" }, /不要包含/], [{ endpoint: "https://u:p@a.example.com" }, /用户名/], [{ bucket: "../x" }, /存储桶/], [{ prefix: "a/../b" }, /目录/], [{ passphrase: "short", confirm: "short" }, /12/], [{ confirm: "other" }, /不一致/], [{ secret: "" }, /Secret/]] as const) assert.throws(() => read(changes), problem)
  const row = { kind: "S3", config: JSON.stringify(read({}).target.config), secret: "S", passphrase: "twelve chars!" } as OffsiteBackup
  assert.equal(read({ secret: "", passphrase: "", confirm: "" }, row).target.secret, "S")
  assert.throws(() => read({ secret: "", endpoint: "https://evil.example.com" }, row), /重新填写/)
})

test("加密上传、核对、清理旧文件，并能用脚本解密", async () => {
  mkdirSync(join(root, "uploads"), { recursive: true }); writeFileSync(join(root, "uploads", "a.pdf"), Buffer.alloc(300000, 7))
  await assert.rejects(lib.runOffsite(), /还没有设置/)
  await lib.saveOffsite({ enabled: true, passphrase: "正确的口令 twelve", target: dav })
  const setting = await db.auditLog.findFirstOrThrow({ where: { model: "OffsiteBackup" } })
  assert.equal(setting.changes.includes("twelve") || setting.changes.includes("pw"), false)
  await db.offsiteUpload.createMany({ data: Array.from({ length: 31 }, (_, i) => ({ place: dav.config.url as string, name: `old-${i}`, uploadedAt: new Date(2026, 0, i + 1) })) })
  await db.offsiteUpload.create({ data: { place: "https://elsewhere.example.com/", name: "kept", uploadedAt: new Date(2020, 0, 1) } })
  files.set("/dav/ledger/old-0", Buffer.from("x")); files.set("/dav/ledger/not-ours", Buffer.from("x"))
  await lib.nightlyBackup()
  const row = (await lib.readOffsite())!, sent = files.get("/dav/ledger/" + row.lastName)!
  assert.deepEqual([row.lastError, Number(row.lastSize), files.has("/dav/ledger/old-0"), files.has("/dav/ledger/not-ours"), await db.offsiteUpload.count({ where: { place: dav.config.url as string } }), await db.offsiteUpload.count()], ["", sent.length, false, true, 30, 31])
  assert.equal(sent.includes("SQLite format 3"), false)
  assert.equal(readdirSync(join(root, "backups")).some(name => name.startsWith(".") || name.endsWith(".olb")), false)
  const open = (input: Buffer, passphrase: string) => spawnSync("node", ["scripts/decrypt-backup.mjs"], { input, env: { ...process.env, BACKUP_PASSPHRASE: passphrase }, maxBuffer: 1 << 28 })
  const good = open(sent, "正确的口令 twelve")
  assert.equal(good.status, 0, String(good.stderr))
  assert.deepEqual(good.stdout, readFileSync(join(root, "backups", row.lastName.replace(/\.olb$/, ""))))
  writeFileSync(join(root, "back.tar.gz"), good.stdout)
  assert.match(String(execFileSync("tar", ["-tzf", join(root, "back.tar.gz")])), /ledger\.db[\s\S]*uploads\/a\.pdf/)
  const damaged = Buffer.from(sent); damaged[5000] ^= 1
  assert.deepEqual([open(sent, "错误的口令 twelve").status, open(damaged, "正确的口令 twelve").status, open(sent.subarray(0, -1), "正确的口令 twelve").status, open(Buffer.from("x".repeat(50)), "a").status], [1, 1, 1, 1])
})

test("上传失败会记录原因并提醒，恢复后清除", async () => {
  const refuse = (status: number, body = "") => { answer = (request, response) => { if (request.method !== "PUT") return false; response.writeHead(status).end(body); return true } }
  refuse(507)
  await assert.rejects(lib.runOffsite(), /空间不足/)
  const row = (await lib.readOffsite())!
  assert.match(lib.offsiteProblem(row), /空间不足/)
  assert.equal(lib.offsiteProblem({ ...row, enabled: false }), "")
  assert.match(lib.offsiteProblem({ ...row, lastError: "", lastAt: new Date(Date.now() - 3 * 86400000) }), /两天/)
  const { runDaily } = await import("../lib/reminders")
  await runDaily("2026-12-27")
  assert.match((await db.notification.findFirstOrThrow({ where: { itemType: "异地备份", channel: "站内" } })).message, /空间不足/)
  await lib.saveOffsite({ enabled: true, passphrase: "正确的口令 twelve", target: dav })
  await assert.rejects(lib.testOffsite(dav), /空间不足/)
  assert.match((await lib.readOffsite())!.lastError, /空间不足/)
  answer = undefined
  await lib.runOffsite()
  assert.deepEqual([(await lib.readOffsite())!.lastError, await db.notification.count({ where: { itemType: "异地备份", read: false } })], ["", 0])
  const s3: Target = { kind: "S3", secret: "S", config: { endpoint: "https://files.example.com", region: "auto", bucket: "box", prefix: "", keyId: "K" } }, body = { data: Buffer.from("x"), size: 1, sha256: "0" }
  refuse(403, "<Error><Code>SignatureDoesNotMatch</Code></Error>")
  await assert.rejects(putFile(s3, "x", body), /密钥不正确/)
  answer = undefined
  assert.equal(await tryTarget(s3), "")
  assert.equal([...files.keys()].some(name => name.includes("test")), false)
  // A missing folder is created once, and a size that does not match is noticed.
  let made = false
  answer = (request, response) => { if (request.method === "MKCOL") { made = true; response.writeHead(201).end(); return true } if (request.method === "PUT" && !made) { response.writeHead(409).end(); return true } return false }
  await putFile(dav, "y", { ...body, data: Buffer.from("x") })
  assert.ok(made && files.has("/dav/ledger/y"))
  answer = (request, response) => { if (request.method !== "HEAD") return false; response.writeHead(200, { "Content-Length": 9 }).end(); return true }
  await assert.rejects(putFile(dav, "z", body), /不一致/)
  answer = undefined
  const options = transport.options; transport.options = { ...options, ca: undefined }
  await assert.rejects(putFile(dav, "x", body), error => targetProblem(error) === "服务的 HTTPS 证书无效")
  transport.options = options
  assert.equal(existsSync(join(root, "ledger.db")), true)
})
