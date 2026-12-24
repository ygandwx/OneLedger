"use client";

import { useState } from "react";
import { FIAT_CURRENCIES } from "@/lib/money";
import { INVOICE_CATEGORY } from "@/lib/invoice";

export type InvoiceDraft = {
  invoiceNumber: string; invoiceDate: string; taxAmount: string; taxCurrency: string; sellerName: string; buyerName: string;
};

export function InvoiceFields({ categories, initialCategory, initial }: { categories: string[]; initialCategory: string; initial: InvoiceDraft }) {
  const [category, setCategory] = useState(initialCategory);
  const shown = category === INVOICE_CATEGORY;
  const recorded = Boolean(initial.invoiceNumber || initial.invoiceDate || initial.taxAmount || initial.sellerName || initial.buyerName);
  return <>
    <label>分类<select name="category" value={category} onChange={e => setCategory(e.target.value)}>{categories.map(c => <option key={c}>{c}</option>)}</select>
      {!shown && recorded && <small role="status">保存后会清空这份文件的发票信息。</small>}</label>
    <fieldset disabled={!shown} hidden={!shown} style={{ gridColumn: "1 / -1" }}><legend>发票信息（选填）</legend><div className="grid">
      <label>发票号码<input name="invoiceNumber" maxLength={64} defaultValue={initial.invoiceNumber}/></label>
      <label>开票日期<input type="date" name="invoiceDate" defaultValue={initial.invoiceDate}/></label>
      <label>税额<input name="taxAmount" inputMode="decimal" pattern="-?[0-9]+(\.[0-9]{1,2})?" title="请输入数字，最多两位小数，红字发票可填负数" defaultValue={initial.taxAmount}/></label>
      <label>税额币种<select name="taxCurrency" defaultValue={initial.taxCurrency}>{FIAT_CURRENCIES.map(c => <option key={c}>{c}</option>)}</select></label>
      <label>销售方<input name="sellerName" maxLength={200} defaultValue={initial.sellerName}/></label>
      <label>购买方<input name="buyerName" maxLength={200} defaultValue={initial.buyerName}/></label>
    </div></fieldset>
  </>;
}
