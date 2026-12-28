// Opens an offsite backup: BACKUP_PASSPHRASE=… node scripts/decrypt-backup.mjs < file.tar.gz.olb > file.tar.gz
import { createDecipheriv, scryptSync } from "node:crypto";
import { once } from "node:events";
import { stdin, stdout } from "node:process";
import { finished } from "node:stream/promises";

const fail = message => { console.error(message); process.exit(1); };
const passphrase = process.env.BACKUP_PASSPHRASE;
if (!passphrase) fail("请用环境变量 BACKUP_PASSPHRASE 提供备份口令");
let held = Buffer.alloc(0), decipher;
for await (const part of stdin) {
  held = Buffer.concat([held, part]);
  if (!decipher && held.length >= 32) {
    if (held.toString("latin1", 0, 4) !== "OLB1") fail("这不是 OneLedger 的加密备份");
    decipher = createDecipheriv("aes-256-gcm", scryptSync(passphrase.normalize("NFKC"), held.subarray(4, 20), 32, { N: 32768, r: 8, p: 1, maxmem: 64 << 20 }), held.subarray(20, 32));
    decipher.setAAD(held.subarray(0, 32));
    held = held.subarray(32);
  }
  // The last 16 bytes are the tag, and only the end of the file tells which they are.
  if (decipher && held.length > 16) {
    const ready = decipher.update(held.subarray(0, -16));
    held = held.subarray(-16);
    if (!stdout.write(ready)) await once(stdout, "drain");
  }
}
if (!decipher || held.length !== 16) fail("文件不完整");
decipher.setAuthTag(held);
try { stdout.write(decipher.final()); } catch { fail("口令不正确，或文件已损坏。请不要使用已输出的内容"); }
stdout.end();
await finished(stdout);
console.error("解密完成，内容校验通过");
