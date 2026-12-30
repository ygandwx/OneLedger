import { after, before, test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { PrismaClient } from "@prisma/client"
import { TOTP } from "otpauth"

const root = mkdtempSync(join(tmpdir(), "oneledger-totp-"))
process.env.DATABASE_URL = "file:" + join(root, "ledger.db")
let db: PrismaClient, lib: typeof import("../lib/totp-change")
const OLD = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP", PASSWORD = "invented-password"
const code = (secret: string, periods = 0) => new TOTP({ secret, digits: 6, period: 30 }).generate({ timestamp: Date.now() + periods * 30000 })
const wrong = (secret: string) => ["000000", "111111", "222222", "333333"].find(c => ![-2, -1, 0, 1, 2].some(p => code(secret, p) === c))!

before(async () => {
  writeFileSync(join(root, "ledger.db"), "")
  execFileSync("npx", ["prisma", "migrate", "deploy"], { env: process.env, stdio: "pipe" })
  ;({ db } = await import("../lib/db")); lib = await import("../lib/totp-change")
  const { hashPassword } = await import("../lib/auth"), expiresAt = new Date(Date.now() + 86400000)
  await db.user.create({ data: { id: 1, username: "u", passwordHash: await hashPassword(PASSWORD), totpSecret: OLD, sessions: { create: [{ id: "here", expiresAt }, { id: "there", expiresAt }] } } })
})
after(async () => { await db.$disconnect(); rmSync(root, { recursive: true, force: true }) })

test("更换验证器要先核对密码和现有验证码，新码验证通过前旧密钥一直有效", async () => {
  const user = () => db.user.findUniqueOrThrow({ where: { id: 1 } })
  assert.equal(await lib.beginTotpChange(1, "here", "another-password", code(OLD)), "invalid")
  assert.equal(await lib.beginTotpChange(1, "here", PASSWORD, wrong(OLD)), "invalid")
  assert.equal(await lib.confirmTotpChange(1, "here", code(OLD)), "expired")
  const used = code(OLD)
  assert.equal(await lib.beginTotpChange(1, "here", PASSWORD, used), "scan")
  assert.equal(await lib.beginTotpChange(1, "here", PASSWORD, used), "used")
  const next = (await lib.pendingTotp("here"))!
  assert.match(next, /^[A-Z2-7]{32}$/); assert.notEqual(next, OLD)
  // Only the session that asked for it sees the new key.
  assert.equal(await lib.pendingTotp("there"), null)
  assert.equal(await lib.confirmTotpChange(1, "there", code(next)), "expired")
  assert.equal(await lib.confirmTotpChange(1, "here", wrong(next)), "code")
  assert.equal((await user()).totpSecret, OLD)
  // Too late, it is worth nothing.
  await db.session.update({ where: { id: "here" }, data: { pendingUntil: new Date(Date.now() - 1000) } })
  assert.equal(await lib.confirmTotpChange(1, "here", code(next)), "expired")
  await db.session.update({ where: { id: "here" }, data: { pendingUntil: new Date(Date.now() + 60000) } })
  assert.equal(await lib.confirmTotpChange(1, "here", code(next)), "changed")
  assert.equal((await user()).totpSecret, next)
  assert.deepEqual((await db.session.findMany()).map(s => [s.id, s.pendingTotp]), [["here", null]])
  // The code that confirmed it cannot be used to sign in.
  const { verifyStep } = await import("../lib/auth"); assert.ok(verifyStep(next, code(next))! >= (await user()).lastTotpStep)
  await db.user.update({ where: { id: 1 }, data: { lastTotpStep: 0 } })
  assert.equal(await lib.beginTotpChange(1, "here", PASSWORD, code(next)), "scan")
  await lib.cancelTotpChange("here"); assert.equal(await lib.pendingTotp("here"), null); assert.equal((await user()).totpSecret, next)
})
