import { siteGroups } from "../lib/site-categories"
import assert from "node:assert/strict";
import test from "node:test";
import { contractStatus, sortCustomers } from "../lib/business-terms";
import { filterText, rangeProblem } from "../lib/filters";
import { DEFAULT_SIZE, listKey, pageWindow, readSizes, writeSizes } from "../lib/page-size";

test("每页条数按页面记住，无效内容忽略", () => {
  assert.deepEqual(readSizes("leases.50~contracts.templates.0~home.7~bad~x.10x~__proto__.20"), { leases: 50, "contracts.templates": 0 });
  assert.deepEqual(readSizes(writeSizes({ expenses: 500, home: 0 })), { expenses: 500, home: 0 });
  assert.deepEqual([listKey("/"), listKey("/contracts/templates")], ["home", "contracts.templates"]);
});

test("筛选条件的比较：忽略页码、空值、顺序和打开的面板", () => {
  const text = (query: string) => filterText(new URLSearchParams(query));
  assert.equal(text("q=a&owner=e1&page=3&open=x&use="), text("owner=e1&q=a"));
  assert.notEqual(text("owner=e1"), text("owner=e2"));
  assert.notEqual(text("subject=a"), text("subject=a&subject=b"));
  assert.notEqual(text("kind=收入"), text(""));
  assert.equal(text("tab=cards&edit=new&kind=card"), text("tab=cards"));
});

test("起止日期颠倒时不更新", () => {
  assert.equal(rangeProblem([["start", "2026-01-01"], ["end", "2026-01-01"]]), "");
  assert.equal(rangeProblem([["start", "2026-01-02"]]), "");
  assert.match(rangeProblem([["start", "2026-01-02"], ["end", "2026-01-01"]]), /截止日期/);
});

test("每页默认 10 条", () => assert.equal(DEFAULT_SIZE, 10));

test("分页范围：最后一页、超出的页码和全部", () => {
  assert.deepEqual(pageWindow(36, 20, 2), { page: 2, pages: 2, start: 20, end: 36 });
  assert.deepEqual(pageWindow(36, 20, 9), { page: 2, pages: 2, start: 20, end: 36 });
  assert.deepEqual(pageWindow(36, 0, 3), { page: 1, pages: 1, start: 0, end: 36 });
  assert.deepEqual(pageWindow(0, 20, NaN), { page: 1, pages: 1, start: 0, end: 0 });
});

test("用户按租用、到期和合同排序", () => {
  const c = (name: string, day: number, leases: [string, string][], contracts = 0) => ({ name, createdAt: new Date(2026, 0, day), leases: leases.map(([status, expiresOn]) => ({ status, expiresOn })), contracts: Array(contracts).fill(0) });
  const all = [c("a", 1, []), c("b", 3, [["租用中", "2027-03-01"]], 1), c("c", 2, [["租用中", "2027-05-01"], ["租用中", "2027-01-01"]]), c("d", 4, [["已退租", "2026-01-01"]], 2)];
  const names = (by: Parameters<typeof sortCustomers>[1]) => sortCustomers(all, by).map(x => x.name).join("");
  assert.deepEqual([names("name"), names("let"), names("idle"), names("due"), names("contracts"), names("newest")], ["abcd", "cbad", "adbc", "cbad", "dbac", "dbca"]);
});

test("合同状态", () => {
  const s = (x: object) => contractStatus({ status: "有效", expiresOn: null, body: "", signedOn: null, ...x }, "2026-12-27");
  assert.deepEqual([s({}), s({ body: "正文" }), s({ expiresOn: "2026-12-26" }), s({ expiresOn: "2027-01-26" }), s({ expiresOn: "2027-01-27" }), s({ status: "已终止" })], ["有效", "待签字", "已过期", "即将到期", "有效", "已终止"]);
});

test("网站按分类排列，没有分类的放在最后，指定的分类可以排在最前", () => {
  const sites = [{ id: "1", category: "" }, { id: "2", category: "注册代理机构" }, { id: "3", category: "AI网站" }, { id: "4", category: "注册代理机构" }]
  const names = (first?: string) => siteGroups(sites, first).map(g => [g.name, g.sites.map(s => s.id).join()])
  assert.deepEqual(names("注册代理机构"), [["注册代理机构", "2,4"], ["AI网站", "3"], ["未分类", "1"]])
  assert.equal(names().at(-1)![0], "未分类")
  assert.deepEqual(siteGroups([]), [])
})
