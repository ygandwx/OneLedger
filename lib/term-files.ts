import type { Prisma } from "@prisma/client";
import type { Target } from "./terms";

type Tx = Prisma.TransactionClient;
export const targetText = (target: Target) => "feeId" in target ? `fee.${target.feeId}` : "recurringId" in target ? `item.${target.recurringId}.${target.due}` : `plan.${target.planId}.${target.due}`;

/** What a file belongs to as long as nothing is entered: the item, or else the contract. */
export async function fileOwner(tx: Tx, target: Target): Promise<{ recurringId: string | null; contractId: string | null }> {
  if ("recurringId" in target) return { recurringId: target.recurringId, contractId: null };
  const found = "feeId" in target ? await tx.contractFee.findUnique({ where: { id: target.feeId }, select: { contractId: true } }) : await tx.billPlan.findUnique({ where: { id: target.planId }, select: { contractId: true } });
  return { recurringId: null, contractId: found?.contractId ?? null };
}
/** Hands the files uploaded ahead for a period or fee to the entry that pays it. They remember where they came from. */
export const filesToEntry = (tx: Tx, target: Target, expenseId: string) =>
  tx.storedFile.updateMany({ where: { term: targetText(target), expenseId: null }, data: { expenseId, recurringId: null, contractId: null } });
/** Takes them back when that entry no longer pays it, or passes them on to another that does. Files uploaded to the entry itself stay there. */
export async function filesFromEntry(tx: Tx, target: Target, expenseId: string) {
  const mine = { term: targetText(target), expenseId };
  if (!await tx.storedFile.count({ where: mine })) return;
  const other = await tx.termPayment.findFirst({ where: { ...target, expenseId: { not: expenseId }, expense: { deleted: false, refundOfId: null } }, orderBy: { createdAt: "asc" } });
  await tx.storedFile.updateMany({ where: mine, data: other ? { expenseId: other.expenseId } : { expenseId: null, ...await fileOwner(tx, target) } });
}
/** The period or fee is gone; its files stay with the contract or in the library. */
export const forgetTerm = (tx: Tx, prefix: string) => tx.storedFile.updateMany({ where: { term: { startsWith: prefix } }, data: { term: null } });

/** The page where the files of a period or fee are shown. */
export function termPage(term: string, contractId: string | null) {
  const [kind, id] = term.split(".");
  return `${kind === "fee" ? "/contracts?open=" + contractId : kind === "plan" ? "/recurring?plan=" + id : "/recurring?open=" + id}&files=${term}#files`;
}
