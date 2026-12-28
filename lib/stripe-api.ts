import { request, type RequestOptions } from "node:https";
import { InvalidRecord } from "./invalid-record";
import { netProblem, publicLookup } from "./public-net";

/** Tests put their own server here. */
export const stripeTransport: { options: RequestOptions } = { options: { lookup: publicLookup } };
const VERSION = "2026-12-16.endive", LIMIT = 32 * 1024 * 1024;

type Settled = { id: string; amount: number; fee: number; currency: string };
type Refund = { id: string; amount: number; status: string | null; balance_transaction: Settled | string | null };
export type Charge = {
  id: string; amount: number; created: number; paid: boolean; captured: boolean; description: string | null; metadata: Record<string, string> | null;
  payment_intent: string | null; payment_method: string | null; balance_transaction: Settled | string | null; refunds?: { data: Refund[]; has_more?: boolean } | null;
};

/** A charge of Stripe itself. The amount is below zero, and above it when something is given back. */
export type FeeLine = { id: string; amount: number; currency: string; created: number; description: string | null };

/** Only a key that can do no more than what it was given. A full key could move money. */
export function stripeKeyProblem(key: string) {
  if (/^sk_/.test(key)) return "这是权限完整的 Stripe 密钥，请不要使用。请新建一个只读的受限密钥（rk_ 开头）";
  return /^rk_(live|test)_[A-Za-z0-9]{8,240}$/.test(key) ? "" : "Stripe 受限密钥应以 rk_live_ 开头";
}

/** Everything this program asks of Stripe is a reading of these two lists. */
function ask(key: string, list: "charges" | "balance_transactions", values: URLSearchParams): Promise<{ status: number; text: string }> {
  return new Promise((done, fail) => {
    const call = request(new URL(`https://api.stripe.com/v1/${list}?${values}`), { ...stripeTransport.options, method: "GET", signal: AbortSignal.timeout(60000),
      headers: { Authorization: "Bearer " + key, "Stripe-Version": VERSION, Accept: "application/json", "User-Agent": "OneLedger" } }, answer => {
      const parts: Buffer[] = []; let size = 0;
      answer.on("data", (part: Buffer) => { size += part.length; if (size > LIMIT) answer.destroy(Error("返回内容过大")); else parts.push(part); });
      answer.on("error", fail);
      answer.on("end", () => done({ status: answer.statusCode ?? 0, text: Buffer.concat(parts).toString("utf8") }));
    });
    call.on("error", fail);
    call.end();
  });
}
type Kinds = { charges: Charge; balance_transactions: FeeLine };
const EXTRA = { charges: ["data.balance_transaction", "data.refunds", "data.refunds.data.balance_transaction"].map(name => ["expand[]", name]), balance_transactions: [["type", "stripe_fee"]] };
async function onePage<K extends keyof Kinds>(key: string, list: K, since: number, after: string, limit: number): Promise<{ data: Kinds[K][]; has_more: boolean }> {
  const values = new URLSearchParams([["limit", String(limit)], ["created[gte]", String(since)], ...(after ? [["starting_after", after]] : []), ...EXTRA[list]]);
  let answer: Awaited<ReturnType<typeof ask>>;
  try { answer = await ask(key, list, values); }
  catch (error) { throw new InvalidRecord("没有连上 Stripe：" + (netProblem(error) || "网络错误")); }
  if (answer.status === 401) throw new InvalidRecord("Stripe 密钥不正确或已失效");
  if (answer.status === 403) throw new InvalidRecord("Stripe 密钥缺少权限。请把 Charges（含退款）和 Balance（含余额交易）设为只读");
  if (answer.status === 429) throw new InvalidRecord("Stripe 请求过于频繁，请稍后再同步");
  let data: { data?: Kinds[K][]; has_more?: boolean } | null;
  try { data = JSON.parse(answer.text); } catch { data = null; }
  if (answer.status !== 200 || !Array.isArray(data?.data)) throw new InvalidRecord(`Stripe 返回错误（HTTP ${answer.status}）`);
  return { data: data.data, has_more: Boolean(data.has_more) };
}
async function allOf<K extends keyof Kinds>(key: string, list: K, sinceDay: string): Promise<Kinds[K][]> {
  const found: Kinds[K][] = [], since = Math.floor(Date.parse(sinceDay + "T00:00:00Z") / 1000);
  for (let page = 0, after = ""; page < 1000; page++) {
    const { data, has_more } = await onePage(key, list, since, after, 100);
    found.push(...data);
    if (!has_more || !data.length) return found;
    after = data.at(-1)!.id;
  }
  throw new InvalidRecord("Stripe 的记录过多，请把同步起始日期改晚一些");
}
export const testStripe = async (key: string) => { await onePage(key, "charges", 0, "", 1); await onePage(key, "balance_transactions", 0, "", 1); };
/** Charges that brought in money since that day, newest first. */
export const listCharges = async (key: string, sinceDay: string) => (await allOf(key, "charges", sinceDay)).filter(c => c.paid && c.captured && settledOf(c));
/** What Stripe takes from the balance on its own, such as Radar, which costs for failed payments too. */
export const listFees = (key: string, sinceDay: string) => allOf(key, "balance_transactions", sinceDay);
export const settledOf = (r: { balance_transaction: Settled | string | null }) => r.balance_transaction && typeof r.balance_transaction === "object" ? r.balance_transaction : null;
