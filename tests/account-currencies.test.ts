import test from "node:test";
import assert from "node:assert/strict";
import { accountCurrencies, accountCurrency, readAccountNumber, storeExtraCurrencies } from "../lib/account-currencies";

test("多币种账户优先沿用交易币种，否则用默认币种", () => {
  const account = { currency: "HKD", extraCurrencies: "CNY,USD" };
  assert.deepEqual(accountCurrencies(account), ["HKD", "CNY", "USD"]);
  assert.equal(accountCurrency(account, "USD"), "USD");
  assert.equal(accountCurrency(account, "EUR"), "HKD");
  assert.equal(accountCurrency({ currency: "CNY", extraCurrencies: "" }, "USD"), "CNY");
});

test("保存其他币种时去掉默认币种，微信和支付宝只保留一种", () => {
  assert.equal(storeExtraCurrencies("银行账户", "HKD", ["USD", "HKD", "CNY"]), "CNY,USD");
  assert.equal(storeExtraCurrencies("微信", "CNY", ["USD"]), "");
  assert.throws(() => storeExtraCurrencies("银行账户", "HKD", ["ABC"]));
});

test("完整账号自动取后四位数字", () => {
  assert.deepEqual(readAccountNumber(" 6222 0000  1234-5678 "), { accountNumber: "6222 0000 1234-5678", last4: "5678" });
  assert.equal(readAccountNumber("GB00DEMO12345678").last4, "5678");
  for (const bad of ["1234", "", "ABCDEF", "12345<b>", "1".repeat(41)]) assert.throws(() => readAccountNumber(bad), bad);
});

test("主体和银行账户都可保存多个币种，包括 AUD", () => {
  const all = ["USD", "CNY", "EUR", "GBP", "AUD", "JPY", "SGD", "HKD"];
  for (const type of ["公司", "银行账户"]) {
    const extraCurrencies = storeExtraCurrencies(type, "HKD", all);
    const saved = accountCurrencies({ currency: "HKD", extraCurrencies });
    assert.equal(saved[0], "HKD");
    assert.deepEqual([...saved].sort(), [...all].sort());
  }
  assert.equal(accountCurrency({ currency: "HKD", extraCurrencies: "AUD" }, "AUD"), "AUD");
});
