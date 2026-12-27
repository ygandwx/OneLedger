import type { OffsiteBackup } from "@prisma/client";
import { mkdtemp, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { backupDatabase } from "./backup";
import { db } from "./db";
import { settleNotices } from "./notices";
import { placeOf, putFile, removeFile, targetProblem, tryTarget, type DavConfig, type S3Config, type Target } from "./offsite-target";
import { sealFile } from "./seal";

export const OFFSITE_NOTICE = "异地备份", KEEP = 30;
export type Offsite = Pick<OffsiteBackup, "enabled" | "passphrase"> & { target: Target };
export const readOffsite = () => db.offsiteBackup.findUnique({ where: { id: 1 } });
export const targetOf = (row: Pick<OffsiteBackup, "kind" | "config" | "secret">) => ({ kind: row.kind, config: JSON.parse(row.config), secret: row.secret }) as Target;

function httpsUrl(value: string, what: string) {
  let url: URL;
  try { url = new URL(/^https?:\/\//i.test(value) ? value : "https://" + value); } catch { throw Error(`请填写有效的${what}`); }
  if (url.protocol !== "https:") throw Error(`${what}须以 https:// 开头`);
  if (url.username || url.password || url.search || url.hash || !url.hostname.includes(".") || /^[\d.]+$|^\[/.test(url.hostname)) throw Error(`请填写有效的${what}，不能是 IP 地址，也不要带用户名或参数`);
  return url;
}
/** Reads the form. Empty secrets keep the saved ones, unless they would then be sent to another service or account. */
export function readOffsiteForm(form: FormData, current: OffsiteBackup | null): Offsite {
  const field = (name: string) => String(form.get(name) ?? "").trim(), kind = field("kind"), typed = field("secret");
  let config: S3Config | DavConfig;
  if (kind === "S3") {
    const endpoint = httpsUrl(field("endpoint"), "服务地址"), region = field("region") || "auto", bucket = field("bucket"), prefix = field("prefix").replace(/^\/+|\/+$/g, ""), keyId = field("keyId");
    if (endpoint.pathname !== "/") throw Error("服务地址不要包含存储桶或路径");
    if (!/^[a-z0-9-]{1,40}$/.test(region)) throw Error("区域只能包含小写字母、数字和连字符");
    if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)) throw Error("请填写有效的存储桶名称");
    if (prefix.length > 200 || prefix.split("/").some(p => p === "." || p === "..")) throw Error("目录无效");
    if (!/^[\x21-\x7e]{1,200}$/.test(keyId)) throw Error("请填写 Access Key ID");
    config = { endpoint: endpoint.origin, region, bucket, prefix, keyId };
  } else if (kind === "WebDAV") {
    const url = httpsUrl(field("url"), "WebDAV 地址"), username = field("username");
    if (!username || username.length > 200 || username.includes(":")) throw Error("请填写 WebDAV 用户名");
    config = { url: url.href.replace(/\/*$/, "/"), username };
  } else throw Error("请选择存储类型");
  if (typed.length > 500) throw Error("密钥或密码过长，请核对");
  if (!typed && current && (current.kind !== kind || current.config !== JSON.stringify(config))) throw Error("更换了存储位置或账号，请重新填写密钥或密码");
  const secret = typed || current?.secret || "";
  if (!secret) throw Error(kind === "S3" ? "请填写 Secret Access Key" : "请填写 WebDAV 密码");
  const phrase = String(form.get("passphrase") ?? ""), passphrase = phrase || current?.passphrase || "";
  if (phrase && (phrase.length < 12 || phrase.length > 200 || phrase !== phrase.trim())) throw Error("备份口令须为 12 至 200 个字符，首尾不能是空格");
  if (phrase && phrase !== String(form.get("confirm") ?? "")) throw Error("两次输入的备份口令不一致");
  if (!passphrase) throw Error("请设置备份口令");
  return { enabled: form.get("enabled") === "on", passphrase, target: { kind, config, secret } as Target };
}
export async function saveOffsite({ enabled, passphrase, target }: Offsite) {
  const data = { enabled, passphrase, kind: target.kind, config: JSON.stringify(target.config), secret: target.secret, savedAt: new Date(), lastError: "", lastErrorAt: null };
  await db.offsiteBackup.upsert({ where: { id: 1 }, create: { id: 1, ...data }, update: data });
}

/** Tries the service and remembers a failure, so that it stays visible and is announced. */
export async function testOffsite(target: Target) {
  try { return await tryTarget(target); }
  catch (error) { await noteFailure(targetProblem(error)); throw error; }
}
const noteFailure = (lastError: string) => db.offsiteBackup.updateMany({ where: { id: 1 }, data: { lastError, lastErrorAt: new Date() } });

let running: Promise<string> | undefined;
async function upload(file?: string) {
  const row = await readOffsite();
  if (!row) throw Error("还没有设置异地备份");
  try {
    const root = join(resolve(process.env.DATA_DIR || "/data"), "backups"), source = file ?? await backupDatabase(), target = targetOf(row), place = placeOf(target), name = source + ".olb";
    const stage = await mkdtemp(join(root, ".sealing-"));
    let size: number;
    try {
      const path = join(stage, name), sealed = await sealFile(join(root, source), path, row.passphrase);
      await putFile(target, name, { path, ...sealed });
      size = sealed.size;
    } finally { await rm(stage, { recursive: true, force: true }); }
    await db.$transaction(async tx => {
      await tx.offsiteUpload.upsert({ where: { place_name: { place, name } }, create: { place, name }, update: { uploadedAt: new Date() } });
      await tx.offsiteBackup.update({ where: { id: 1 }, data: { lastAt: new Date(), lastName: name, lastSize: size, lastError: "", lastErrorAt: null } });
      await settleNotices(tx, OFFSITE_NOTICE, "1");
    });
    // Only files this ledger put there itself, and only once a newer one has arrived.
    for (const old of await db.offsiteUpload.findMany({ where: { place }, orderBy: { uploadedAt: "desc" }, skip: KEEP })) {
      try { await removeFile(target, old.name); await db.offsiteUpload.delete({ where: { id: old.id } }); }
      catch (error) { console.error("清理旧的异地备份失败", targetProblem(error)); break; }
    }
    return name;
  } catch (error) {
    const lastError = targetProblem(error);
    await noteFailure(lastError);
    throw Error(lastError);
  }
}
/** Encrypts a local backup and sends it off, one at a time. */
export function runOffsite(file?: string) { return running ??= upload(file).finally(() => { running = undefined; }); }
export async function nightlyBackup() {
  const file = await backupDatabase();
  if ((await readOffsite())?.enabled) await runOffsite(file);
}
/** What to say when copies are not arriving. Two days leave room for one missed night. */
export function offsiteProblem(row: OffsiteBackup | null, now = Date.now()) {
  if (!row?.enabled) return "";
  if (row.lastError) return "异地备份失败：" + row.lastError;
  return now - (row.lastAt ?? row.savedAt).getTime() > 2 * 86400000 ? "已超过两天没有成功的异地备份" : "";
}
