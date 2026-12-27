import { MoneyDecimal } from "./money";

export const BILL_TYPES = ["账单", "形式发票"] as const;
export const LANGUAGES = [["zh", "中文"], ["en", "英文"]] as const;
/** Stands where the number of an account is not known, for writing it in. */
export const TO_FILL_IN = "________";
export type BillLineInput = { description: string; quantity: string; unitPrice: bigint };

/** Each line is rounded to the currency's smallest unit, then the tax on their sum. */
export function billTotals(lines: Pick<BillLineInput, "quantity" | "unitPrice">[], taxRate: string) {
  const round = (value: InstanceType<typeof MoneyDecimal>) => BigInt(value.toFixed(0));
  const amounts = lines.map(line => round(new MoneyDecimal(line.unitPrice.toString()).mul(line.quantity)));
  const subtotal = amounts.reduce((sum, amount) => sum + amount, 0n);
  const tax = round(new MoneyDecimal(subtotal.toString()).mul(taxRate || "0").div(100));
  if (subtotal + tax > 9223372036854775807n) throw new Error("金额超出范围");
  return { amounts, subtotal, tax, total: subtotal + tax };
}
export const billState = (bill: { status: string; dueOn: string | null }, today: string) => bill.status === "未付" && bill.dueOn && bill.dueOn < today ? "已逾期" : bill.status;
