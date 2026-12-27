import { deflateRawSync } from "node:zlib"

export type TestSheet = { name: string; rows: (string | number)[][]; merges?: string[] }
/** A small xlsx file, with one sheet or several. */
export function workbook(input: (string | number)[][] | TestSheet[]) {
  const sheets = (Array.isArray(input[0]) ? [{ name: "a", rows: input }] : input) as TestSheet[]
  const strings = [...new Set(sheets.flatMap(s => s.rows.flat()).filter(c => typeof c === "string"))] as string[]
  const files: Record<string, string> = {
    "xl/workbook.xml": `<workbook><sheets>${sheets.map((s, i) => `<sheet name="${s.name}" sheetId="${i + 1}" r:id="rId${i + 7}"/>`).join("")}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships>${sheets.map((_, i) => `<Relationship Id="rId${i + 7}" Type="x" Target="worksheets/sheet${i + 9}.xml"/>`).join("")}</Relationships>`,
    "xl/sharedStrings.xml": `<sst>${strings.map(s => `<si><t xml:space="preserve">${s.replaceAll("&", "&amp;")}</t></si>`).join("")}</sst>`,
    ...Object.fromEntries(sheets.map(({ rows, merges = [] }, i) => [`xl/worksheets/sheet${i + 9}.xml`, `<worksheet><sheetData>${rows.map((r, y) => `<row r="${y + 1}">${r.map((c, x) => c === "" ? "" : `<c r="${String.fromCharCode(65 + x)}${y + 1}" ${typeof c === "string" ? `t="s"><v>${strings.indexOf(c)}` : `><v>${c}`}</v></c>`).join("")}</row>`).join("")}</sheetData><mergeCells>${merges.map(m => `<mergeCell ref="${m}"/>`).join("")}</mergeCells></worksheet>`])),
  }
  const local: Buffer[] = [], central: Buffer[] = []; let at = 0
  for (const [name, text] of Object.entries(files)) {
    const data = deflateRawSync(Buffer.from(text)), head = Buffer.alloc(30), entry = Buffer.alloc(46)
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(8, 8); head.writeUInt16LE(name.length, 26)
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(8, 10); entry.writeUInt32LE(data.length, 20); entry.writeUInt16LE(name.length, 28); entry.writeUInt32LE(at, 42)
    local.push(head, Buffer.from(name), data); central.push(entry, Buffer.from(name)); at += 30 + name.length + data.length
  }
  const directory = Buffer.concat(central), end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length / 2, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(at, 16)
  return Buffer.concat([...local, directory, end])
}
