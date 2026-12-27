import PDFDocument from "pdfkit";
import type { Bill, BillLine, Contract } from "@prisma/client";
import { billTotals } from "./bill-terms";
import { contractParagraphs } from "./contract-text";
import { formatMoney } from "./money";

const FONT = process.env.PDF_FONT || "/usr/share/fonts/truetype/wqy/wqy-microhei.ttc";
const ink = "#17202e", muted = "#5b6778", line = "#c5ccd6", MARGIN = 56;
type Doc = InstanceType<typeof PDFDocument>;

/** Lays out an A4 document in a font that covers Chinese and Latin, with page numbers once their count is known. */
function render(title: string, footer: string, draw: (doc: Doc, width: number) => void): Promise<Buffer> {
  return new Promise((done, fail) => {
    const doc = new PDFDocument({ size: "A4", margin: MARGIN, bufferPages: true, info: { Title: title, Creator: "OneLedger", Producer: "OneLedger" } });
    const parts: Buffer[] = [];
    doc.on("data", part => parts.push(part)); doc.on("end", () => done(Buffer.concat(parts))); doc.on("error", fail);
    try {
      doc.registerFont("text", FONT, "WenQuanYiMicroHei"); doc.font("text").fillColor(ink);
      const width = doc.page.width - 2 * MARGIN;
      draw(doc, width);
      const { start, count } = doc.bufferedPageRange();
      for (let page = start; page < start + count; page++) {
        doc.switchToPage(page);
        // Writing below the margin would otherwise start another page.
        doc.page.margins.bottom = 0;
        doc.fontSize(8).fillColor(muted).text(footer, MARGIN, doc.page.height - 36, { width: width - 60, height: 12, ellipsis: true }).text(`${page - start + 1} / ${count}`, MARGIN + width - 60, doc.page.height - 36, { width: 60, align: "right" });
      }
      doc.end();
    } catch (error) { fail(error); }
  });
}
/** Forms send line breaks as \r\n, and the font would draw the \r as a box. */
const plain = <T extends object>(record: T): T => Object.fromEntries(Object.entries(record).map(([key, value]) => [key, typeof value === "string" ? value.replace(/\r\n?/g, "\n") : value])) as T;
const rule = (doc: Doc, width: number, y: number) => doc.moveTo(MARGIN, y).lineTo(MARGIN + width, y).lineWidth(0.7).strokeColor(line).stroke();
const roomFor = (doc: Doc, height: number) => { if (doc.y + height > doc.page.height - MARGIN) doc.addPage(); };

const words = {
  zh: { 账单: "账单", 形式发票: "形式发票", number: "编号", issued: "日期", due: "付款期限", from: "开票方", to: "收票方", id: "注册编号", item: "项目", quantity: "数量", price: "单价", amount: "金额", subtotal: "小计", tax: "税", total: "应付总额", pay: "收款信息", notes: "备注", paid: "已付清", void: "已作废", proforma: "形式发票仅供付款使用，不是税务发票。" },
  en: { 账单: "Invoice", 形式发票: "Proforma Invoice", number: "No.", issued: "Date", due: "Due date", from: "From", to: "Bill to", id: "Registration No.", item: "Description", quantity: "Qty", price: "Unit price", amount: "Amount", subtotal: "Subtotal", tax: "Tax", total: "Total due", pay: "Payment details", notes: "Notes", paid: "Paid", void: "Void", proforma: "This proforma invoice is for payment only and is not a tax invoice." },
};

