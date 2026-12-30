import { isIP } from "node:net";
import { InvalidRecord } from "./invalid-record";

export type Block = { version: 4 | 6; first: bigint; last: bigint; prefix: number };

function toNumber(address: string, version: number): bigint {
  if (version === 4) return address.split(".").reduce((n, part) => n * 256n + BigInt(part), 0n);
  // An IPv4 tail counts as the last two groups.
  const plain = address.replace(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/, (_all, a, b, c, d) => ((+a << 8) | +b).toString(16) + ":" + ((+c << 8) | +d).toString(16));
  const [head, tail] = plain.split("::").map(half => half ? half.split(":") : []);
  const groups = tail ? [...head, ...Array(8 - head.length - tail.length).fill("0"), ...tail] : head;
  return groups.reduce((n: bigint, group: string) => n * 65536n + BigInt("0x" + group), 0n);
}

function toText(value: bigint, version: 4 | 6): string {
  if (version === 4) return [24n, 16n, 8n, 0n].map(shift => (value >> shift) & 255n).join(".");
  const groups = Array.from({ length: 8 }, (_, i) => ((value >> BigInt(112 - 16 * i)) & 65535n).toString(16));
  let start = -1, length = 1;
  for (let i = 0; i < 8; i++) { let n = 0; while (groups[i + n] === "0") n++; if (n > length) { start = i; length = n; } }
  return start < 0 ? groups.join(":") : groups.slice(0, start).join(":") + "::" + groups.slice(start + length).join(":");
}

const bitsOf = (version: 4 | 6) => version === 4 ? 32 : 128;
const make = (version: 4 | 6, first: bigint, prefix: number): Block => ({ version, first, last: first + (1n << BigInt(bitsOf(version) - prefix)) - 1n, prefix });
export const blockText = (b: Block) => toText(b.first, b.version) + (b.prefix === bitsOf(b.version) ? "" : "/" + b.prefix);

export function readBlock(text: string): Block | null {
  const [address, length, ...rest] = text.split("/");
  const version = isIP(address);
  if (!version || address.includes("%") || rest.length || (length !== undefined && !/^\d{1,3}$/.test(length))) return null;
  const bits = version === 4 ? 32 : 128, prefix = length === undefined ? bits : Number(length);
  if (prefix > bits) return null;
  const size = 1n << BigInt(bits - prefix), first = toNumber(address, version);
  return first % size ? null : { version: version as 4 | 6, first, last: first + size - 1n, prefix };
}

/** Whether a search text is an address inside a block, or a block that shares addresses with it. */
export function addressMatches(search: string, address: string) {
  const wanted = readBlock(search.trim().toLowerCase());
  return Boolean(wanted && readBlock(address) && networksOverlap(search.trim().toLowerCase(), address));
}
/** One address or a block in CIDR form, tidied up. */
export function readNetwork(input: string): string {
  const text = input.replace(/\s/g, "").toLowerCase();
  if (!text) throw new InvalidRecord("请填写 IP 地址或地址段");
  const found = readBlock(text);
  if (!found) throw new InvalidRecord("IP 地址无效。单个地址如 203.0.113.8，地址段如 203.0.113.0/24，且须从网段的第一个地址开始");
  return blockText(found);
}

export function networksOverlap(a: string, b: string) {
  const [x, y] = [readBlock(a), readBlock(b)];
  return Boolean(x && y && x.version === y.version && x.first <= y.last && y.first <= x.last);
}

/** How many addresses an IPv4 block holds; IPv6 blocks are too large for the number to help. */
export function addressCount(text: string) {
  const found = readBlock(text);
  return found?.version === 4 ? Number(found.last - found.first + 1n) : null;
}

const inside = (inner: Block, outer: Block) => inner.version === outer.version && inner.first >= outer.first && inner.last <= outer.last;
/** Whether one address or block lies entirely in another. */
export function blockWithin(inner: string, outer: string) {
  const [x, y] = [readBlock(inner), readBlock(outer)];
  return Boolean(x && y && inside(x, y));
}
type Placed = { id: string; type: string; address: string };

