import { isLedgerDate } from "./expense-date";
import { type Currency, toMinor } from "./money";

export const COLUMN_NAMES = { date: "日期", amount: "金额（一列，含正负号或配合收支列）", out: "支出金额", in: "收入金额", direction: "收支方向", currency: "币种", counterparty: "对方名称", description: "说明或摘要", order: "流水号或订单号", method: "付款方式", status: "交易状态" } as const;
export type Column = keyof typeof COLUMN_NAMES;
export type Settings = { header: number; columns: Partial<Record<Column, number>>; dateOrder: "" | "dmy" | "mdy"; currency: string };

// Earlier names win when a file has several that fit.
const SYNONYMS: Record<Column, string[]> = {
  date: ["交易时间", "交易日期", "付款时间", "交易创建时间", "记账日期", "入账日期", "日期", "时间", "completeddate", "transactiondate", "finishedon", "createdon", "date", "bookingdate", "postingdate", "valuedate", "starteddate", "createdat", "time"],
  out: ["支出", "支出金额", "借方金额", "借方发生额", "借方", "付款金额", "转出金额", "moneyout", "paidout", "debit", "debitamount", "withdrawal", "withdrawals"],
  in: ["收入", "收入金额", "存入", "存入金额", "贷方金额", "贷方发生额", "贷方", "收款金额", "转入金额", "moneyin", "paidin", "credit", "creditamount", "deposit", "deposits"],
  amount: ["金额", "交易金额", "发生额", "入账金额", "net", "amount", "transactionamount", "billingamount", "sourceamount", "gross"],
  direction: ["收/支", "收支", "收支类型", "收支方向", "收付标志", "借贷标志", "借贷", "借贷方向", "direction", "dr/cr", "cr/dr", "debit/credit", "credit/debit"],
  currency: ["币种", "货币", "交易币种", "币别", "currency", "sourcecurrency", "accountcurrency"],
  counterparty: ["交易对方", "对方户名", "对方名称", "对方账户名称", "对方单位", "收款人", "对手信息", "商户名称", "payeename", "targetname", "name", "merchant", "counterparty", "payee", "beneficiary"],
  description: ["商品说明", "商品", "商品名称", "交易摘要", "摘要", "用途", "附言", "交易备注", "备注", "交易说明", "交易类型", "description", "details", "narrative", "memo", "particulars", "reference", "type"],
  order: ["交易订单号", "交易单号", "交易号", "交易流水号", "流水号", "凭证号", "核心流水号", "transactionid", "transferwiseid", "referencenumber", "transactionreference", "id"],
  method: ["收/付款方式", "支付方式", "付款方式"],
  status: ["交易状态", "当前状态", "状态", "status", "state"],
};
export const headerText = (text: string) => text.toLowerCase().replace(/[（(][^）)]*[）)]/g, "").replace(/[\s_:：]+/g, "").replace(/^人民币/, "");

/** Finds the row with the column titles and what each column holds. Files open with a few lines about the account. */
export function detectColumns(table: string[][]): Settings {
  let best: Settings = { header: 0, columns: {}, dateOrder: "", currency: "" }, score = 0;
  table.slice(0, 60).forEach((cells, header) => {
    const names = cells.map(headerText), columns: Settings["columns"] = {}, used = new Set<number>();
    for (const key of Object.keys(SYNONYMS) as Column[]) {
      const at = SYNONYMS[key].map(s => names.findIndex((n, i) => n === s && !used.has(i))).find(i => i >= 0);
      if (at !== undefined) { columns[key] = at; used.add(at); }
    }
    if (columns.in !== undefined && columns.out !== undefined) delete columns.amount;
    else if (columns.amount !== undefined) { delete columns.in; delete columns.out; }
    const found = Object.keys(columns).length;
    if (columnsProblem(columns) === "" && found > score) { best = { ...best, header, columns }; score = found; }
  });
  return best;
}
export function columnsProblem(columns: Settings["columns"]) {
  if (columns.date === undefined) return "请选择日期所在的列";
  return columns.amount === undefined && columns.in === undefined && columns.out === undefined ? "请选择金额所在的列" : "";
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
export function readDay(text: string, order: Settings["dateOrder"]): string {
  const day = (y: number, m: number, d: number) => { const date = `${y < 100 ? 2000 + y : y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`; return isLedgerDate(date) ? date : ""; };
  let m = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/.exec(text) ?? /^(\d{4})(\d{2})(\d{2})(?!\d)/.exec(text) ?? /^(\d{4})(\d{2})(\d{2})\d{6}$/.exec(text);
  if (m) return day(+m[1], +m[2], +m[3]);
  if ((m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?!\d)/.exec(text))) return order === "mdy" ? day(+m[3], +m[1], +m[2]) : day(+m[3], +m[2], +m[1]);
  if ((m = /^(\d{1,2})[-\s]([a-z]{3})[a-z]*[-\s,]+(\d{4}|\d{2})(?!\d)/i.exec(text))) return day(+m[3], MONTHS.indexOf(m[2].toLowerCase()) + 1, +m[1]);
  if ((m = /^([a-z]{3})[a-z]*\.?\s(\d{1,2}),?\s(\d{4})/i.exec(text))) return day(+m[3], MONTHS.indexOf(m[1].toLowerCase()) + 1, +m[2]);
  // Excel counts days from 1900.
  if (/^\d{5}(\.\d+)?$/.test(text)) return new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(text)) * 864e5).toISOString().slice(0, 10);
  return "";
}
/** 03/04/2026 can be read two ways. A number above 12 anywhere in the column settles it. */
export function dateOrderOf(days: string[]): { order: Settings["dateOrder"]; unsure: boolean } {
  const parts = days.map(d => /^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}/.exec(d)).filter(m => m !== null);
  if (parts.some(m => +m[1] > 12)) return { order: "dmy", unsure: false };
  if (parts.some(m => +m[2] > 12)) return { order: "mdy", unsure: false };
  return { order: "", unsure: parts.length > 0 };
}

