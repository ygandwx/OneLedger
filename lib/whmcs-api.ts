import { request, type RequestOptions } from "node:https";
import { isIP } from "node:net";
import { InvalidRecord } from "./invalid-record";
import { isCloudflare, netProblem, publicLookup } from "./public-net";

export type Access = { url: string; identifier: string; secret: string; accessKey: string };
export type Row = Record<string, unknown>;
/** Everything this program ever asks of WHMCS. None of it changes anything there. */
export const ACTIONS = ["GetPaymentMethods", "GetCurrencies", "GetClients", "GetClientsDetails", "GetInvoices", "GetInvoice", "GetTransactions"] as const;
type Action = typeof ACTIONS[number];

/** Something answered, but it was not the interface of WHMCS. */
export class NotWhmcs extends InvalidRecord {}
/** WHMCS itself said no. */
export class Refused extends InvalidRecord {}

/** Only public addresses with a valid certificate. Tests put their own server here. */
export const transport: { options: RequestOptions } = { options: { lookup: publicLookup } };
const LIMIT = 32 * 1024 * 1024, PAGE = 250;

/** The folder WHMCS is in, from any address of it that someone may paste. */
export function siteUrl(input: string) {
  let url: URL;
  try { url = new URL(/^[a-z]+:\/\//i.test(input) ? input : "https://" + input); } catch { throw new InvalidRecord("WHMCS 地址无效"); }
  if (url.protocol !== "https:" || isIP(url.hostname.replace(/^\[|\]$/g, "")) || !url.hostname.includes(".")) throw new InvalidRecord("WHMCS 地址须为 https 开头的域名");
  if (url.username || url.password) throw new InvalidRecord("请不要把用户名或密码写在地址里");
  const path = url.pathname.replace(/\/includes\/api\.php$/i, "/").replace(/\/[^/]*\.php(\/.*)?$/i, "/").replace(/\/+$/, "");
  return url.origin + path;
}

function post(target: URL, body: string): Promise<{ status: number; location: string; text: string }> {
  return new Promise((done, fail) => {
    const call = request(target, { ...transport.options, method: "POST", signal: AbortSignal.timeout(60000),
      headers: { "Content-Type": "application/x-www-form-urlencoded", "Content-Length": String(Buffer.byteLength(body)), Accept: "application/json", "User-Agent": "OneLedger" } }, answer => {
      const parts: Buffer[] = []; let size = 0;
      answer.on("data", (part: Buffer) => { size += part.length; if (size > LIMIT) answer.destroy(Error("返回内容过大")); else parts.push(part); });
      answer.on("error", fail);
      answer.on("end", () => done({ status: answer.statusCode ?? 0, location: answer.headers.location ?? "", text: Buffer.concat(parts).toString("utf8") }));
    });
    call.on("error", error => fail(error.name === "AbortError" || error.name === "TimeoutError" ? Error("timeout") : error));
    call.end(body);
  });
}

function refusal(message: string, action: string) {
  const address = /invalid ip:?\s*([0-9a-f.:]+)/i.exec(message)?.[1];
  if (address && isCloudflare(address)) return `WHMCS 看到的是 Cloudflare 的 IP ${address}，不是这台服务器的。请不要把它加入白名单，否则经过 Cloudflare 的访问都能通过。请先在 WHMCS 后台的常规设置 → 安全里设置可信代理，让它识别真实 IP`;
  if (address) return `WHMCS 拒绝了这台服务器的 IP ${address}。请在 WHMCS 后台的常规设置 → 安全 → API IP 访问限制里加入它，或填写访问密钥`;
  if (/authentication failed|invalid (username|identifier|credentials)/i.test(message)) return "接口标识或密钥不正确";
  if (/permission|not allowed|not authori[sz]ed|access denied/i.test(message)) return `这个接口凭证没有 ${action} 权限，请在 WHMCS 的 API 角色里勾选`;
  return `WHMCS 返回错误（${action}）：${message.replace(/<[^>]*>/g, "").slice(0, 200) || "没有说明"}`;
}

export async function askWhmcs(access: Access, action: Action, values: Record<string, string | number> = {}): Promise<Row> {
  const body = new URLSearchParams({ identifier: access.identifier, secret: access.secret, ...(access.accessKey && { accesskey: access.accessKey }), action, responsetype: "json", ...Object.fromEntries(Object.entries(values).map(([k, v]) => [k, String(v)])) });
  let answer: Awaited<ReturnType<typeof post>>;
  try { answer = await post(new URL(access.url + "/includes/api.php"), body.toString()); }
  catch (error) {
    const { code = "", message = "" } = error as { code?: string; message?: string };
    throw new InvalidRecord("没有连上 WHMCS：" + (netProblem(error) || (/CERT|SELF_SIGNED|TLS|SSL|ALTNAME/i.test(code) ? "网站的 HTTPS 证书无效" : message === "返回内容过大" ? message : "网络错误")));
  }
  // Sending the credentials on to wherever a redirect points is not worth the convenience.
  if (answer.status >= 300 && answer.status < 400) {
    let to = ""; try { const url = new URL(answer.location, access.url); to = url.origin + url.pathname.replace(/\/includes\/api\.php$/, ""); } catch { /* Said without the address. */ }
    throw new NotWhmcs("这个地址会跳转" + (to ? `到 ${to}` : "") + "，请改填跳转后的 WHMCS 地址");
  }
  let data: unknown;
  try { data = JSON.parse(answer.text.replace(/^\uFEFF/, "").trim()); } catch { data = null; }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new NotWhmcs(answer.status === 404 ? "这个地址下没有 WHMCS 接口，请核对地址，注意是否装在子目录里"
    : `没有收到 WHMCS 的数据（HTTP ${answer.status}）。可能被网站防火墙拦截，例如 Cloudflare，请放行 /includes/api.php`);
  const row = data as Row;
  if (row.result !== "success") throw new Refused(refusal(String(row.message ?? ""), action));
  return row;
}

/** WHMCS nests a list as {invoices: {invoice: [...]}}, and sends an empty text when there is nothing. */
export function listOf(answer: Row, outer: string, inner: string): Row[] {
  const box = answer[outer], list = box && typeof box === "object" && !Array.isArray(box) ? (box as Row)[inner] : box;
  const rows = Array.isArray(list) ? list : list && typeof list === "object" ? "id" in list || "module" in list ? [list] : Object.values(list) : [];
  return rows.filter((r): r is Row => Boolean(r) && typeof r === "object");
}
/** Every page of a list. `complete` says whether as many came as WHMCS counts, so that what is missing has really been deleted. */
export async function listAll(access: Access, action: Action, outer: string, inner: string, values: Record<string, string> = {}) {
  const found = new Map<number, Row>();
  for (let page = 0; page < 1000; page++) {
    const before = found.size, answer = await askWhmcs(access, action, { ...values, limitstart: found.size, limitnum: PAGE }), rows = listOf(answer, outer, inner);
    for (const row of rows) found.set(Number(row.id), row);
    const total = Number(answer.totalresults ?? 0);
    if (found.size >= total) return { rows: [...found.values()], complete: true };
    if (found.size === before) break;
  }
  return { rows: [...found.values()], complete: false };
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
/** WHMCS keeps names and descriptions as HTML text. */
export const plain = (value: unknown, limit = 300) => String(value ?? "").replace(/<br\s*\/?>/gi, "\n").replace(/&(#\d{1,7}|#x[0-9a-f]{1,6}|[a-z]+);/gi, (whole, name: string) => {
  if (name[0] !== "#") return ENTITIES[name.toLowerCase()] ?? whole;
  const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1));
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
}).trim().slice(0, limit);
/** The day of a WHMCS time, or null for its 0000-00-00. */
export const dayOf = (value: unknown) => /^(?!0000)\d{4}-\d\d-\d\d/.exec(String(value ?? ""))?.[0] ?? null;
