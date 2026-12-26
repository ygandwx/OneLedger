import assert from "node:assert/strict";
import test from "node:test";
import { columnUnits, digitCells, fitsColumns, wholeColumns } from "../lib/digit-columns";

test("amounts line up under their units", () => {
  assert.equal(columnUnits(8).join(""), "千百十万千百十元角分");
  assert.equal(columnUnits(9).join(""), "亿千百十万千百十元角分");
  const cells = digitCells({ amount: 6195380n, currency: "CNY" }, 8);
  assert.deepEqual(cells, ["", "", "", "6", "1", "9", "5", "3", "8", "0"]);
  assert.equal(cells.length, columnUnits(8).length);
});

test("zero, yen and negative amounts", () => {
  assert.deepEqual(digitCells({ amount: 0n, currency: "CNY" }, 3), ["", "", "0", "0", "0"]);
  assert.deepEqual(digitCells({ amount: 1200n, currency: "JPY" }, 5), ["", "1", "2", "0", "0", "", ""]);
  assert.deepEqual(digitCells({ amount: -5n, currency: "USD" }, 3), ["", "−", "0", "0", "5"]);
});

test("columns grow for large amounts and their sign", () => {
  assert.equal(wholeColumns([]), 8);
  assert.equal(wholeColumns([{ amount: 12345678900n, currency: "CNY" }]), 9);
  assert.equal(wholeColumns([{ amount: -1234567800n, currency: "CNY" }]), 9);
  assert.equal(wholeColumns([{ amount: 10n ** 30n, currency: "XMR" }]), 8);
  assert.equal(fitsColumns("USDT"), false);
  const whole = wholeColumns([{ amount: 9223372036854775807n, currency: "JPY" }]);
  assert.equal(digitCells({ amount: 9223372036854775807n, currency: "JPY" }, whole).length, columnUnits(whole).length);
});
