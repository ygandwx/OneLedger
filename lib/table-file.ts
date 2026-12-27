import { inflateRawSync } from "node:zlib";
import { InvalidRecord } from "./invalid-record";
import { isExampleRow } from "./table-templates";

export const MAX_ROWS = 5000, MAX_TABLE_FILE = 8 * 1024 * 1024;
const MAX_COLUMNS = 60, MAX_PART = 64 * 1024 * 1024;

export function decodeText(bytes: Buffer) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  // Alipay and most mainland banks write GB18030, which hardly ever happens to be valid UTF-8.
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return new TextDecoder("gb18030").decode(bytes); }
}
const clean = (cell: string) => cell.replace(/[\u0000-\u001f\ufeff\u200b\u00a0]+/g, " ").trim().replace(/^[`']/, "").slice(0, 500);

export function readCsv(text: string): string[][] {
  const sample = text.slice(0, 20000), separator = [",", ";", "\t"].map(s => ({ s, n: sample.split(s).length })).sort((a, b) => b.n - a.n)[0].s;
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  const endRow = () => { row.push(clean(cell)); cell = ""; if (row.some(Boolean)) rows.push(row.slice(0, MAX_COLUMNS)); row = []; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
    else if (c === '"' && !cell.trim()) { cell = ""; quoted = true; }
    else if (c === separator) { row.push(clean(cell)); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; endRow(); if (rows.length > MAX_ROWS + 100) break; }
    else cell += c;
  }
  if (cell || row.length) endRow();
  return rows;
}

/** The parts of a zip file whose names are wanted, read from its central directory. */
function unzip(bytes: Buffer, wanted: (name: string) => boolean) {
  const parts = new Map<string, string>(), broken = () => new InvalidRecord("Excel 文件无法读取，请重新导出，或另存为 CSV 再试");
  let end = bytes.length - 22;
  while (end >= 0 && bytes.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw broken();
  try {
    let at = bytes.readUInt32LE(end + 16);
    for (let left = bytes.readUInt16LE(end + 10); left > 0; left--) {
      if (bytes.readUInt32LE(at) !== 0x02014b50) throw broken();
      const flags = bytes.readUInt16LE(at + 8), method = bytes.readUInt16LE(at + 10), size = bytes.readUInt32LE(at + 20), nameLength = bytes.readUInt16LE(at + 28), offset = bytes.readUInt32LE(at + 42);
      const name = bytes.toString("utf8", at + 46, at + 46 + nameLength);
      at += 46 + nameLength + bytes.readUInt16LE(at + 30) + bytes.readUInt16LE(at + 32);
      if (!wanted(name)) continue;
      if (flags & 1) throw new InvalidRecord("文件有密码保护，请先解除密码");
      const start = offset + 30 + bytes.readUInt16LE(offset + 26) + bytes.readUInt16LE(offset + 28), data = bytes.subarray(start, start + size);
      parts.set(name, (method === 0 ? data : inflateRawSync(data, { maxOutputLength: MAX_PART })).toString("utf8"));
    }
  } catch (error) { throw error instanceof InvalidRecord ? error : broken(); }
  return parts;
}
const unescape = (text: string) => text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(amp|lt|gt|quot|apos));/gi, (_, hex, dec, name) => name ? ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" } as Record<string, string>)[name.toLowerCase()] : String.fromCodePoint(Math.min(0x10ffff, hex ? parseInt(hex, 16) : Number(dec))));
/** Text runs only, without the phonetic guides Excel stores beside them. */
const runs = (xml: string) => [...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "").matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(m => unescape(m[1])).join("");

/** `numbers` are the row numbers shown in Excel, since empty rows are left out. `shared` names the cells, as "row:column", whose one value stands for several rows. */
export type Sheet = { name: string; rows: string[][]; numbers: number[]; shared: Set<string> };
/** The sheets of a workbook as text. Dates stay the serial numbers Excel keeps, which the date column reads later.
 * With `fill`, a cell merged over several rows counts for each of them. */
function readSheets(bytes: Buffer, all: boolean, fill: boolean): Sheet[] {
  const parts = unzip(bytes, name => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/.test(name));
  const relations = [...(parts.get("xl/_rels/workbook.xml.rels") ?? "").matchAll(/<Relationship\b[^>]*>/g)].map(m => m[0]);
  const listed = [...(parts.get("xl/workbook.xml") ?? "").matchAll(/<sheet\b[^>]*>/g)].slice(0, all ? 50 : 1).map(([tag]) => {
    const relation = relations.find(r => r.includes(`Id="${/\br:id="([^"]+)"/.exec(tag)?.[1]}"`));
    return { name: unescape(/\bname="([^"]*)"/.exec(tag)?.[1] ?? ""), xml: parts.get("xl/" + /Target="\/?(?:xl\/)?([^"]+)"/.exec(relation ?? "")?.[1]) };
  });
  if (!listed.some(s => s.xml)) listed.splice(0, listed.length, { name: "", xml: parts.get("xl/worksheets/sheet1.xml") });
  if (!listed[0].xml && !all) listed[0].xml = parts.get("xl/worksheets/sheet1.xml");
  if (!listed.some(s => s.xml)) throw new InvalidRecord("Excel 文件里没有找到工作表，请另存为 CSV 再试");
  const strings = [...(parts.get("xl/sharedStrings.xml") ?? "").matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => runs(m[1]));
  return listed.filter(s => s.xml).map(({ name, xml }) => ({ name, ...sheetRows(xml!, strings, fill) }));
}
const columnOf = (letters: string) => [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
function sheetRows(sheet: string, strings: string[], fill: boolean) {
  const merged = fill ? [...sheet.matchAll(/<mergeCell\b[^>]*\bref="([A-Z]+)(\d+):[A-Z]+(\d+)"/g)].map(([, letters, from, to]) => ({ column: columnOf(letters), from: Number(from), to: Number(to), text: "" })) : [];
  const rows: string[][] = [], numbers: number[] = [], shared = new Set<string>();
  let number = 0;
  for (const [, rowAttributes, body] of sheet.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
    const row: string[] = [];
    number = Number(/\br="(\d+)"/.exec(rowAttributes)?.[1] ?? number + 1);
    for (const [, attributes, content = ""] of body.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const letters = /\br="([A-Z]+)/.exec(attributes)?.[1], type = /\bt="(\w+)"/.exec(attributes)?.[1], value = /<v>([\s\S]*?)<\/v>/.exec(content)?.[1] ?? "";
      const column = letters ? columnOf(letters) : row.length;
      if (column >= MAX_COLUMNS) continue;
      const text = type === "s" ? strings[Number(value)] ?? "" : type === "inlineStr" ? runs(content) : type === "str" ? unescape(value) : /^-?\d*\.?\d+(e[+-]?\d+)?$/i.test(value) ? plainNumber(value) : unescape(value);
      while (row.length < column) row.push("");
      row[column] = clean(text);
    }
    // Only rows that hold something of their own are filled in.
    if (!row.some(Boolean) || isExampleRow(row)) continue;
    for (const m of merged) if (number >= m.from && number <= m.to && m.to > m.from) shared.add(rows.length + ":" + m.column);
    for (const m of merged) if (number === m.from) m.text = row[m.column] ?? ""; else if (number > m.from && number <= m.to && m.text) { while (row.length <= m.column) row.push(""); row[m.column] ||= m.text; }
    rows.push(row); numbers.push(number);
    if (rows.length > MAX_ROWS + 100) break;
  }
  return { rows, numbers, shared };
}
/** Excel keeps 12.3 as 12.300000000000001, and only the first 15 digits of longer numbers. */
const plainNumber = (value: string) => Math.abs(Number(value)) >= 1e15 && /e|^\d{15}0+$/i.test(value) ? Number(value).toExponential().toUpperCase() : /^\d{16,}$/.test(value) ? value : Number(Number(value).toPrecision(15)).toLocaleString("en", { useGrouping: false, maximumFractionDigits: 12 });

/** A long number that lost its last digits, such as 2.02612E+19. Different ones can end up looking the same. */
export const isShortened = (text: string) => /^\d(\.\d+)?E\+\d{2,}$/i.test(text);

function checkFormat(bytes: Buffer) {
  if (bytes.subarray(0, 4).toString("hex") === "d0cf11e0") throw new InvalidRecord("暂不支持旧版 xls 或加密的 Excel 文件，请另存为 xlsx 或 CSV");
  if (bytes.subarray(0, 5).toString("latin1") === "%PDF-") throw new InvalidRecord("暂不支持 PDF，请导出 CSV 或 Excel");
  const zip = bytes.subarray(0, 4).toString("hex") === "504b0304";
  if (zip && !bytes.includes("xl/")) throw new InvalidRecord("这是压缩包，请先解压，再上传里面的 CSV 或 Excel 文件");
  return zip;
}
export function readTable(bytes: Buffer): string[][] {
  const rows = (checkFormat(bytes) ? readSheets(bytes, false, false)[0].rows : readCsv(decodeText(bytes))).filter(row => !isExampleRow(row));
  if (rows.length < 2) throw new InvalidRecord("文件里没有读到表格内容");
  if (rows.length > MAX_ROWS) throw new InvalidRecord(`一次最多导入 ${MAX_ROWS} 行，请缩短导出的日期范围`);
  return rows;
}

/** Every sheet of a workbook, or the one table of a CSV file. */
export function readWorkbook(bytes: Buffer): Sheet[] {
  const sheets = (checkFormat(bytes) ? readSheets(bytes, true, true) : [readCsv(decodeText(bytes)).map((row, i) => ({ row, number: i + 1 })).filter(r => !isExampleRow(r.row))].map(found => ({ name: "", rows: found.map(r => r.row), numbers: found.map(r => r.number), shared: new Set<string>() }))).filter(s => s.rows.length > 1);
  if (!sheets.length) throw new InvalidRecord("文件里没有读到表格内容");
  if (sheets.some(s => s.rows.length > MAX_ROWS)) throw new InvalidRecord(`一张表最多 ${MAX_ROWS} 行`);
  return sheets;
}
