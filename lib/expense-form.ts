export const ORDINARY_STATUSES = ["待确认", "已入账", "未扣款"] as const;
export const INVOICE_STATUSES = ["未取得", "已取得", "无需发票"] as const;

export const ENTRY_KINDS = ["支出", "收入"] as const;
export type EntryKind = typeof ENTRY_KINDS[number];
export const entryKind = (value: unknown): EntryKind => value === "收入" ? "收入" : "支出";
/** Statuses offered when entering a record; the third one marks a pending record that never happened. */
export const ENTRY_STATUSES: Record<EntryKind, readonly string[]> = { 支出: ORDINARY_STATUSES, 收入: ["待确认", "已入账", "未到账"] };
export const ENTRY_INVOICE_STATUSES: Record<EntryKind, readonly string[]> = { 支出: INVOICE_STATUSES, 收入: ["未开票", "已开票", "无需发票"] };
/** Income arrives after the platform took its fee; spending costs the fee on top. */
export const entryNet = (entry: { kind?: string; bookedAmount: bigint; fee: bigint }) =>
  entry.kind === "收入" ? entry.bookedAmount - entry.fee : entry.bookedAmount + entry.fee;

export type ExpenseDraft = {
  date: string; websiteId: string; accountId: string; cardId: string; walletId: string; payerId: string; ownerId: string;
  originalAmount: string; originalCurrency: string; bookedAmount: string; bookedCurrency: string; fee: string;
  counterparty: string; orderNumber: string; categoryId: string; status: string; recurringId: string; invoiceStatus: string;
  settled: boolean; rateOverride: string; notes: string;
};

export type Option = { id: string; name: string };
export type ExpenseOptions = {
  websites: (Option & { category: string })[]; entities: (Option & { currency: string; extraCurrencies: string })[]; categories: Option[]; recurring: Option[];
  cards: (Option & { entityId: string; currency: string; extraCurrencies: string; type: string })[];
  accounts: (Option & { websiteId: string; entityId: string; cardId: string; lastCategoryId: string })[];
};
