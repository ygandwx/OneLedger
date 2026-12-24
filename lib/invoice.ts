import { isLedgerDate } from "./expense-date";
import { isCurrency, toMinor } from "./money";

export const INVOICE_CATEGORY = "发票收据";
export class InvoiceInputError extends Error {}

export type InvoiceDetails = {
  invoiceNumber: string | null; invoiceDate: string | null; taxAmount: bigint | null;
  taxCurrency: string | null; sellerName: string | null; buyerName: string | null;
};

// Every field is optional: overseas invoices and receipts often lack some of them.
export function readInvoice(form: FormData, category: string): InvoiceDetails {
  const field = (key: string) => category === INVOICE_CATEGORY ? String(form.get(key) ?? "").trim() || null : null;
  const invoiceNumber = field("invoiceNumber"), invoiceDate = field("invoiceDate"), tax = field("taxAmount");
  const sellerName = field("sellerName"), buyerName = field("buyerName");
  if (invoiceNumber && invoiceNumber.length > 64) throw new InvoiceInputError("发票号码最多 64 个字符。");
  if (invoiceDate && !isLedgerDate(invoiceDate)) throw new InvoiceInputError("开票日期无效。");
  if ([sellerName, buyerName].some(name => name && name.length > 200)) throw new InvoiceInputError("销售方和购买方名称最多 200 个字符。");
  let taxAmount: bigint | null = null, taxCurrency: string | null = null;
  if (tax) {
    taxCurrency = field("taxCurrency");
    if (!taxCurrency || !isCurrency(taxCurrency)) throw new InvoiceInputError("请选择税额币种。");
    // Red-letter invoices carry a negative tax amount.
    try { taxAmount = toMinor(tax, taxCurrency); }
    catch (error) { throw new InvoiceInputError("税额无效：" + (error instanceof Error ? error.message : "请重新填写") + "。"); }
  }
  return { invoiceNumber, invoiceDate, taxAmount, taxCurrency, sellerName, buyerName };
}
