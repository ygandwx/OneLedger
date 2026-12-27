import { createHash, createHmac } from "node:crypto";
import { createReadStream } from "node:fs";
import type { IncomingMessage } from "node:http";
import { request, type RequestOptions } from "node:https";
import { isIP } from "node:net";
import { netProblem, publicLookup } from "./public-net";

export type S3Config = { endpoint: string; region: string; bucket: string; prefix: string; keyId: string };
export type DavConfig = { url: string; username: string };
export type Target = { kind: "S3"; config: S3Config; secret: string } | { kind: "WebDAV"; config: DavConfig; secret: string };
type Body = { size: number; sha256: string; path?: string; data?: Buffer };
type Answer = { status: number; length: number | null; size: number; sha256: string; text: string };

/** Only public addresses with a valid certificate. Tests put their own server here. */
export const transport: { options: RequestOptions } = { options: { lookup: publicLookup } };
const hash = (data: string | Buffer) => createHash("sha256").update(data).digest("hex"), EMPTY = hash("");
const encode = (value: string) => encodeURIComponent(value).replace(/[!'()*]/g, c => "%" + c.charCodeAt(0).toString(16).toUpperCase());

/** AWS Signature Version 4 with every given header signed. */
export function signS3(method: string, url: URL, headers: Record<string, string>, { region, keyId }: Pick<S3Config, "region" | "keyId">, secret: string, now = new Date()): Record<string, string> {
  const time = now.toISOString().replace(/[-:]|\.\d+/g, ""), day = time.slice(0, 8), scope = `${day}/${region}/s3/aws4_request`;
  const all: Record<string, string> = Object.fromEntries(Object.entries({ ...headers, host: url.host, "x-amz-date": time }).map(([k, v]) => [k.toLowerCase(), v.trim()])), names = Object.keys(all).sort(), signed = names.join(";");
  const canonical = [method, url.pathname, "", ...names.map(n => `${n}:${all[n]}`), "", signed, all["x-amz-content-sha256"]].join("\n");
  const key = [day, region, "s3", "aws4_request"].reduce<string | Buffer>((k, part) => createHmac("sha256", k).update(part).digest(), "AWS4" + secret);
  const signature = createHmac("sha256", key).update(["AWS4-HMAC-SHA256", time, scope, hash(canonical)].join("\n")).digest("hex");
  return { ...all, authorization: `AWS4-HMAC-SHA256 Credential=${keyId}/${scope},SignedHeaders=${signed},Signature=${signature}` };
}
/** Alibaba, Tencent and Amazon want the bucket in the host name. Others, such as R2 and MinIO, take it in the path everywhere. */
export function s3Url({ endpoint, bucket, prefix }: S3Config, name: string) {
  const url = new URL(endpoint), inHost = /(^|\.)(aliyuncs\.com|myqcloud\.com|amazonaws\.com(\.cn)?)$/.test(url.hostname) && !bucket.includes(".");
  if (inHost) url.hostname = `${bucket}.${url.hostname}`;
  url.pathname = "/" + [...inHost ? [] : [bucket], ...prefix.split("/"), name].filter(Boolean).map(encode).join("/");
  return url;
}
const davUrl = ({ url }: DavConfig, name: string) => new URL(url + encode(name));
/** Backups are only ever cleaned up in the place they were put. */
export const placeOf = (target: Target) => target.kind === "S3" ? new URL("./", s3Url(target.config, "x")).href : target.config.url;

function send(method: string, url: URL, headers: Record<string, string>, body?: Body): Promise<Answer> {
  return new Promise((done, fail) => {
    if (url.protocol !== "https:" || isIP(url.hostname.replace(/^\[|\]$/g, ""))) return fail(Error("地址须为 https 域名"));
    const call = request(url, { ...transport.options, method, headers: { "User-Agent": "OneLedger", ...headers, ...(body ? { "Content-Length": String(body.size) } : {}) } });
    let answered = false;
    call.setTimeout(60000, () => call.destroy(Error("timeout")));
    call.on("response", (answer: IncomingMessage) => {
      answered = true;
      const sum = createHash("sha256"); let size = 0, text = "";
      answer.on("data", (part: Buffer) => { size += part.length; sum.update(part); if (text.length < 4000) text += part.toString("utf8", 0, 4000); });
      answer.on("error", fail);
      answer.on("end", () => { const length = answer.headers["content-length"]; done({ status: answer.statusCode ?? 0, length: length === undefined ? null : Number(length), size, sha256: sum.digest("hex"), text }); });
    });
    // A server may refuse and close before it has read the whole file. Its answer then says more than the broken pipe.
    call.on("error", error => setTimeout(() => { if (!answered) fail(error); }, 200));
    if (body?.path) createReadStream(body.path).on("error", error => call.destroy(error)).pipe(call); else call.end(body?.data);
  });
}
function call(target: Target, method: string, name: string, body?: Body) {
  if (target.kind === "WebDAV") return send(method, davUrl(target.config, name), { Authorization: "Basic " + Buffer.from(`${target.config.username}:${target.secret}`).toString("base64") }, body);
  const url = s3Url(target.config, name), { host: _, ...headers } = signS3(method, url, { "x-amz-content-sha256": body?.sha256 ?? EMPTY }, target.config, target.secret);
  return send(method, url, headers, body);
}
const S3_PROBLEMS: Record<string, string> = { SignatureDoesNotMatch: "密钥不正确，或区域填写有误", InvalidAccessKeyId: "Access Key ID 不存在", NoSuchBucket: "找不到存储桶", AccessDenied: "密钥没有访问这个存储桶的权限", RequestTimeTooSkewed: "服务器时间不准，请校准后重试", AuthorizationHeaderMalformed: "区域填写有误", PermanentRedirect: "服务地址与存储桶所在区域不符" };
function refusal(target: Target, { status, text }: Answer) {
  const code = target.kind === "S3" ? /<Code>([A-Za-z0-9.]{1,60})<\/Code>/.exec(text)?.[1] ?? "" : "";
  if (S3_PROBLEMS[code]) return Error(S3_PROBLEMS[code]);
  if (status >= 300 && status < 400) return Error("服务要求跳转到其他地址，请核对服务地址");
  if (status === 401) return Error(target.kind === "S3" ? "密钥不正确" : "用户名或密码不正确");
  const known: Record<number, string> = { 403: "没有写入权限", 404: "找不到目标目录", 405: "这个地址不支持上传", 409: "找不到目标目录", 413: "文件超过服务允许的大小", 507: "存储空间不足" };
  return Error(`${known[status] ?? "存储服务拒绝了请求"}（${code || status}）`);
}
/** Says in plain words what went wrong with a connection. */
export function targetProblem(error: unknown) {
  const { code = "", message = "" } = (error ?? {}) as { code?: string; message?: string };
  if (code === "EPRIVATE") return "服务地址不是公网地址";
  if (/CERT|SSL|TLS|SELF_SIGNED|UNABLE_TO/.test(code)) return "服务的 HTTPS 证书无效";
  return netProblem(error) || (/[\u4e00-\u9fff]/.test(message) ? message : "连接存储服务失败");
}
const ok = (status: number) => status >= 200 && status < 300;

/** Uploads, then asks the service what it has stored. Reading it back in full is the fallback for servers that do not tell the size. */
export async function putFile(target: Target, name: string, body: Body) {
  let answer = await call(target, "PUT", name, body);
  if (target.kind === "WebDAV" && [404, 409].includes(answer.status)) { await call(target, "MKCOL", ""); answer = await call(target, "PUT", name, body); }
  if (!ok(answer.status)) throw refusal(target, answer);
  const stored = await call(target, "HEAD", name);
  if (ok(stored.status) && stored.length !== null) { if (stored.length !== body.size) throw Error("上传后核对大小不一致，请重试"); return; }
  const whole = await call(target, "GET", name);
  if (!ok(whole.status) || whole.sha256 !== body.sha256) throw Error("上传后核对内容不一致，请重试");
}
export async function removeFile(target: Target, name: string) {
  const answer = await call(target, "DELETE", name);
  if (!ok(answer.status) && answer.status !== 404) throw refusal(target, answer);
}
/** Writes, reads back and removes a small file. Returns a remark when only the removal is refused. */
export async function tryTarget(target: Target) {
  const data = Buffer.from("OneLedger " + new Date().toISOString()), name = `oneledger-test-${Date.now()}.txt`, body = { data, size: data.length, sha256: hash(data) };
  await putFile(target, name, body);
  const back = await call(target, "GET", name);
  if (!ok(back.status) || back.sha256 !== body.sha256) throw Error("能上传，但读回的内容不一致");
  try { await removeFile(target, name); return ""; } catch { return `没有删除权限，旧备份和测试文件 ${name} 需要您自己清理`; }
}
