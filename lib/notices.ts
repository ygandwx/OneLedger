import type { Prisma } from "@prisma/client";

/** Once something is dealt with, its unread notices no longer ask for attention. */
export function settleNotices(tx: Prisma.TransactionClient, itemType: string, itemId: string, dueDate?: string) {
  return tx.notification.updateMany({ where: { itemType, itemId, dueDate, channel: "站内", read: false }, data: { read: true } });
}
