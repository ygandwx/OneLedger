import { randomUUID } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { db } from "@/lib/db";
import { isLedgerDate, ledgerToday } from "@/lib/expense-date";
import { INVOICE_CATEGORY, InvoiceInputError, readInvoice } from "@/lib/invoice";
import { checkRenewal, startNextPeriod } from "@/lib/file-periods";
import { InvalidRecord } from "@/lib/invalid-record";
import { fileOwner, filesToEntry, targetText } from "@/lib/term-files";
import { inLedger, readTarget, targetFacts } from "@/lib/terms";
import { withUploadsLock } from "@/lib/uploads-lock";

export const LOA_CATEGORY = "LOA 授权书";
export const FILE_CATEGORIES = ["营业执照", "章程", "年报", "合同", LOA_CATEGORY, INVOICE_CATEGORY, "其他"];
export const MAX_FILE = 25 * 1024 * 1024;
const root = () => resolve(process.env.DATA_DIR || "/data");
export const uploadDirectory = () => join(root(), "uploads");

export class FileInputError extends InvalidRecord {}
const field = (form: FormData, key: string) => String(form.get(key) ?? "").trim();
export async function fileMetadata(form: FormData, currentEntityId?: string) {
  const entityId = field(form, "entityId"), category = field(form, "category"), title = field(form, "title");
  const expenseId = field(form, "expenseId") || null, recurringId = field(form, "recurringId") || null;
  const expiresOn = field(form, "expiresOn") || null;
  if (!title || title.length > 200 || !FILE_CATEGORIES.includes(category)) throw new FileInputError("请填写标题并选择有效的分类。");
  if (expiresOn && !isLedgerDate(expiresOn)) throw new FileInputError("文件到期日无效。");
  const startsOn = field(form, "startsOn") || null;
  if (startsOn && (!isLedgerDate(startsOn) || (expiresOn && startsOn > expiresOn))) throw new FileInputError("文件开始日无效，或晚于到期日。");
  const days = (field(form, "reminderDays") || "30,7,1").split(/[,，\s]+/).filter(Boolean);
  if (days.some(day => !/^\d{1,3}$/.test(day) || Number(day) > 365)) throw new FileInputError("提醒天数须为 0 至 365 的整数，用逗号分隔。");
  const reminderDays = [...new Set(days.map(Number))].sort((a, b) => b - a).join(",");
  const contractId = field(form, "contractId");
  if (contractId && !await db.contract.count({ where: { id: contractId, entityId } })) throw new FileInputError("合同与文件所属主体不匹配。");
  const resourceId = field(form, "resourceId");
  if (resourceId && !await db.resource.count({ where: { id: resourceId, entityId } })) throw new FileInputError("资源与文件所属主体不匹配。");
  if (expenseId && recurringId) throw new FileInputError("一份文件可关联一笔收支或一个周期事项。");
  const entity = await db.entity.findUnique({ where: {id: entityId} });
  if (!entity || (entity.archived && entityId !== currentEntityId)) throw new FileInputError("请选择有效的所属主体。");
  if (expenseId) {
    const expense = await db.expense.findFirst({ where: {id: expenseId, deleted: false, OR: [{ownerId:entityId},{payerId:entityId}]} });
    if (!expense) throw new FileInputError("文件主体须为关联收支的收付款或归属主体。");
  }
  if (recurringId && !await db.recurringItem.count({ where: {id:recurringId, entityId} })) throw new FileInputError("周期事项与文件所属主体不匹配。");
  let invoice;
  try { invoice = readInvoice(form, category); }
  catch (error) { throw error instanceof InvoiceInputError ? new FileInputError(error.message) : error; }
  return {entityId, category, title, startsOn, expiresOn, reminderDays, expenseId, recurringId, ...(contractId && {contractId}), ...(resourceId && {resourceId}), ...invoice};
}
function detectType(b: Buffer) {
  if (b.subarray(0,5).toString("ascii") === "%PDF-") return "application/pdf";
  if (b.subarray(0,8).toString("hex") === "89504e470d0a1a0a") return "image/png";
  if (b.subarray(0,3).toString("hex") === "ffd8ff") return "image/jpeg";
  if (["GIF87a", "GIF89a"].includes(b.subarray(0,6).toString("ascii"))) return "image/gif";
  if (b.subarray(0,4).toString("ascii") === "RIFF" && b.subarray(8,12).toString("ascii") === "WEBP") return "image/webp";
  if (b.subarray(4,8).toString("ascii") === "ftyp" && ["avif","avis"].includes(b.subarray(8,12).toString("ascii"))) return "image/avif";
  if (b.subarray(0,2).toString("ascii") === "BM") return "image/bmp";
  const prefix = b.subarray(0, 4096).toString("utf8").trimStart();
  if (/^(?:<\?xml[^>]*\?>\s*)?<svg(?:\s|>)/i.test(prefix)) return "image/svg+xml";
  return "application/octet-stream";
}
type StoredOriginal = { path: string; originalName: string; size: number; mimeType: string };
function uploadedFile(form: FormData) {
  const file = form.get("file");
  if (!(file instanceof File) || !file.name || file.size < 1 || file.size > MAX_FILE) throw new FileInputError("请选择 1 字节至 25 MB 的文件。");
  return file;
}
/** Writes the original first, then runs `record`; if that fails the original is taken away again. */
async function keepOriginal<T>(file: File, record: (stored: StoredOriginal) => Promise<T>) {
  const filename = randomUUID();
  await mkdir(uploadDirectory(), { recursive: true, mode: 0o700 });
  const temp = join(root(), ".upload-" + filename);
  const destination = join(uploadDirectory(), filename);
  const bytes = Buffer.from(await file.arrayBuffer());
  try {
    await writeFile(temp, bytes, { flag: "wx", mode: 0o600 });
    await rename(temp, destination);
    return await record({ path: filename, originalName: basename(file.name.replaceAll("\\","/")).replace(/[\u0000-\u001f\u007f]/g,"").slice(0,255) || "附件", size: file.size, mimeType: detectType(bytes) });
  } catch (error) {
    await Promise.all([rm(temp,{force:true}), rm(destination,{force:true})]);
    throw error;
  }
}
export async function storeUpload(form: FormData) {
  const file = uploadedFile(form);
  if (!field(form, "title")) form.set("title", basename(file.name.replaceAll("\\","/")).replace(/(.)\.[^.]*$/, "$1").slice(0, 200));
  const term = field(form, "term");
  if (term) return storeAhead(form, file, term);
  const metadata = await fileMetadata(form);
  return keepOriginal(file, stored => db.storedFile.create({data: { ...metadata, ...stored }}));
}
/** A bill often comes before the payment, so a period or fee takes files of its own. An entry that already pays it gets them at once. */
async function storeAhead(form: FormData, file: File, term: string) {
  const target = readTarget(term), facts = target && await targetFacts(db, target);
  if (!target || !facts) throw new FileInputError("找不到这一期或这项费用，请刷新核对。");
  form.set("entityId", facts.entityId);
  for (const key of ["expenseId", "recurringId", "contractId", "resourceId"]) form.delete(key);
  const metadata = await fileMetadata(form, facts.entityId);
  return keepOriginal(file, stored => db.$transaction(async tx => {
    const saved = await tx.storedFile.create({ data: { ...metadata, ...stored, ...await fileOwner(tx, target), term: targetText(target) } });
    const paid = await tx.termPayment.findFirst({ where: { ...target, ...inLedger }, orderBy: { createdAt: "asc" } });
    const expenseId = paid?.expenseId ?? ("recurringId" in target ? (await tx.expense.findFirst({ where: { recurringId: target.recurringId, occurrenceDate: target.due, ...inLedger.expense } }))?.id : undefined);
    if (expenseId) await filesToEntry(tx, target, expenseId);
    return expenseId ? { ...saved, expenseId } : saved;
  }));
}
/** Starts the next period of a document. A new file is optional, since many contracts renew by themselves. */
export async function renewFile(id: string, form: FormData) {
  const renewal = { startsOn: field(form, "startsOn"), expiresOn: field(form, "expiresOn"), prior: field(form, "prior") };
  const document = checkRenewal(await db.storedFile.findUnique({ where: { id } }), renewal);
  const chosen = form.get("file");
  const next = (stored?: StoredOriginal) => db.$transaction(async tx => {
    const attachment = stored && await tx.storedFile.create({ data: { ...stored, entityId: document.entityId, category: document.category, title: document.title, renewalOfId: id } });
    await startNextPeriod(tx, document, { ...renewal, attachmentId: attachment?.id ?? null }, ledgerToday());
  });
  if (chosen instanceof File && chosen.name) await keepOriginal(uploadedFile(form), next); else await next();
}
async function removeOriginals(paths: string[]): Promise<"deleted" | "leftover"> {
  let result: "deleted" | "leftover" = "deleted";
  for (const path of paths) {
    try { await rm(join(uploadDirectory(), basename(path)), {force:true}); }
    catch (error) {
      console.error("附件原件清除失败", path, error instanceof Error ? error.message : "未知错误");
      result = "leftover";
    }
  }
  return result;
}
/** Takes back a renewal entered by mistake, along with the file uploaded for it. */
export async function undoRenewal(id: string, prior: string): Promise<"deleted" | "refused" | "leftover"> {
  return withUploadsLock(async () => {
    const paths = await db.$transaction(async tx => {
      const document = await tx.storedFile.findUnique({ where: { id }, include: { periods: { orderBy: { number: "desc" }, take: 1 } } });
      const last = document?.periods[0];
      if (!last || document.expiresOn !== prior || document.status !== "有效" || document.archived) return null;
      await tx.storedFile.update({ where: { id }, data: { startsOn: last.startsOn, expiresOn: last.expiresOn, currentFileId: last.attachmentId } });
      await tx.filePeriod.delete({ where: { id: last.id } });
      return document.currentFileId ? [(await tx.storedFile.delete({ where: { id: document.currentFileId } })).path] : [];
    });
    return paths ? removeOriginals(paths) : "refused";
  });
}
// Only archived files can go, together with the files of their renewals. The rows are removed first, so a failure never leaves a record without its original.
export async function deleteArchivedFile(id: string): Promise<"deleted" | "refused" | "leftover"> {
  return withUploadsLock(async () => {
    const paths = await db.$transaction(async tx => {
      const file = await tx.storedFile.findFirst({where:{id, archived:true}, include:{renewals:true}});
      if (!file) return null;
      await tx.storedFile.deleteMany({where:{renewalOfId:id}});
      await tx.storedFile.delete({where:{id}});
      return [file, ...file.renewals].map(f=>f.path);
    });
    return paths ? removeOriginals(paths) : "refused";
  });
}