const CURRENCY_NAMES: [RegExp, Currency][] = [[/^(CNY|RMB|CNH|人民币.*|156)$/, "CNY"], [/^(USD|US\$|美元|美金)$/, "USD"], [/^(HKD|HK\$|港币|港元)$/, "HKD"], [/^(GBP|£|英镑)$/, "GBP"], [/^(EUR|€|欧元)$/, "EUR"], [/^(SGD|S\$|新加坡元|新元|新币)$/, "SGD"], [/^(JPY|日元|日圆)$/, "JPY"], [/^(AUD|A\$|澳元|澳大利亚元)$/, "AUD"], [/^USDT$/, "USDT"], [/^USDC$/, "USDC"], [/^XMR$/, "XMR"]];
export const readCurrency = (text: string) => CURRENCY_NAMES.find(([pattern]) => pattern.test(text.trim().toUpperCase()))?.[1] ?? "";

/** A signed amount in the currency's smallest unit, or null when the cell holds none. */
export function readAmount(text: string, currency: string): bigint | null {
  let value = text.replace(/[¥￥$€£\s]|[A-Za-z]{2,4}|元/g, "").replace(/[−–]/g, "-");
  if (!/\d/.test(value)) return null;
  const negative = /^\(.*\)$/.test(value) || value.startsWith("-") || value.endsWith("-");
  value = value.replace(/[()+-]/g, "");
  // 1.234,56 is written in much of Europe.
  if (/^\d{1,3}(\.\d{3})*,\d{1,2}$|^\d+,\d{1,2}$/.test(value)) value = value.replaceAll(".", "").replace(",", ".");
  value = value.replaceAll(",", "");
  if (/\.\d*0+$/.test(value)) value = value.replace(/0+$/, "").replace(/\.$/, "");
  try { const amount = toMinor(value.replace(/^\./, "0."), currency); return negative ? -amount : amount; } catch { return null; }
}
function readDirection(text: string): "支出" | "收入" | "不计收支" | "" {
  const value = text.trim().toLowerCase();
  if (/^(支出|支|借|借方|付|付款|转出|out|debit|dr|d)$/.test(value)) return "支出";
  if (/^(收入|收|贷|贷方|收款|转入|in|credit|cr|c)$/.test(value)) return "收入";
  return /不计|^其他$|^\/$|neutral/.test(value) ? "不计收支" : "";
}

export type StatementRow = { position: number; date: string; kind: "支出" | "收入"; amount: bigint; currency: string; counterparty: string; description: string; orderNumber: string; method: string; note: string; state: "待处理" | "已忽略" };
export type Reading = { rows: StatementRow[]; unreadable: number; shortened: number; unsureDates: boolean };

export function readStatement(table: string[][], settings: Settings): Reading {
  const { header, columns } = settings, body = table.slice(header + 1), cell = (row: string[], key: Column) => columns[key] === undefined ? "" : row[columns[key]!] ?? "";
  const dates = dateOrderOf(body.map(row => cell(row, "date"))), order = settings.dateOrder || dates.order;
  const rows: StatementRow[] = [];
  let unreadable = 0, shortened = 0;
  body.forEach((row, index) => {
    const date = readDay(cell(row, "date"), order), named = cell(row, "currency"), currency = named ? readCurrency(named) : settings.currency, unit = currency || "USD";
    const out = readAmount(cell(row, "out"), unit), into = readAmount(cell(row, "in"), unit), single = readAmount(cell(row, "amount"), unit);
    const direction = readDirection(cell(row, "direction")), signed = columns.amount !== undefined ? single : out ? -(out < 0n ? -out : out) : into;
    if (!date || signed === null) {
      // Totals and remarks at the end have no date; a dated row that cannot be read should be known about.
      if (date) unreadable++;
      return;
    }
    const kind = direction === "支出" || direction === "收入" ? direction : signed < 0n ? "支出" : "收入", status = cell(row, "status"), text = [cell(row, "counterparty"), cell(row, "description"), status].join(" ");
    const note = !currency ? `币种 ${named.slice(0, 20)} 不支持` : signed === 0n ? "金额为零" : direction === "不计收支" ? "不计收支" : /关闭|失败|已撤销|退回|cancell?ed|failed|declined|reverted|pending/i.test(status) && !/退款/.test(status) ? status.slice(0, 40) : "";
    // Such a number may stand for several payments, so it says nothing about which one this is.
    const number = cell(row, "order"), lost = /^\d(\.\d+)?E\+\d{2,}$/i.test(number);
    if (lost) shortened++;
    const refund = !note && (/退款|refund/i.test(text)) ? "退款" : "";
    rows.push({ position: header + 1 + index, date, kind, amount: signed < 0n ? -signed : signed, currency: unit, counterparty: cell(row, "counterparty").replace(/^[/-]+$/, "").slice(0, 200),
      description: cell(row, "description").replace(/^[/-]+$/, ""), orderNumber: lost ? "" : number.replace(/^\/$/, "").slice(0, 200), method: cell(row, "method").replace(/^\/$/, "").slice(0, 100), note: note || refund, state: note ? "已忽略" : "待处理" });
  });
  return { rows, unreadable, shortened, unsureDates: dates.unsure && !settings.dateOrder };
}
