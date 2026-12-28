import { lookup as resolve, type LookupAddress } from "node:dns";
import { request } from "node:https";
import { BlockList, connect, isIP, type LookupFunction } from "node:net";

const inner = new BlockList();
for (const [net, prefix] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3]] as const) inner.addSubnet(net, prefix, "ipv4");
export function isPublicAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) return !inner.check(address, "ipv4");
  // Only 2000::/3 is given out for public use, and the ranges in it that wrap an IPv4 address are left out.
  return version === 6 && /^[23]/.test(address) && address.split(":")[0].length === 4 && !/^(2002|2001:0{0,3}0?:|2001:0?db8):/i.test(address + ":");
}

/** Resolves a name for a connection and refuses addresses inside this machine or its network, so a lookup cannot be pointed at them. */
export const publicLookup: LookupFunction = (hostname, options, callback) => {
  resolve(hostname, { ...options, all: true }, (error, found) => {
    const addresses = (found as LookupAddress[] | undefined)?.filter(a => isPublicAddress(a.address)) ?? [];
    if (error) return callback(error, "");
    if (!addresses.length) return callback(Object.assign(Error("不是公网地址"), { code: "EPRIVATE" }), "");
    if (options.all) callback(null, addresses); else callback(null, addresses[0].address, addresses[0].family);
  });
};

export function netProblem(error: unknown) {
  const { code = "", message = "" } = (error ?? {}) as { code?: string; message?: string };
  if (code === "ENOTFOUND" || code === "ENODATA" || code === "EAI_AGAIN") return "域名没有解析";
  if (code === "ECONNREFUSED") return "对方拒绝连接";
  if (code === "EPRIVATE") return "不是公网地址，不能检查";
  if (code === "ETIMEDOUT" || message === "timeout") return "连接超时";
  if (["ECONNRESET", "EPIPE", "ENETUNREACH", "EHOSTUNREACH"].includes(code)) return "连接中断";
  return "";
}

const LIMIT = 2 * 1024 * 1024;
/** Reads JSON over HTTPS. Returns null for 404. */
export function getJson(url: string, redirects = 3): Promise<unknown> {
  return new Promise((done, fail) => {
    const target = new URL(url);
    if (target.protocol !== "https:" || isIP(target.hostname.replace(/^\[|\]$/g, ""))) return fail(Error("查询地址无效"));
    const call = request(target, { lookup: publicLookup, headers: { Accept: "application/rdap+json, application/json", "User-Agent": "OneLedger" }, signal: AbortSignal.timeout(12000) }, answer => {
      const status = answer.statusCode ?? 0;
      if (status >= 300 && status < 400 && answer.headers.location) {
        answer.resume();
        if (!redirects) return fail(Error("跳转次数过多"));
        return getJson(new URL(answer.headers.location, target).href, redirects - 1).then(done, fail);
      }
      if (status !== 200) { answer.resume(); return status === 404 ? done(null) : fail(Error("查询服务返回 " + status)); }
      const parts: Buffer[] = []; let size = 0;
      answer.on("data", (part: Buffer) => { size += part.length; if (size > LIMIT) answer.destroy(Error("返回内容过大")); else parts.push(part); });
      answer.on("error", fail);
      answer.on("end", () => { try { done(JSON.parse(Buffer.concat(parts).toString("utf8"))); } catch { fail(Error("返回内容无法识别")); } });
    });
    call.on("error", error => fail(error.name === "AbortError" || error.name === "TimeoutError" ? Error("timeout") : error));
    call.end();
  });
}

/** One question to a WHOIS server. */
export function askWhois(server: string, question: string): Promise<string> {
  return new Promise((done, fail) => {
    const socket = connect({ host: server, port: 43, lookup: publicLookup });
    const parts: Buffer[] = []; let size = 0;
    socket.setTimeout(10000, () => socket.destroy(Error("timeout")));
    socket.on("connect", () => socket.write(question + "\r\n"));
    socket.on("data", part => { size += part.length; if (size > LIMIT) socket.destroy(Error("返回内容过大")); else parts.push(part); });
    socket.on("error", fail);
    socket.on("end", () => done(Buffer.concat(parts).toString("utf8")));
  });
}
