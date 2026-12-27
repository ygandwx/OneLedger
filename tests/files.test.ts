import { after, before, test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { InvoiceInputError, readInvoice } from "../lib/invoice"

const root = mkdtempSync(join(tmpdir(), "oneledger-files-"))
process.env.DATA_DIR = root
process.env.DATABASE_URL = "file:" + join(root, "ledger.db")

function formOf(values: Record<string, string>) {
  const form = new FormData()
  for (const [key, value] of Object.entries(values)) form.set(key, value)
  return form
}
async function modules() {
  const [{ db }, files, { backupDatabase }] = await Promise.all([import("../lib/db"), import("../lib/files"), import("../lib/backup")])
  return { db, backupDatabase, ...files }
}

before(async () => {
  writeFileSync(join(root, "ledger.db"), "")
  execFileSync("npx", ["prisma", "migrate", "deploy"], { env: process.env, stdio: "pipe" })
  const { db } = await modules()
  await db.entity.create({ data: { id: "co", type: "公司", name: "测试公司" } })
})
after(async () => {
  await (await modules()).db.$disconnect()
  rmSync(root, { recursive: true, force: true })
})

async function upload(title: string, extra: Record<string, string> = {}) {
  const { storeUpload } = await modules()
  const form = formOf({ title, entityId: "co", category: "发票收据", ...extra })
  form.set("file", new File(["%PDF-1.4 test"], title + ".pdf"))
  return storeUpload(form)
}

test("发票信息均为选填，税额按币种换算为最小单位，红字发票可为负", () => {
  const empty = readInvoice(formOf({ taxCurrency: "CNY" }), "发票收据")
  assert.deepEqual(Object.values(empty), [null, null, null, null, null, null])
  const red = readInvoice(formOf({ invoiceNumber: " 26112000000012345678 ", taxAmount: "-13.05", taxCurrency: "CNY" }), "发票收据")
  assert.equal(red.invoiceNumber, "26112000000012345678")
  assert.equal(red.taxAmount, -1305n)
  assert.equal(readInvoice(formOf({ taxAmount: "100", taxCurrency: "JPY" }), "发票收据").taxAmount, 100n)
})

test("无效的发票信息会被拒绝，非发票分类不保存发票信息", () => {
  const invalid: Record<string, string>[] = [{ invoiceDate: "2026-02-30" }, { taxAmount: "1.234", taxCurrency: "CNY" }, { taxAmount: "1", taxCurrency: "XXX" },
    { taxAmount: "1" }, { invoiceNumber: "1".repeat(65) }, { sellerName: "名".repeat(201) }]
  for (const bad of invalid) assert.throws(() => readInvoice(formOf(bad), "发票收据"), InvoiceInputError)
  assert.equal(readInvoice(formOf({ invoiceNumber: "123", taxAmount: "bad" }), "合同").invoiceNumber, null)
})

test("只有已归档的附件能永久删除，记录与原件一并清除，其他附件不受影响", async () => {
  const { db, deleteArchivedFile, uploadDirectory } = await modules()
  const file = await upload("待删", { invoiceNumber: "A-1", taxAmount: "6", taxCurrency: "CNY" })
  const other = await upload("保留")
  assert.equal(file.taxAmount, 600n)
  assert.equal(await deleteArchivedFile(file.id), "refused")
  assert.ok(existsSync(join(uploadDirectory(), file.path)))
  await db.storedFile.update({ where: { id: file.id }, data: { archived: true } })
  assert.equal(await deleteArchivedFile(file.id), "deleted")
  assert.equal(await db.storedFile.count({ where: { id: file.id } }), 0)
  assert.ok(!existsSync(join(uploadDirectory(), file.path)))
  assert.ok(existsSync(join(uploadDirectory(), other.path)))
  assert.equal(await deleteArchivedFile(file.id), "refused")
})

test("备份期间的删除会等备份完成，备份内仍有该文件", async () => {
  const { db, backupDatabase, deleteArchivedFile } = await modules()
  const file = await upload("备份中")
  await db.storedFile.update({ where: { id: file.id }, data: { archived: true } })
  const backups = join(root, "backups")
  // The database copy appears once the backup holds the lock; a fixed delay loses that race on a busy machine.
  const started = () => existsSync(backups) && readdirSync(backups).some(name => name.startsWith(".building-") && existsSync(join(backups, name, "ledger.db")))
  let finished = false
  const backup = backupDatabase().finally(() => { finished = true })
  while (!started() && !finished) await new Promise(r => setImmediate(r))
  assert.ok(!finished, "备份应仍在进行")
  const [archive, result] = await Promise.all([backup, deleteArchivedFile(file.id)])
  assert.equal(result, "deleted")
  assert.ok(!readdirSync(join(root, "uploads")).includes(file.path))
  const list = execFileSync("tar", ["-tzf", join(backups, archive)]).toString()
  assert.ok(list.includes("uploads/" + file.path))
})
