import test from "node:test";
import assert from "node:assert/strict";
import { fileDate, filePeriods, groupFiles } from "../lib/file-groups";

const file = (name: string, over: object) => ({ name, invoiceDate: null, uploadedAt: new Date("2026-12-24T02:00:00Z"), category: "发票收据",
  entity: { id: "sh", name: "上海" }, expense: null, ...over });
const files = [
  file("上传", {}),
  file("交易", { expense: { date: "2026-11-30", kind: "支出" }, category: "其他" }),
  file("开票", { invoiceDate: "2025-12-31", expense: { date: "2026-01-02", kind: "收入" }, entity: { id: "hk", name: "香港" } }),
];
const names = (by: Parameters<typeof groupFiles>[1]) => groupFiles(files, by).map(g => [g.title, g.files.map(f => f.name)]);

test("文件日期依次取开票日期、交易日期和上传日期", () => {
  assert.deepEqual(files.map(fileDate), ["2026-12-24", "2026-11-30", "2025-12-31"]);
  // 23:30 UTC on 31 December is already the new year in the ledger's time zone.
  assert.equal(fileDate(file("跨年", { uploadedAt: new Date("2026-12-31T23:30:00Z") })), "2027-01-01");
  assert.deepEqual(filePeriods(files), ["2026", "2026-12", "2026-11", "2025", "2025-12"]);
});

test("文件可按月份、主体、分类和收支分组", () => {
  assert.deepEqual(names("month"), [["2026 年 12 月", ["上传"]], ["2026 年 11 月", ["交易"]], ["2025 年 12 月", ["开票"]]]);
  assert.deepEqual(names("entity"), [["上海", ["上传", "交易"]], ["香港", ["开票"]]]);
  assert.deepEqual(names("kind"), [["支出", ["交易"]], ["收入", ["开票"]], ["未关联收支", ["上传"]]]);
  assert.equal(names("category").length, 2);
});