export function billPdf(saved: Bill & { lines: BillLine[] }) {
  const bill = plain(saved);
  const t = words[bill.language === "en" ? "en" : "zh"], money = (value: bigint) => formatMoney(value, bill.currency), kind = t[bill.type as "账单" | "形式发票"];
  const lines = bill.lines.map(plain).sort((a, b) => a.position - b.position), sum = billTotals(lines, bill.taxRate);
  return render(`${kind} ${bill.number}`, `${bill.ourName} · ${bill.number}`, (doc, width) => {
    const top = doc.y;
    doc.fontSize(22).text(kind, MARGIN, top, { width: width * 0.55 });
    if (bill.status !== "未付") doc.fontSize(12).fillColor(bill.status === "已付" ? "#1a6b45" : "#a5302a").text(bill.status === "已付" ? `${t.paid} ${bill.closedOn}` : t.void);
    const left = doc.y;
    doc.fontSize(10).fillColor(ink);
    let y = top + 4;
    for (const [label, value] of [[t.number, bill.number], [t.issued, bill.issuedOn], [t.due, bill.dueOn]]) if (value) {
      doc.fillColor(muted).text(label!, MARGIN + width * 0.55, y, { width: width * 0.17 }).fillColor(ink).text(value, MARGIN + width * 0.72, y, { width: width * 0.28, align: "right" });
      y = doc.y + 4;
    }
    const party = (label: string, x: number, at: number, name: string, number: string, address: string, contact: string) => {
      const box = { width: width / 2 - 14 };
      doc.fontSize(9).fillColor(muted).text(label, x, at, box).fontSize(11).fillColor(ink).text(name, x, doc.y + 2, box).fontSize(9.5).fillColor(muted);
      for (const value of [number && `${t.id} ${number}`, address, contact]) if (value) doc.text(value, box);
      return doc.y;
    };
    const at = Math.max(left, y) + 18;
    const bottom = Math.max(party(t.from, MARGIN, at, bill.ourName, bill.ourNumber, bill.ourAddress, bill.ourContact), party(t.to, MARGIN + width / 2 + 14, at, bill.otherName, bill.otherNumber, bill.otherAddress, bill.otherContact));
    const columns = [[0, 0.5], [0.5, 0.1], [0.6, 0.19], [0.79, 0.21]].map(([start, share], i) => ({ x: MARGIN + width * start, width: width * share - (i < 3 ? 6 : 0) }));
    const row = (cells: string[], color: string) => {
      doc.fontSize(9.5);
      const height = Math.max(...cells.map((text, i) => doc.heightOfString(text, { width: columns[i].width })));
      roomFor(doc, height + 14);
      const start = doc.y;
      cells.forEach((text, i) => doc.fillColor(color).text(text, columns[i].x, start, { width: columns[i].width, align: i ? "right" : "left" }));
      rule(doc, width, start + height + 6); doc.y = start + height + 13;
    };
    doc.y = bottom + 24;
    row([t.item, t.quantity, t.price, `${t.amount} (${bill.currency})`], muted);
    lines.forEach((l, i) => row([l.description, l.quantity, money(l.unitPrice), money(sum.amounts[i])], ink));
    const totals: [string, bigint, number][] = [...(sum.tax || bill.taxName ? [[t.subtotal, sum.subtotal, 9.5], [`${bill.taxName || t.tax} ${bill.taxRate}%`, sum.tax, 9.5]] as [string, bigint, number][] : []), [t.total, sum.total, 13]];
    for (const [label, value, size] of totals) {
      roomFor(doc, 24); const start = doc.y;
      doc.fontSize(size).fillColor(size > 10 ? ink : muted).text(label, MARGIN + width * 0.4, start, { width: width * 0.28, align: "right" }).fillColor(ink).text(`${money(value)} ${bill.currency}`, MARGIN + width * 0.68, start, { width: width * 0.32, align: "right" });
      doc.y = Math.max(doc.y, start + size) + 5;
    }
    for (const [label, text] of [[t.pay, bill.payTo], [t.notes, bill.notes]]) if (text) {
      roomFor(doc, 60);
      doc.fontSize(9).fillColor(muted).text(label, MARGIN, doc.y + 14, { width }).fontSize(10).fillColor(ink).text(text, MARGIN, doc.y + 3, { width, lineGap: 2.5 });
    }
    if (bill.type === "形式发票") doc.fontSize(8.5).fillColor(muted).text(t.proforma, MARGIN, doc.y + 18, { width });
  });
}

export function contractPdf(saved: Contract) {
  const contract = plain(saved);
  const en = contract.language === "en";
  return render(contract.title, [contract.title, contract.number].filter(Boolean).join(" · "), (doc, width) => {
    for (const { kind, text } of contractParagraphs(contract.body)) {
      if (kind === "title") doc.fontSize(18).text(text, MARGIN, doc.y, { width, align: "center" }).moveDown(0.9);
      else if (kind === "heading") { roomFor(doc, 60); doc.fontSize(12).text(text, MARGIN, doc.y + 8, { width }).moveDown(0.35); }
      else if (kind === "item") { const y = doc.y; doc.fontSize(10.5).text("•", MARGIN + 4, y, { width: 12 }); doc.text(text, MARGIN + 18, y, { width: width - 18, lineGap: 3 }).moveDown(0.3); }
      else if (kind === "text") doc.fontSize(10.5).text(text, MARGIN, doc.y, { width, lineGap: 3 }).moveDown(0.3);
      else {
        roomFor(doc, 170); const top = doc.y + 24, half = width / 2 - 16;
        for (const [i, side, name] of [[0, en ? "Provider" : "甲方", contract.ourName], [1, en ? "Customer" : "乙方", contract.otherName]] as const) {
          const x = MARGIN + i * (width / 2 + 16);
          doc.fontSize(10.5).fillColor(ink).text(`${side}${en ? ": " : "："}${name}`, x, top, { width: half, height: 44, ellipsis: true });
          (en ? ["Signature", "Name and title", "Date"] : ["签字或盖章", "姓名和职务", "日期"]).forEach((label, n) => { const y = top + 70 + n * 34; doc.fontSize(9).fillColor(muted).text(label, x, y, { width: 80 }); doc.moveTo(x + 84, y + 11).lineTo(x + half, y + 11).lineWidth(0.7).strokeColor(line).stroke(); });
        }
        doc.x = MARGIN; doc.y = top + 170; doc.fillColor(ink);
      }
    }
  });
}

export function pdfResponse(file: Buffer, name: string, download: boolean) {
  const encoded = encodeURIComponent(name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-") + ".pdf").replace(/['()*]/g, c => "%" + c.charCodeAt(0).toString(16));
  return new Response(new Uint8Array(file), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `${download ? "attachment" : "inline"}; filename*=UTF-8''${encoded}`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
}
