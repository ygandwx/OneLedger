import assert from "node:assert/strict";
import test from "node:test";
import { entriesByMonth, findWords, openMonths } from "../lib/expense-list";

const entry = (id: string, date: string, kind: string, amount: bigint, more = {}) => ({ id, date, kind, status: "已入账", bookedAmount: amount, bookedCurrency: "CNY", fee: 0n, ...more });

test("every word has to be found, in any field", () => {
  const texts = ["示例云服务", "Invoice A-100%", null, "1,234.50 CNY", "1234.50 CNY"];
  assert.ok(findWords("  示例  a-100 ")(texts));
  assert.ok(findWords("ＩＮＶＯＩＣＥ 1234.5")(texts));
  assert.ok(findWords("1,234.50")(texts));
  assert.ok(!findWords("示例 b-100")(texts));
  // Neither sign stands for other characters.
  assert.ok(!findWords("a_100")(texts) && !findWords("示%务")(texts));
  assert.ok(findWords("")([]));
});

test("a month adds up what is booked, by currency", () => {
  const months = entriesByMonth([
    entry("a", "2026-03-20", "收入", 10000n, { fee: 100n }), entry("b", "2026-03-10", "支出", 3000n, { fee: 50n }), entry("c", "2026-03-09", "支出", -3000n, { fee: -50n, status: "已退款" }),
    entry("d", "2026-03-08", "支出", 700n, { bookedCurrency: "USD" }), entry("e", "2026-03-01", "支出", 999n, { status: "待确认" }), entry("f", "2026-02-28", "收入", 500n, { status: "未到账" })]);
  assert.deepEqual(months, [
    { month: "2026-03", ids: ["a", "b", "c", "d", "e"], open: 1, sums: [{ currency: "CNY", income: 9900n, spending: 0n }, { currency: "USD", income: 0n, spending: 700n }] },
    { month: "2026-02", ids: ["f"], open: 1, sums: [] }]);
});

test("the latest month starts unfolded, and all of them after a narrow search", () => {
  const months = entriesByMonth([entry("a", "2026-03-20", "收入", 1n), entry("b", "2026-02-10", "支出", 1n)]);
  assert.deepEqual([...openMonths(months, "", false)], ["2026-03"]);
  assert.deepEqual([...openMonths(months, "", true)], ["2026-03", "2026-02"]);
  assert.deepEqual([...openMonths(months, "2026-02,2020-01", true)], ["2026-02"]);
  assert.deepEqual([...openMonths(months, "none", true)], []);
  const many = entriesByMonth(Array.from({ length: 60 }, (_, i) => entry(String(i), i < 30 ? "2026-03-20" : "2026-02-10", "支出", 1n)));
  assert.deepEqual([...openMonths(many, "", true)], ["2026-03"]);
});
