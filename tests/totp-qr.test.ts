import assert from "node:assert/strict";
import test from "node:test";
import { TOTP, URI } from "otpauth";
import { enrollmentQr, enrollmentUri } from "../lib/totp-qr";

const secret = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";

test("二维码内容与登录校验使用相同的密钥和参数", () => {
  const parsed = URI.parse(enrollmentUri(secret)) as TOTP;
  assert.ok(parsed instanceof TOTP);
  assert.equal(parsed.issuer, "OneLedger");
  assert.equal(parsed.secret.base32, secret);
  assert.deepEqual([parsed.algorithm, parsed.digits, parsed.period], ["SHA1", 6, 30]);
  const timestamp = 1_700_000_000_000;
  assert.equal(new TOTP({ secret, digits: 6, period: 30 }).validate({ token: parsed.generate({ timestamp }), timestamp, window: 0 }), 0);
});

test("二维码以内嵌 SVG 输出，不引用外部地址", async () => {
  const src = await enrollmentQr(secret);
  const prefix = "data:image/svg+xml;base64,";
  assert.ok(src.startsWith(prefix));
  assert.match(Buffer.from(src.slice(prefix.length), "base64").toString(), /^<svg /);
});
