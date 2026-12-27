import { domainToASCII } from "node:url";
import { isIP } from "node:net";
import { connect } from "node:tls";
import type { Prisma } from "@prisma/client";
import { readField, readMoney, readReminderDays } from "./business";
import { validDate } from "./calendar";
import { db } from "./db";
import { ledgerDate } from "./expense-date";
import { InvalidRecord } from "./invalid-record";
import { settleNotices } from "./notices";
import { askWhois, getJson, netProblem, publicLookup } from "./public-net";

type Tx = Prisma.TransactionClient;
export const DOMAIN_NOTICE = "域名到期", CERTIFICATE_NOTICE = "证书到期";

/** A host name in the form used for lookups, or an empty string. */
export function hostName(input: string) {
  const name = domainToASCII(input.trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "").replace(/\.$/, "")).toLowerCase();
  return name.length <= 253 && !isIP(name) && /^([a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/.test(name) ? name : "";
}

export function readHosts(text: string) {
  const hosts = text.split(/[\s,，;；]+/).filter(Boolean).map(entry => {
    const [, address, digits] = /^(.*?)(?::(\d{1,5}))?$/.exec(entry.replace(/^https?:\/\//i, "").replace(/\/.*$/, ""))!;
    const host = hostName(address), port = Number(digits ?? 443);
    if (!host || port < 1 || port > 65535) throw new InvalidRecord("网址无效：" + entry.slice(0, 100));
    return { host, port };
  });
  const unique = [...new Map(hosts.map(h => [h.host + ":" + h.port, h])).values()];
  if (unique.length > 20) throw new InvalidRecord("每个域名最多检查 20 个网址");
  return unique;
}

export async function saveDomain(tx: Tx, id: string, form: FormData) {
  const old = id ? await tx.domain.findUniqueOrThrow({ where: { id } }) : null;
  const name = hostName(readField(form, "name")), entityId = readField(form, "entityId"), expiresOn = readField(form, "expiresOn") || null;
  if (!name) throw new InvalidRecord("请填写有效的域名，例如 example.com");
  if (expiresOn && !validDate(expiresOn)) throw new InvalidRecord("请填写有效的到期日期");
  if (old?.entityId !== entityId && !await tx.entity.count({ where: { id: entityId, archived: false } })) throw new InvalidRecord("请选择所属主体");
  if (await tx.domain.count({ where: { name, id: { not: id } } })) throw new InvalidRecord("已有这个域名：" + name + "。找不到时请查看已归档");
  const hosts = readHosts(readField(form, "hosts", 5000));
  const currency = readField(form, "renewalCurrency"), price = readField(form, "renewalPrice"), renewalPrice = price ? readMoney(price, currency) : null;
  const data = { name, entityId, expiresOn, renewalPrice, renewalCurrency: renewalPrice === null ? null : currency, loginAccount: readField(form, "loginAccount"), cloudflareAccount: readField(form, "cloudflareAccount"), registrar: readField(form, "registrar"), reminderDays: readReminderDays(readField(form, "reminderDays"), "30,7,1"), notes: readField(form, "notes", 20000), ...(old?.name !== name && { checkedAt: null, problem: "" }) };
  const saved = old ? await tx.domain.update({ where: { id }, data }) : await tx.domain.create({ data });
  if (old && old.expiresOn !== expiresOn) await settleNotices(tx, DOMAIN_NOTICE, id);
  for (const c of await tx.certificate.findMany({ where: { domainId: saved.id } })) if (!hosts.some(h => h.host === c.host && h.port === c.port)) await dropCertificate(tx, c.id);
  for (const h of hosts) await tx.certificate.upsert({ where: { domainId_host_port: { domainId: saved.id, ...h } }, create: { domainId: saved.id, ...h }, update: {} });
  return saved;
}
async function dropCertificate(tx: Tx, id: string) {
  await settleNotices(tx, CERTIFICATE_NOTICE, id);
  await tx.certificate.delete({ where: { id } });
}
export async function closeDomain(tx: Tx, id: string, remove: boolean, archived = true) {
  const { certificates } = await tx.domain.findUniqueOrThrow({ where: { id }, include: { certificates: true } });
  if (archived) { await settleNotices(tx, DOMAIN_NOTICE, id); for (const c of certificates) await settleNotices(tx, CERTIFICATE_NOTICE, c.id); }
  return remove ? tx.domain.delete({ where: { id } }) : tx.domain.update({ where: { id }, data: { archived } });
}

type Registration = { expiresOn: string; registrar: string };
type Rdap = { events?: { eventAction?: string; eventDate?: string }[]; entities?: { roles?: string[]; vcardArray?: [string, [string, unknown, string, unknown][]] }[] };
const day = (text: string) => { const at = new Date(text); return Number.isNaN(at.getTime()) ? "" : ledgerDate(at); };

export function readRdap(answer: Rdap): Registration {
  const registrar = answer.entities?.find(e => e.roles?.includes("registrar"))?.vcardArray?.[1]?.find(line => line[0] === "fn")?.[3];
  return { expiresOn: day(answer.events?.find(e => e.eventAction === "expiration")?.eventDate ?? ""), registrar: typeof registrar === "string" ? registrar.slice(0, 200) : "" };
}
export function readWhois(text: string): Registration {
  const line = (names: string) => new RegExp(`^[ \\t]*(?:${names})[ \\t]*:[ \\t]*(\\S.*?)[ \\t\\r]*$`, "im").exec(text)?.[1] ?? "";
  const expires = line("Registry Expiry Date|Registrar Registration Expiration Date|Expiration Time|Expiration Date|Expiry Date|Expiry|Expires On|Expires|Expire|Renewal Date|paid-till");
  // Dates without a time are the registry's own day.
  return { expiresOn: /^\d{4}-\d\d-\d\d(?:$|[^T\d]*$)/.test(expires) ? expires.slice(0, 10) : day(expires.replace(/\s*\(.*$/, "")), registrar: line("Registrar|Sponsoring Registrar|Registrar Name").slice(0, 200) };
}

let directory: { at: number; servers: Map<string, string> } | undefined;
async function rdapServer(ending: string) {
  if (!directory || Date.now() - directory.at > 86_400_000) {
    const list = await getJson("https://data.iana.org/rdap/dns.json") as { services: [string[], string[]][] };
    directory = { at: Date.now(), servers: new Map(list.services.flatMap(([endings, urls]) => { const url = urls.find(u => u.startsWith("https://")); return url ? endings.map((e): [string, string] => [e, url]) : []; })) };
  }
  return directory.servers.get(ending);
}
const missing = "注册局查不到这个域名。请填写主域名（例如 example.com，不带 www），或手动填写到期日";
/** Asks the registry of the ending: over RDAP where it has it, otherwise over WHOIS. */
async function lookUp(name: string): Promise<Registration> {
  const ending = name.split(".").at(-1)!, server = await rdapServer(ending);
  if (server) {
    const answer = await getJson(new URL("domain/" + name, server.endsWith("/") ? server : server + "/").href) as Rdap | null;
    if (!answer) throw new InvalidRecord(missing);
    return readRdap(answer);
  }
  const whois = /^whois:\s*(\S+)/im.exec(await askWhois("whois.iana.org", ending))?.[1];
  if (!whois) throw new InvalidRecord(`.${ending} 域名不提供到期日查询，请手动填写到期日`);
  const found = readWhois(await askWhois(whois, name));
  if (!found.expiresOn && !found.registrar) throw new InvalidRecord(missing);
  return found;
}

function readCertificate(host: string, port: number): Promise<{ expiresOn: string; issuer: string; problem: string }> {
  return new Promise((done, fail) => {
    // An expired or mismatched certificate is what we are here to report, so it is read rather than refused. Nothing is sent.
    const socket = connect({ host, port, servername: host, rejectUnauthorized: false, lookup: publicLookup }, () => {
      const certificate = socket.getPeerCertificate(), reason = socket.authorizationError as unknown;
      socket.destroy();
      const code = String((reason as Error)?.message ?? reason ?? "");
      if (!certificate?.valid_to) return fail(Error("没有返回证书"));
      const expired = new Date(certificate.valid_to) < new Date();
      done({ expiresOn: day(certificate.valid_to), issuer: [certificate.issuer?.O ?? certificate.issuer?.CN].flat().join("").slice(0, 200),
        problem: expired ? "证书已过期" : socket.authorized ? "" : /ALTNAME|altnames/i.test(code) ? "证书与网址不匹配" : "证书不受信任" });
    });
    socket.setTimeout(10000, () => socket.destroy(Error("timeout")));
    socket.on("error", fail);
  });
}

/** Looks up the registration and the certificates again. What cannot be reached keeps its last known date, with the reason. */
export async function checkDomain(id: string) {
  const domain = await db.domain.findUniqueOrThrow({ where: { id }, include: { certificates: true } });
  const problems: string[] = [], now = new Date();
  const registration = lookUp(domain.name).then(found => ({ found, problem: found.expiresOn ? "" : "注册局没有公开到期日，请手动填写" }),
    error => ({ found: null, problem: error instanceof InvalidRecord ? error.message : "暂时查不到：" + (netProblem(error) || (error instanceof Error ? error.message : "查询失败")) }));
  const certificates = Promise.all(domain.certificates.map(async c => {
    try { return { id: c.id, before: c.expiresOn, data: { ...await readCertificate(c.host, c.port), checkedAt: now } }; }
    catch (error) { return { id: c.id, before: c.expiresOn, data: { checkedAt: now, problem: netProblem(error) || "没有建立加密连接" } }; }
  }));
  const [{ found, problem }, checked] = await Promise.all([registration, certificates]);
  await db.$transaction(async tx => {
    const expiresOn = found?.expiresOn || domain.expiresOn;
    // Only while the name is unchanged: the answer belongs to the name that was asked about.
    const { count } = await tx.domain.updateMany({ where: { id, name: domain.name }, data: { checkedAt: now, problem, ...(found?.expiresOn && { expiresOn }), ...(found?.registrar && { registrar: found.registrar }) } });
    if (count && expiresOn !== domain.expiresOn) await settleNotices(tx, DOMAIN_NOTICE, id);
    for (const c of checked) {
      await tx.certificate.updateMany({ where: { id: c.id }, data: c.data });
      if ("expiresOn" in c.data && c.data.expiresOn !== c.before) await settleNotices(tx, CERTIFICATE_NOTICE, c.id);
    }
  });
  if (problem) problems.push(problem);
  for (const c of checked) if (c.data.problem) problems.push(domain.certificates.find(o => o.id === c.id)!.host + " " + c.data.problem);
  return problems;
}

export async function checkDomains() {
  for (const { id } of await db.domain.findMany({ where: { archived: false }, select: { id: true } })) {
    try { await checkDomain(id); } catch (error) { console.error("域名检查失败", error instanceof Error ? error.message : "未知错误"); }
  }
}

