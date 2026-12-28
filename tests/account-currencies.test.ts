import test from "node:test";
import assert from "node:assert/strict";
import { accountCurrencies, accountCurrency, readAccountNumber, storeExtraCurrencies } from "../lib/account-currencies";
import { bankDefaults, noDetails, readAccountDetails, usesFps } from "../lib/account-details";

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

test("收款资料：SWIFT 规范为大写并校验，新账户沿用同一银行已填的资料", () => {
  const read = (values: Record<string, string>) => readAccountDetails(name => values[name] ?? "");
  assert.deepEqual(read({ accountHolder: " Example Ltd ", swift: "abcd hkhh xxx", bankAddress: "1 Road\r\nHK", fpsId: "1234567" }), { accountHolder: "Example Ltd", bankName: "", swift: "ABCDHKHHXXX", bankAddress: "1 Road\nHK", fpsId: "1234567" });
  for (const swift of ["ABCDHKH", "ABCDHKHHX", "ABCD12HH", "ABCD-HKHH"]) assert.throws(() => read({ swift }), /SWIFT/);
  assert.throws(() => read({ accountHolder: "x".repeat(201) }), /户名/);
  const account = (bankId: string | null, changes = {}) => ({ ...noDetails, bankId, ...changes });
  assert.deepEqual(bankDefaults([account("a"), account("a", { swift: "ABCDHKHH", accountHolder: "x" }), account("a", { swift: "OTHERHKH" }), account(null, { swift: "Z" })]), { a: { bankName: "", swift: "ABCDHKHH", bankAddress: "" } });
});

test("FPS ID 只用于香港公司，以及有港币或香港银行账户的个人", () => {
  const company = (jurisdiction: string) => usesFps({ type: "公司", jurisdiction }, "ABCDHKHH", ["HKD"]), person = (swift: string, ...held: string[]) => usesFps({ type: "个人", jurisdiction: "" }, swift, held);
  assert.deepEqual([company("中国香港"), company("中国大陆"), company("美国"), company("")], [true, false, false, false]);
  assert.deepEqual([person("", "CNY", "HKD"), person("abcdhkhh", "USD"), person("ABCDCNBJ", "CNY"), usesFps(undefined, "", ["HKD"])], [true, true, false, false]);
});
