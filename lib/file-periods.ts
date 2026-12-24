import type { FilePeriod, Prisma, StoredFile } from "@prisma/client";
import { validDate } from "@/lib/calendar";
import { InvalidRecord } from "@/lib/invalid-record";
import { settleNotices } from "@/lib/notices";
import { cancelItem } from "@/lib/recurring-lifecycle";

type Tx = Prisma.TransactionClient;
type Document = Pick<StoredFile, "id" | "startsOn" | "expiresOn" | "currentFileId"> & { periods: FilePeriod[] };
export type Period = { number: number; startsOn: string | null; expiresOn: string | null; fileId: string; inherited: boolean; current: boolean };

/** All periods of a document, newest first, each with the file that applied to it. */
export function documentPeriods(document: Document): Period[] {
  const earlier = [...document.periods].sort((a, b) => a.number - b.number);
  let fileId = document.id;
  return [...earlier.map(p => ({ ...p, current: false })),
    { number: (earlier.at(-1)?.number ?? 0) + 1, startsOn: document.startsOn, expiresOn: document.expiresOn, attachmentId: document.currentFileId, current: true }]
    .map((p, index) => {
      fileId = p.attachmentId ?? fileId;
      return { number: p.number, startsOn: p.startsOn, expiresOn: p.expiresOn, current: p.current, fileId, inherited: index > 0 && !p.attachmentId };
    }).reverse();
}

export function checkRenewal(document: StoredFile | null, renewal: { startsOn: string; expiresOn: string; prior: string }) {
  if (!document || document.renewalOfId) throw new InvalidRecord("找不到这份文件");
  if (document.archived || document.status !== "有效") throw new InvalidRecord("已归档或已终止的文件不能续期，请先恢复");
  if (!document.expiresOn) throw new InvalidRecord("请先在“编辑信息”里填写当前到期日，再办理续期");
  if (document.expiresOn !== renewal.prior) throw new InvalidRecord("这份文件的到期日已更新，请核对后再续期");
  if (!validDate(renewal.expiresOn) || renewal.expiresOn <= document.expiresOn) throw new InvalidRecord("新到期日须晚于当前到期日 " + document.expiresOn);
  if (renewal.startsOn && (!validDate(renewal.startsOn) || renewal.startsOn > renewal.expiresOn)) throw new InvalidRecord("新一期的开始日无效，或晚于到期日");
  return document as StoredFile & { expiresOn: string };
}

/** Files the current period away and starts the next one. `attachmentId` is the newly uploaded file, if any. */
export async function startNextPeriod(tx: Tx, document: StoredFile & { expiresOn: string }, next: { startsOn: string; expiresOn: string; attachmentId: string | null }, today: string) {
  const last = await tx.filePeriod.findFirst({ where: { fileId: document.id }, orderBy: { number: "desc" } });
  const moved = await tx.storedFile.updateMany({ where: { id: document.id, status: "有效", archived: false, expiresOn: document.expiresOn },
    data: { startsOn: next.startsOn || null, expiresOn: next.expiresOn, currentFileId: next.attachmentId } });
  if (!moved.count) throw new InvalidRecord("这份文件刚刚更新过，请刷新核对");
  await tx.filePeriod.create({ data: { fileId: document.id, number: (last?.number ?? 0) + 1, startsOn: document.startsOn, expiresOn: document.expiresOn,
    attachmentId: document.currentFileId, renewedOn: today } });
  await settleNotices(tx, "文件到期", document.id);
}

export async function endDocument(tx: Tx, id: string, end: { on: string; reason: string; cancelRecurring: boolean }, today: string) {
  if (!validDate(end.on)) throw new InvalidRecord("终止日期无效");
  if (end.on > today) throw new InvalidRecord("终止日期不能晚于今天");
  const document = await tx.storedFile.findUnique({ where: { id }, include: { recurring: true } });
  if (!document || document.renewalOfId || document.status !== "有效") throw new InvalidRecord("这份文件已终止，请刷新核对");
  await tx.storedFile.update({ where: { id }, data: { status: "已终止", endedOn: end.on, endReason: end.reason } });
  await settleNotices(tx, "文件到期", id);
  if (end.cancelRecurring && document.recurring && ["有效", "暂停"].includes(document.recurring.status))
    return cancelItem(tx, document.recurring.id, { on: end.on, reason: "“" + document.title + "”已终止", serviceUntil: "" }, today);
  return 0;
}

export async function reopenDocument(tx: Tx, id: string) {
  await tx.storedFile.updateMany({ where: { id, status: "已终止" }, data: { status: "有效", endedOn: null, endReason: "" } });
}
