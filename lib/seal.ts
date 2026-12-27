import { createCipheriv, createHash, randomBytes, scryptSync } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";

/**
 * "OLB1", a 16 byte salt, a 12 byte nonce, the content under AES-256-GCM, a 16 byte tag. The key comes from the passphrase by scrypt.
 * scripts/decrypt-backup.mjs reads it without the rest of the program, so a change here needs a new marker there.
 */
export async function sealFile(from: string, to: string, passphrase: string) {
  const header = Buffer.concat([Buffer.from("OLB1"), randomBytes(28)]);
  const cipher = createCipheriv("aes-256-gcm", scryptSync(passphrase.normalize("NFKC"), header.subarray(4, 20), 32, { N: 32768, r: 8, p: 1, maxmem: 64 << 20 }), header.subarray(20));
  cipher.setAAD(header);
  const hash = createHash("sha256"); let size = 0;
  await pipeline(createReadStream(from), async function* (source) {
    const count = (part: Buffer) => { hash.update(part); size += part.length; return part; };
    yield count(header);
    for await (const part of source) yield count(cipher.update(part));
    cipher.final();
    yield count(cipher.getAuthTag());
  }, createWriteStream(to, { mode: 0o600 }));
  return { size, sha256: hash.digest("hex") };
}
