import { isIP } from "node:net";
import { InvalidRecord } from "./invalid-record";

type Block = { version: 4 | 6; first: bigint; last: bigint; prefix: number };

function toNumber(address: string, version: number): bigint {
  if (version === 4) return address.split(".").reduce((n, part) => n * 256n + BigInt(part), 0n);
  // An IPv4 tail counts as the last two groups.
  const plain = address.replace(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/, (_all, a, b, c, d) => ((+a << 8) | +b).toString(16) + ":" + ((+c << 8) | +d).toString(16));
  const [head, tail] = plain.split("::").map(half => half ? half.split(":") : []);
  const groups = tail ? [...head, ...Array(8 - head.length - tail.length).fill("0"), ...tail] : head;
  return groups.reduce((n: bigint, group: string) => n * 65536n + BigInt("0x" + group), 0n);
}

function block(text: string): Block | null {
  const [address, length, ...rest] = text.split("/");
  const version = isIP(address);
  if (!version || address.includes("%") || rest.length || (length !== undefined && !/^\d{1,3}$/.test(length))) return null;
  const bits = version === 4 ? 32 : 128, prefix = length === undefined ? bits : Number(length);
  if (prefix > bits) return null;
  const size = 1n << BigInt(bits - prefix), first = toNumber(address, version);
  return first % size ? null : { version: version as 4 | 6, first, last: first + size - 1n, prefix };
}

/** One address or a block in CIDR form, tidied up. */
export function readNetwork(input: string): string {
  const text = input.replace(/\s/g, "").toLowerCase();
  if (!text) throw new InvalidRecord("请填写 IP 地址或地址段");
  if (!block(text)) throw new InvalidRecord("IP 地址无效。单个地址如 203.0.113.8，地址段如 203.0.113.0/24，且须从网段的第一个地址开始");
  return text;
}

export function networksOverlap(a: string, b: string) {
  const [x, y] = [block(a), block(b)];
  return Boolean(x && y && x.version === y.version && x.first <= y.last && y.first <= x.last);
}

/** How many addresses an IPv4 block holds; IPv6 blocks are too large for the number to help. */
export function addressCount(text: string) {
  const found = block(text);
  return found?.version === 4 ? Number(found.last - found.first + 1n) : null;
}
