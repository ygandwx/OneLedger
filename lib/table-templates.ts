import { headerText, readDay } from "./statement";
import { TABLE_FIELDS, TABLE_KINDS, type TableKind } from "./table-fields";

/** What the example row of each template shows. All of it is made up. */
const EXAMPLES: Record<TableKind, Record<string, string>> = {
  server: { name: "示例服务器一", mac: "02:00:00:00:00:01", switchPort: "sw1-01", powerPort: "pdu1-01", vlan: "100", spec: "8 核 / 32G / 1T SSD", address: "192.0.2.10", bandwidth: "100Mbps", traffic: "10TB", location: "香港", supplier: "示例机房", ips: "198.51.100.8/29", entity: "示例公司",
    state: "已租", cycle: "月付", amount: "100", deposit: "0", expiresOn: "2027-01-31", contractState: "已签", email: "user@example.com", telegram: "@example", customer: "示例用户" },
  network: { address: "198.51.100.0/24", gateway: "198.51.100.1", address6: "2001:db8::/48", gateway6: "2001:db8::1", vlan: "100", asn: "AS64500", location: "香港", supplier: "示例供应商", entity: "示例公司", state: "已租", cycle: "季付", amount: "300", deposit: "0", expiresOn: "2027-03-31", contractState: "已签", email: "user@example.com", telegram: "@example", customer: "示例用户" },
  domain: { name: "example.com", registrar: "示例注册商", expiresOn: "2027-06-30", renewal: "10 USD", loginAccount: "admin@example.com", cloudflareAccount: "admin@example.com", entity: "示例公司" },
  company: { name: "示例公司", registrationNumber: "1234567", incorporationDate: "2025-01-31", agentExpiresOn: "2027-01-31", registeredAddress: "1 Example Road", ein: "00-0000000", asn: "AS64500", arinOrg: "EXAMPLE-1", arinInfo: "示例申请人" },
  customer: { name: "示例用户", company: "示例公司", email: "user@example.com", telegram: "@example", wechat: "example", whatsapp: "+85200000000", phone: "+85200000000" },
};
/** Where the label of a field is not a title the import knows. */
const TITLES: Record<string, string> = { "server address": "管理 IP", "server ips": "IP", "network address": "IP 地址", "network address6": "IPv6 网段", "company arinInfo": "ARIN 申请人" };
const STATEMENT = [["交易日期", "2026-12-01"], ["收支方向", "支出"], ["金额", "100.00"], ["币种", "HKD"], ["对方名称", "示例商户"], ["摘要", "服务器月费"], ["流水号", "T0001"]];

const EXAMPLE_ROW = "模板示例";
/** Excel writes some values its own way: 100.00 as 100, 2026-12-01 as 2026/12/1, +852… without the plus or as 8.52E+10. */
const sameValue = (a: string, b: string) => {
  if (a === b) return true;
  const [x, y] = [a, b].map(t => t ? Number(t) : NaN), day = /^\d{4}-\d{2}-\d{2}$/.test(b);
  return day ? [readDay(a, "dmy"), readDay(a, "mdy")].includes(b) : Math.abs(x - y) <= Math.abs(y) * (/e\+/i.test(a) ? 0.01 : 0);
};
/** The row of a template that only shows how to fill it in. Once anything in it has been changed it is someone's own. */
export function isExampleRow(row: string[]) {
  if (!row.some(cell => cell.startsWith(EXAMPLE_ROW))) return false;
  const own = row.filter(cell => cell && !cell.startsWith(EXAMPLE_ROW));
  return [STATEMENT.map(c => c[1]), ...Object.values(EXAMPLES).map(e => Object.values(e))].some(values => own.every(cell => values.some(value => sameValue(cell, value))));
}

export type TemplateKind = "statement" | TableKind;
export const isTemplate = (kind: string): kind is TemplateKind => kind === "statement" || Object.hasOwn(TABLE_KINDS, kind);
export const templateHref = (kind: TemplateKind) => "/api/templates/" + kind;

/** The titles are ones the import knows, and the example below them is passed over when the file comes back. */
export function template(kind: TemplateKind) {
  const columns = kind === "statement" ? STATEMENT : TABLE_FIELDS[kind].map(f => [TITLES[kind + " " + f.key] ?? (f.names.includes(headerText(f.label)) ? f.label : f.names[0]), EXAMPLES[kind][f.key]]);
  const cell = (text: string) => /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text, line = (cells: string[]) => cells.map(cell).join(",") + "\r\n";
  // Excel only takes the file for UTF-8 with this mark in front.
  return { name: `OneLedger ${kind === "statement" ? "流水" : TABLE_KINDS[kind]}模板.csv`, body: "\uFEFF" + line([...columns.map(c => c[0]), "填写说明"]) + line([...columns.map(c => c[1]), EXAMPLE_ROW + "，没有改动时不会导入。请从下一行开始填写，不用的列可以留空。流水号、电话、编号等较长或以 0 开头的数字，请先把整列设为文本格式"]) };
}