/**
 * Which recorded blocks lie within which. CIDR blocks either nest or stay apart, so the addresses
 * alone give the tree and no parent has to be stored.
 */
export function networkTree<T extends Placed>(resources: T[]) {
  const nodes = resources.flatMap(item => { const block = item.type === "IP 地址" ? readBlock(item.address) : null; return block ? [{ item, block }] : []; })
    .sort((a, b) => a.block.version - b.block.version || (a.block.first < b.block.first ? -1 : a.block.first > b.block.first ? 1 : a.block.prefix - b.block.prefix));
  const parent = new Map<string, T>(), children = new Map<string, T[]>(), path: typeof nodes = [];
  for (const node of nodes) {
    while (path.length && !inside(node.block, path.at(-1)!.block)) path.pop();
    const above = path.at(-1)?.item;
    if (above) { parent.set(node.item.id, above); children.set(above.id, [...children.get(above.id) ?? [], node.item]); }
    path.push(node);
  }
  const within = (id: string): T[] => (children.get(id) ?? []).flatMap(child => [child, ...within(child.id)]);
  return { order: nodes.map(n => n.item), parent, children: (id: string) => children.get(id) ?? [], within };
}

/** What is left of a block once `taken` is set aside, as the fewest CIDR blocks, in address order. */
export function freeBlocks(address: string, taken: string[]): Block[] {
  const whole = readBlock(address);
  if (!whole) return [];
  const used = taken.flatMap(text => { const b = readBlock(text); return b && inside(b, whole) ? [b] : []; });
  const search = (area: Block, held: Block[]): Block[] => {
    if (!held.length) return [area];
    if (held.some(b => b.first <= area.first && b.last >= area.last)) return [];
    return [make(area.version, area.first, area.prefix + 1), make(area.version, area.first + (area.last - area.first + 1n) / 2n, area.prefix + 1)]
      .flatMap(half => search(half, held.filter(b => b.first <= half.last && b.last >= half.first)));
  };
  return search(whole, used);
}

export const countSubnets = (free: Block[], prefix: number) => free.reduce((n, b) => b.prefix <= prefix ? n + (1n << BigInt(prefix - b.prefix)) : n, 0n);

/** The first `count` blocks of the wanted size that are still free. */
export function nextSubnets(free: Block[], prefix: number, count: number): string[] {
  const found: string[] = [];
  for (const area of free) {
    if (area.prefix > prefix) continue;
    const step = 1n << BigInt(bitsOf(area.version) - prefix);
    for (let first = area.first; first <= area.last && found.length < count; first += step) found.push(blockText(make(area.version, first, prefix)));
  }
  return found;
}

/** The sizes a block can be split into. For IPv6 beyond /64 only the usual ones. */
export function subnetPrefixes(address: string) {
  const whole = readBlock(address);
  if (!whole) return [];
  return Array.from({ length: bitsOf(whole.version) - whole.prefix }, (_, i) => whole.prefix + 1 + i)
    .filter(p => whole.version === 4 || p <= 64 || [80, 96, 112, 120, 124, 126, 127, 128].includes(p));
}

export const totalSize = (blocks: Block[]) => blocks.reduce((n, b) => n + b.last - b.first + 1n, 0n);

/** An amount of address space in words: single addresses for IPv4, /48 or /64 blocks for IPv6. */
export function sizeText(size: bigint, version: 4 | 6) {
  const unit = version === 4 ? 0n : size >= 1n << 80n && size % (1n << 80n) === 0n ? 80n : size >= 1n << 64n && size % (1n << 64n) === 0n ? 64n : 0n;
  return (size >> unit).toLocaleString("en") + (unit ? ` 个 /${128n - unit}` : " 个地址");
}
