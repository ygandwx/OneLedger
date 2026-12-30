import { createHash, randomUUID } from "node:crypto";
import type { Card, Expense, Prisma, WhmcsPayment, WhmcsSite } from "@prisma/client";
import { accountCurrency } from "./account-currencies";
import { readField } from "./business";
import { addDays, todayLocal, validDate } from "./calendar";
import { db } from "./db";
import { InvalidRecord } from "./invalid-record";
import { convertMinor, isCurrency, isFiat, MoneyDecimal, toMinor } from "./money";
import { settleNotices } from "./notices";
import { isWallet } from "./payment";
import { lookupRate, syncCoins, syncRates } from "./rates";
import { closedCardStatuses } from "./records";
import { type FeeLine, listCharges, listFees, stripeKeyProblem, testStripe } from "./stripe-api";
import { matchCharges, plainAmount } from "./stripe-match";
import { askWhmcs, dayOf, listAll, listOf, NotWhmcs, plain, Refused, siteUrl, type Row } from "./whmcs-api";
import { amountText, chargedFee, FEE_SOURCES, INTERVALS, oddFee, OPEN_STATES, ratedFee, readLog, showAmount } from "./whmcs-terms";
import { releaseEntries, settleLinked } from "./terms";

type Tx = Prisma.TransactionClient;
export const WHMCS_NOTICE = "WHMCS 同步";
const PENDING = "待入账", BOOKED = "已入账", IGNORED = "已忽略";

export async function saveSite(tx: Tx, id: string, form: FormData, today: string) {
  const old = id ? await tx.whmcsSite.findUniqueOrThrow({ where: { id } }) : null;
  const url = siteUrl(readField(form, "url", 300)), entityId = readField(form, "entityId"), websiteId = readField(form, "websiteId") || null, categoryId = readField(form, "categoryId"), startOn = readField(form, "startOn"), everyHours = Number(readField(form, "everyHours"));
  if (old?.entityId !== entityId && !await tx.entity.count({ where: { id: entityId, archived: false } })) throw new InvalidRecord("请选择归属主体");
  if (websiteId && !await tx.website.count({ where: { id: websiteId } })) throw new InvalidRecord("请选择有效的网站");
  if (!await tx.category.count({ where: { id: categoryId, kind: "收入" } })) throw new InvalidRecord("请选择收入分类");
  if (!validDate(startOn) || startOn > today) throw new InvalidRecord("请填写有效的起始日期，且不能晚于今天");
  if (!INTERVALS.some(([hours]) => hours === everyHours)) throw new InvalidRecord("请选择同步频率");
  const identifier = readField(form, "identifier", 200), secret = readField(form, "secret", 200) || old?.secret || "", accessKey = form.get("dropAccessKey") === "on" ? "" : readField(form, "accessKey", 200) || old?.accessKey || "";
  if (!identifier || !secret) throw new InvalidRecord("请填写接口标识和密钥");
  // The saved secrets belong to the site they were typed for.
  if (old && new URL(old.url).host !== new URL(url).host && !readField(form, "secret", 200)) throw new InvalidRecord("更换网站后，请重新填写接口密钥");
  const stripeKey = form.get("dropStripeKey") === "on" ? "" : readField(form, "stripeKey", 300) || old?.stripeKey || "", keyProblem = stripeKey && stripeKeyProblem(stripeKey);
  if (keyProblem) throw new InvalidRecord(keyProblem);
  if (!stripeKey && id && await tx.whmcsGateway.count({ where: { siteId: id, feeFrom: "Stripe" } })) throw new InvalidRecord("有支付方式以 Stripe 实收为准，请先改掉再清除 Stripe 密钥");
  if (await tx.whmcsSite.count({ where: { url, id: { not: id } } })) throw new InvalidRecord("已经添加过这个 WHMCS 网站");
  if (old && old.url !== url && await tx.whmcsPayment.count({ where: { siteId: id } })) {
    // The numbers of another installation would be taken for changes to the payments already here.
    if (new URL(old.url).host !== new URL(url).host) throw new InvalidRecord("已同步过数据，不能改成另一个网站。请另外添加一个站点");
  }
  const data = { name: readField(form, "name", 100) || new URL(url).host.replace(/^www\./, ""), url, entityId, websiteId, categoryId, startOn, everyHours, autoBook: form.get("autoBook") === "on", feeItem: readField(form, "feeItem", 100) || "Payment Processing Fee", identifier, secret, accessKey, stripeKey, stripeFees: form.get("stripeFees") === "on" };
  return old ? tx.whmcsSite.update({ where: { id }, data }) : tx.whmcsSite.create({ data });
}

/** Finds the folder WHMCS is in when the address points below it, for example at the folder of its admin pages. */
async function locate(site: WhmcsSite): Promise<WhmcsSite> {
  let first: unknown;
  for (let url = site.url; ; url = url.slice(0, url.lastIndexOf("/"))) {
    let problem: Error | undefined;
    try { await askWhmcs({ ...site, url }, "GetPaymentMethods"); } catch (error) { problem = error as Error; }
    if (url === site.url) { if (!problem) return site; if (!(problem instanceof NotWhmcs)) throw problem; }
    // Further up only an answer from WHMCS itself counts, though it may be a refusal.
    else if (!problem || problem instanceof Refused) {
      if (await db.whmcsSite.count({ where: { url, id: { not: site.id } } })) throw new InvalidRecord(`WHMCS 的地址是 ${url}，这个网站已经添加过`);
      const found = await db.whmcsSite.update({ where: { id: site.id }, data: { url } });
      if (problem) throw new InvalidRecord(`地址已自动改为 ${url}。${problem.message}`);
      return found;
    }
    first ??= problem;
    if (new URL(url).origin === url) throw first;
  }
}
const LOGGED = 30;
async function note(id: string, what: string, ok: boolean, text: string) {
  await db.$transaction(async tx => {
    const site = await tx.whmcsSite.findUnique({ where: { id }, select: { log: true } });
    if (site) await tx.whmcsSite.update({ where: { id }, data: { lastError: ok ? "" : text, log: JSON.stringify([{ at: new Date().toISOString(), what, ok, text }, ...readLog(site.log)].slice(0, LOGGED)) } });
    if (site && ok && what !== TEST) await settleNotices(tx, WHMCS_NOTICE, id);
  });
}
const TEST = "测试连接";
const reasonOf = (error: unknown) => error instanceof InvalidRecord ? error.message : "同步时出错，请稍后重试";

/** Asks for everything a sync needs, so that a missing permission shows up at once. */
export async function testSite(given: WhmcsSite) {
  try { const text = await tryOut(given); await note(given.id, TEST, true, text); return text; }
  catch (error) { await note(given.id, TEST, false, reasonOf(error)); throw error; }
}
async function tryOut(given: WhmcsSite) {
  const site = await locate(given);
  const methods = await askWhmcs(site, "GetPaymentMethods");
  await askWhmcs(site, "GetCurrencies");
  const [clients, invoices] = [await askWhmcs(site, "GetClients", { limitnum: 1 }), await askWhmcs(site, "GetInvoices", { limitnum: 1, orderby: "id", order: "desc" })];
  // Asked about records that exist where possible: some versions answer "not found" before they check the permission.
  const invoice = listOf(invoices, "invoices", "invoice")[0], client = listOf(clients, "clients", "client")[0];
  if (invoice) await askWhmcs(site, "GetInvoice", { invoiceid: Number(invoice.id) });
  if (client) await askWhmcs(site, "GetClientsDetails", { clientid: Number(client.id) });
  await askWhmcs(site, "GetTransactions", { transid: "oneledger-test" });
  await saveGateways(db, site.id, methods, []);
  if (site.stripeKey) await testStripe(site.stripeKey);
  return `${site.url === given.url ? "" : `地址已自动改为 ${site.url}，`}共 ${Number(invoices.totalresults ?? 0)} 份账单、${Number(clients.totalresults ?? 0)} 个客户${site.stripeKey ? "，Stripe 连接正常" : ""}`;
}
async function saveGateways(tx: Tx, siteId: string, answer: Row, used: string[]) {
  const known = new Map((await tx.whmcsGateway.findMany({ where: { siteId } })).map(g => [g.module, g]));
  const names = new Map(listOf(answer, "paymentmethods", "paymentmethod").map(m => [String(m.module ?? ""), plain(m.displayname, 100)]));
  for (const module of used) if (!names.has(module)) names.set(module, known.get(module)?.name ?? (module || "未注明"));
  for (const [module, name] of names) {
    const old = known.get(module);
    if (!old) await tx.whmcsGateway.create({ data: { siteId, module, name: name || module } });
    else if (name && old.name !== name) await tx.whmcsGateway.update({ where: { id: old.id }, data: { name } });
  }
}
export async function saveGatewayCards(tx: Tx, siteId: string, form: FormData) {
  const usable = new Set((await receivingAccounts(tx)).map(c => c.id)), site = await tx.whmcsSite.findUniqueOrThrow({ where: { id: siteId } });
  for (const gateway of await tx.whmcsGateway.findMany({ where: { siteId } })) {
    const cardId = readField(form, "card:" + gateway.id) || null;
    if (cardId && cardId !== gateway.cardId && !usable.has(cardId)) throw new InvalidRecord(`请为「${gateway.name}」选择有效的收款账户`);
    const feeFrom = readField(form, "from:" + gateway.id) || gateway.feeFrom, rated = feeFrom === "费率";
    if (!FEE_SOURCES.some(([value]) => value === feeFrom)) throw new InvalidRecord("请选择手续费计算方式");
    if (feeFrom === "Stripe" && !site.stripeKey) throw new InvalidRecord("请先在下方填写 Stripe 密钥并保存，再选择以 Stripe 实收为准");
    // Read again on the way back, so that what was booked in between is noticed.
    if (gateway.feeFrom === "Stripe" && feeFrom !== "Stripe") await tx.whmcsPayment.updateMany({ where: { siteId, OR: [{ gatewayAs: gateway.module }, { gatewayAs: "", gateway: gateway.module }] }, data: { actualCurrency: "", actualAmount: "", actualFee: "" } });
    // Fees typed before were in the other currency.
    if (feeFrom !== gateway.feeFrom && [feeFrom, gateway.feeFrom].includes("Stripe")) await tx.whmcsPayment.updateMany({ where: { siteId, feeAs: { not: "" }, AND: [waitingPayments, { OR: [{ gatewayAs: gateway.module }, { gatewayAs: "", gateway: gateway.module }] }] }, data: { feeAs: "" } });
    // A rate that is not in use is kept, so that switching back does not lose it.
    const feeRate = rated ? readField(form, "rate:" + gateway.id, 20) : gateway.feeRate, feeFixed = rated ? readField(form, "fixed:" + gateway.id, 20) : gateway.feeFixed;
    if (rated && (feeRate && (!/^\d{1,2}(\.\d{1,4})?$/.test(feeRate) || Number(feeRate) > 50) || feeFixed && !/^\d{1,6}(\.\d{1,2})?$/.test(feeFixed) || !(Number(feeRate) + Number(feeFixed)))) throw new InvalidRecord(`请填写「${gateway.name}」的费率，例如 3.4，每笔固定金额例如 0.3`);
    const data = { cardId, feeFrom, feeRate, feeFixed };
    if (differs(gateway, data)) await tx.whmcsGateway.update({ where: { id: gateway.id }, data });
  }
}
/** A credit card pays money out; nothing arrives on it. */
export const receivingAccounts = (reader: Tx = db) => reader.card.findMany({ where: { archived: false, status: { notIn: closedCardStatuses }, type: { not: "信用卡" } }, include: { bank: true, entity: true }, orderBy: [{ bank: { name: "asc" } }, { name: "asc" }] });

const stampOf = (row: Row, keys: string[]) => createHash("sha256").update(JSON.stringify(keys.map(k => row[k] ?? ""))).digest("hex").slice(0, 24);
const INVOICE_KEYS = ["date", "duedate", "datepaid", "subtotal", "credit", "tax", "tax2", "total", "status", "paymentmethod", "updated_at"];
type Result = { invoices: number; payments: number; booked: number; waiting: number };
export const syncText = (r: Result) => `新增 ${r.invoices} 份账单、${r.payments} 笔收付款` + (r.booked ? `，自动入账 ${r.booked} 笔` : "") + `，待入账 ${r.waiting} 笔`;
const running = new Map<string, Promise<Result>>();
/** Pressing the button while the hourly run is busy waits for that run. */
export function syncSite(id: string, budget = 45000, what = "手动同步") {
  const busy = running.get(id);
  if (busy) return busy;
  const run = (async () => {
    const site = await db.whmcsSite.findUniqueOrThrow({ where: { id } });
    await db.whmcsSite.update({ where: { id }, data: { lastTriedAt: new Date() } });
    try {
      const result = await pull(site.lastSyncAt ? site : await locate(site), Date.now() + budget);
      await db.whmcsSite.update({ where: { id }, data: { lastSyncAt: new Date() } });
      await note(id, what, true, syncText(result));
      return result;
    } catch (error) {
      await note(id, what, false, reasonOf(error));
      throw error;
    }
  })().finally(() => running.delete(id));
  running.set(id, run);
  return run;
}

async function pull(site: WhmcsSite, deadline: number): Promise<Result> {
  const siteId = site.id, start = site.startOn;
  const methods = await askWhmcs(site, "GetPaymentMethods"), currencies = new Map(listOf(await askWhmcs(site, "GetCurrencies"), "currencies", "currency").map(c => [Number(c.id), String(c.code ?? "").toUpperCase()]));
  const clients = await listAll(site, "GetClients", "clients", "client"), invoices = await listAll(site, "GetInvoices", "invoices", "invoice", { orderby: "id", order: "desc" }), payments = await listAll(site, "GetTransactions", "transactions", "transaction");
  if (!invoices.complete || !payments.complete) throw new InvalidRecord("WHMCS 没有给出全部账单或交易记录，这次没有更新，请稍后重试");

  const received = new Map<number, { in: InstanceType<typeof MoneyDecimal>; out: InstanceType<typeof MoneyDecimal> }>();
  for (const p of payments.rows) {
    const sum = received.get(Number(p.invoiceid)) ?? { in: new MoneyDecimal(0), out: new MoneyDecimal(0) };
    received.set(Number(p.invoiceid), { in: sum.in.plus(amountText(p.amountin)), out: sum.out.plus(amountText(p.amountout)) });
  }
  const invoiceCurrency = new Map<number, string>(), clientCurrency = new Map<number, string>();
  for (const i of invoices.rows) { const code = String(i.currencycode ?? "").toUpperCase(); invoiceCurrency.set(Number(i.id), code); if (!clientCurrency.has(Number(i.userid))) clientCurrency.set(Number(i.userid), code); }
  const allInvoices = invoices.rows.map(i => ({ remoteId: Number(i.id), number: plain(i.invoicenum, 100), clientId: Number(i.userid) || 0, issuedOn: dayOf(i.date) ?? "", dueOn: dayOf(i.duedate), paidOn: dayOf(i.datepaid), status: String(i.status ?? ""), currency: invoiceCurrency.get(Number(i.id))!,
    total: amountText(i.total), credit: amountText(i.credit), received: received.get(Number(i.id))?.in.toFixed() ?? "0", refunded: received.get(Number(i.id))?.out.toFixed() ?? "0", gateway: String(i.paymentmethod ?? ""), gone: false, stamp: stampOf(i, INVOICE_KEYS) }));
  const recent = payments.rows.filter(p => (dayOf(p.date) ?? "") >= start && (Number(p.amountin) || Number(p.amountout)));
  for (const clientid of new Set(recent.filter(p => !currencies.get(Number(p.currency)) && !invoiceCurrency.get(Number(p.invoiceid)) && !clientCurrency.get(Number(p.userid)) && Number(p.userid)).map(p => Number(p.userid)))) {
    const answer = await askWhmcs(site, "GetClientsDetails", { clientid }), client = (answer.client ?? answer) as Row;
    clientCurrency.set(clientid, String(client.currency_code ?? "").toUpperCase());
  }
  // Refunds noted by hand do not name their payment. An invoice paid once leaves no doubt.
  const refundOf = (p: Row) => { if (Number(p.refundid) || !Number(p.amountout) || !Number(p.invoiceid)) return Number(p.refundid) || 0; const paid = payments.rows.filter(x => Number(x.invoiceid) === Number(p.invoiceid) && Number(x.amountin)); return paid.length === 1 ? Number(paid[0].id) : 0; };
  const wantedPayments = recent.map(p => ({ remoteId: Number(p.id), invoiceId: Number(p.invoiceid) || 0, clientId: Number(p.userid) || 0, refundOf: refundOf(p), date: dayOf(p.date)!, gateway: String(p.gateway ?? ""), transid: plain(p.transid, 200), description: plain(p.description),
    currency: currencies.get(Number(p.currency)) || invoiceCurrency.get(Number(p.invoiceid)) || clientCurrency.get(Number(p.userid)) || "", amountIn: amountText(p.amountin), amountOut: amountText(p.amountout), fee: amountText(p.fees) }));

  const added = await db.$transaction(async tx => {
    // The site can have been deleted while the answers were on their way.
    if (!await tx.whmcsSite.count({ where: { id: siteId } })) throw new InvalidRecord("这个站点已被删除");
    // One that renewed a lease is followed whatever the start date, so that it is not used again and its refund is noticed.
    const renewed = new Set((await tx.whmcsInvoice.findMany({ where: { siteId, renewals: { some: {} } }, select: { remoteId: true } })).map(i => i.remoteId));
    const wantedInvoices = allInvoices.filter(i => renewed.has(i.remoteId) || (i.status !== "Draft" && (i.issuedOn >= start || OPEN_STATES.includes(i.status) || (i.paidOn !== null && i.paidOn >= start))));
    await saveGateways(tx, siteId, methods, [...new Set([...wantedPayments.map(p => p.gateway), ...wantedInvoices.map(i => i.gateway)])]);
    await storeClients(tx, siteId, clients.rows);
    const [oldInvoices, oldPayments] = [await tx.whmcsInvoice.findMany({ where: { siteId } }), await tx.whmcsPayment.findMany({ where: { siteId } })];

    const invoicesHere = new Map(oldInvoices.map(i => [i.remoteId, i])), listed = new Set(invoices.rows.map(i => Number(i.id)));
    const newInvoices = wantedInvoices.filter(i => !invoicesHere.has(i.remoteId));
    await tx.whmcsInvoice.createMany({ data: newInvoices.map(i => ({ ...i, siteId })) });
    for (const i of wantedInvoices) { const old = invoicesHere.get(i.remoteId); if (old && differs(old, i)) await tx.whmcsInvoice.update({ where: { id: old.id }, data: i }); }
    const kept = new Set(wantedInvoices.map(i => i.remoteId)), dropped = oldInvoices.filter(i => !kept.has(i.remoteId));
    await tx.whmcsInvoice.updateMany({ where: { id: { in: dropped.filter(i => !listed.has(i.remoteId) && !i.gone).map(i => i.id) } }, data: { gone: true } });
    await tx.whmcsInvoice.deleteMany({ where: { id: { in: dropped.filter(i => listed.has(i.remoteId)).map(i => i.id) } } });

    const paymentsHere = new Map(oldPayments.map(p => [p.remoteId, p])), newPayments = wantedPayments.filter(p => !paymentsHere.has(p.remoteId));
    await tx.whmcsPayment.createMany({ data: newPayments.map(p => ({ ...p, siteId })) });
    const byRecord = new Set((await tx.whmcsGateway.findMany({ where: { siteId, feeFrom: "WHMCS" } })).map(g => g.module));
    for (const p of wantedPayments) {
      const old = paymentsHere.get(p.remoteId);
      if (!old || !differs(old, p)) continue;
      const changes = old.state === BOOKED ? ([["日期", old.date, p.date], ["收款", old.amountIn, p.amountIn], ["退款", old.amountOut, p.amountOut], ["手续费", old.fee, byRecord.has(methodOf({ ...p, gatewayAs: old.gatewayAs })) && !old.feeAs ? p.fee : old.fee], ["币种", old.currency, p.currency]] as const).filter(([, was, is]) => was !== is) : [];
      await tx.whmcsPayment.update({ where: { id: old.id }, data: { ...p, ...(changes.length && { alert: "WHMCS 里已修改：" + changes.map(([what, was, is]) => `${what} ${was || "空"} → ${is || "空"}`).join("，") }) } });
    }
    const current = new Set(wantedPayments.map(p => p.remoteId)), there = new Set(payments.rows.map(p => Number(p.id))), missing = oldPayments.filter(p => !current.has(p.remoteId));
    await tx.whmcsPayment.updateMany({ where: { id: { in: missing.filter(p => p.state === BOOKED && !there.has(p.remoteId)).map(p => p.id) } }, data: { alert: "WHMCS 里已删除这笔交易" } });
    await tx.whmcsPayment.deleteMany({ where: { id: { in: missing.filter(p => p.state !== BOOKED).map(p => p.id) } } });
    return { invoices: newInvoices.length, payments: newPayments.length };
  }, { timeout: 60000, maxWait: 20000 });

  await fetchItems(site, deadline);
  // Trouble with Stripe does not hold up the rest, and is told at the end.
  const trouble = await fetchActuals(site).then(() => fetchFees(site)).then(() => null, (error: unknown) => error);
  let booked = 0;
  if (site.autoBook) booked = await bookReady(siteId);
  if (trouble) throw trouble instanceof InvalidRecord ? new InvalidRecord("WHMCS 已同步，但 " + trouble.message) : trouble;
  return { ...added, booked, waiting: await db.whmcsPayment.count({ where: { siteId, state: PENDING } }) };
}
const differs = (old: object, next: object) => Object.entries(next).some(([key, value]) => (old as Row)[key] !== value);

async function storeClients(tx: Tx, siteId: string, rows: Row[]) {
  const known = new Map((await tx.whmcsClient.findMany({ where: { siteId } })).map(c => [c.remoteId, c]));
  const customers = new Map<string, string[]>();
  for (const c of await tx.customer.findMany({ where: { email: { not: "" } }, select: { id: true, email: true } })) for (const email of c.email.toLowerCase().split(/[\s,;，；、]+/).filter(Boolean)) customers.set(email, [...customers.get(email) ?? [], c.id]);
  for (const row of rows) {
    const data = { name: plain([row.firstname, row.lastname].filter(Boolean).join(" "), 200) || "客户 " + row.id, company: plain(row.companyname, 200), email: plain(row.email, 200) }, old = known.get(Number(row.id));
    if (old && !differs(old, data)) continue;
    const same = customers.get(data.email.toLowerCase()) ?? [];
    // Matched once, when first seen. What someone chose by hand afterwards stays.
    if (old) await tx.whmcsClient.update({ where: { id: old.id }, data });
    else await tx.whmcsClient.create({ data: { ...data, siteId, remoteId: Number(row.id), customerId: data.email && same.length === 1 ? same[0] : null } });
  }
}

/** The lines of each invoice take one request apiece. What does not fit in the time left is fetched by the next run, newest first. */
async function fetchItems(site: WhmcsSite, deadline: number) {
  const waiting = (await db.whmcsInvoice.findMany({ where: { siteId: site.id, gone: false }, select: { id: true, remoteId: true, stamp: true, itemStamp: true }, orderBy: { remoteId: "desc" } })).filter(i => i.stamp !== i.itemStamp);
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let next = waiting.shift(); next && Date.now() < deadline; next = waiting.shift()) {
      const items = listOf(await askWhmcs(site, "GetInvoice", { invoiceid: next.remoteId }), "items", "item").map(i => ({ text: plain(i.description, 1000), amount: amountText(i.amount) }));
      await db.whmcsInvoice.updateMany({ where: { id: next.id }, data: { items: JSON.stringify(items), itemStamp: next.stamp } });
    }
  }));
}

const CHANGED = "Stripe 的实收已变动", UNLIKE = "入账金额和 Stripe 实收不同";
/** What Stripe says arrived for the payments that go by its records. */
async function fetchActuals(site: WhmcsSite) {
  const modules = (await db.whmcsGateway.findMany({ where: { siteId: site.id, feeFrom: "Stripe" } })).map(g => g.module);
  if (!modules.length || !site.stripeKey) return;
  const payments = (await db.whmcsPayment.findMany({ where: { siteId: site.id }, include: { expense: true }, orderBy: { date: "asc" } })).filter(p => modules.includes(methodOf(p)));
  if (!payments.length) return;
  const actuals = matchCharges(payments, await listCharges(site.stripeKey, addDays(payments[0].date, -3)));
  await db.$transaction(async tx => {
    for (const p of payments) {
      const actual = actuals.get(p.id);
      if (!actual || !differs(p, actual)) continue;
      const now = `${showAmount(actual.actualAmount, actual.actualCurrency)}，扣费 ${p.actualAmount ? showAmount(p.actualFee, "") + " → " : ""}${showAmount(actual.actualFee, "")}`, fits = entryFits(p, actual);
      const said = p.state !== BOOKED ? "" : p.actualAmount && (!fits || p.linked || p.actualFee !== actual.actualFee) ? `${CHANGED}：${showAmount(p.actualAmount, p.actualCurrency)} → ${now}` : fits ? "" : `${UNLIKE}：Stripe 为 ${now}。要改用 Stripe 的数据，请撤销后重新入账`;
      // What was pointed out may have settled itself, for example once WHMCS knows of the refund as well.
      const settled = !said && fits && [CHANGED, UNLIKE].some(start => p.alert.startsWith(start));
      await tx.whmcsPayment.update({ where: { id: p.id }, data: { ...actual, ...((said || settled) && { alert: said }) } });
    }
  }, { timeout: 60000, maxWait: 20000 });
}
/** One entry a month for what Stripe charges on its own. It grows while the month runs, until someone changes or removes it. */
async function fetchFees(site: WhmcsSite) {
  if (!site.stripeKey || !site.stripeFees) return;
  const gateway = await db.whmcsGateway.findFirst({ where: { siteId: site.id, feeFrom: "Stripe", cardId: { not: null } }, orderBy: { module: "asc" } }), card = gateway?.cardId ? (await receivingAccounts()).find(c => c.id === gateway.cardId) : null;
  if (!card) return;
  const months = new Map<string, FeeLine[]>();
  // Whole months, wherever in a month the reading of invoices begins, so that an entry always stands for the same lines.
  for (const line of await listFees(site.stripeKey, site.startOn.slice(0, 8) + "01")) { const key = new Date(line.created * 1000).toISOString().slice(0, 7) + " " + line.currency.toUpperCase(); months.set(key, [...months.get(key) ?? [], line]); }
  const category = await db.category.findFirst({ where: { id: "cat-fees" } }) ?? await db.category.findFirstOrThrow({ where: { kind: "支出" } });
  for (const [key, unsorted] of [...months].sort(([a], [b]) => a.localeCompare(b))) {
    const [month, currency] = key.split(" "), lines = unsorted.sort((a, b) => a.created - b.created || a.id.localeCompare(b.id)), bookedCurrency = accountCurrency(card, currency), where = { siteId_month_currency: { siteId: site.id, month, currency } };
    if (!isCurrency(currency)) continue;
    const costOf = (some: FeeLine[]) => plainAmount(-some.reduce((all, l) => all + l.amount, 0), currency), amount = costOf(lines);
    if (Number(amount) <= 0 || (await db.stripeFee.findUnique({ where }))?.amount === amount) continue;
    /** What the entry says with these lines in it. */
    const entryFor = async (some: FeeLine[]) => {
      const date = new Date(some.at(-1)!.created * 1000).toISOString().slice(0, 10), wanted = { date, from: currency, to: bookedCurrency }, rate = currency === bookedCurrency ? "1" : (await ratesFor([wanted])).get(rateKey(wanted));
      if (!rate) throw new InvalidRecord(`缺少 ${date} ${currency} 兑 ${bookedCurrency} 的汇率，${month} 的 Stripe 平台费没有记录`);
      const originalAmount = toMinor(costOf(some), currency);
      return { date, originalAmount, bookedAmount: convertMinor(originalAmount, currency, bookedCurrency, rate), notes: `Stripe ${month} 另外收取的费用，共 ${some.length} 次：${[...new Set(some.map(l => (l.description ?? "").replace(/\s*\(.*$/, "") || "未注明"))].join("、").slice(0, 300)}。失败的交易也会收取` };
    };
    const now = await entryFor(lines), known = await db.stripeFee.findUnique({ where, include: { expense: true } });
    // A site that was removed and added again finds its entries by the first line of the month.
    const entry = known ? known.expense : await db.expense.findFirst({ where: { orderNumber: lines[0].id, ownerId: site.entityId, kind: "支出", refundOfId: null } });
    let changes: Partial<typeof now> | null = null;
    if (entry && !entry.deleted && entry.originalCurrency === currency && entry.bookedCurrency === bookedCurrency) {
      // It was written with the first so many lines. What someone has changed since stays, and an amount changed by hand is not touched at all.
      const count = lines.findLastIndex((_, i) => toMinor(costOf(lines.slice(0, i + 1)), currency) === entry.originalAmount) + 1, before = count ? await entryFor(lines.slice(0, count)) : null;
      if (before && before.bookedAmount === entry.bookedAmount && (!known || toMinor(known.amount, currency) === entry.originalAmount))
        changes = { originalAmount: now.originalAmount, bookedAmount: now.bookedAmount, ...(entry.date === before.date && { date: now.date }), ...(entry.notes === before.notes && { notes: now.notes }) };
    }
    await db.$transaction(async tx => {
      const made = known || entry ? null : await tx.expense.create({ data: { ...now, kind: "支出", cardId: card.id, walletId: isWallet(card.type) ? card.id : null, payerId: card.entityId, ownerId: site.entityId, websiteId: site.websiteId, categoryId: category.id, originalCurrency: currency, bookedCurrency, counterparty: "Stripe", orderNumber: lines[0].id, status: "已入账", invoiceStatus: "未取得" } });
      if (changes) await tx.expense.updateMany({ where: { id: entry!.id, deleted: false, originalAmount: entry!.originalAmount }, data: changes });
      await tx.stripeFee.upsert({ where, create: { siteId: site.id, month, currency, amount, expenseId: made?.id ?? entry?.id ?? null }, update: { amount } });
    });
  }
}
/** Whether the entry written for a payment holds what Stripe says. One that was there before is nobody's doing here. */
function entryFits(p: Pick<WhmcsPayment, "linked"> & { expense: Expense | null }, actual: Pick<WhmcsPayment, "actualCurrency" | "actualAmount">) {
  if (p.linked || !p.expense || p.expense.deleted) return true;
  const amount = minor(actual.actualAmount, actual.actualCurrency), held = p.expense.originalAmount < 0n ? -p.expense.originalAmount : p.expense.originalAmount;
  // A refund is a rounded share.
  return p.expense.originalCurrency === actual.actualCurrency && amount !== null && held - amount <= 1n && amount - held <= 1n;
}
/** A payment as it counts for the ledger. A gateway may charge in another currency than the invoice. */
export const countedAs = <T extends WhmcsPayment>(p: T, feeFrom: string | undefined): T => feeFrom !== "Stripe" || !p.actualAmount ? p
  : { ...p, currency: p.actualCurrency, fee: p.actualFee, ...(Number(p.amountOut) > 0 ? { amountOut: p.actualAmount } : { amountIn: p.actualAmount }) };
/** The way it was really paid: what someone corrected here goes before what WHMCS says. */
export const methodOf = (p: Pick<WhmcsPayment, "gateway" | "gatewayAs">) => p.gatewayAs || p.gateway;
type Pending = WhmcsPayment & { site: WhmcsSite; expense: { deleted: boolean } | null };
export type Suggested = { cardId: string; categoryId: string; problem: string; duplicate: string; matchId: string; removed: boolean; fee: string; charged: string; doubt: string };
/** What each client paid on top for the way of paying. `missing` while the lines of the invoice are still to be fetched. */
export async function chargedFees(reader: Tx, payments: (Pick<WhmcsPayment, "id" | "siteId" | "invoiceId" | "amountIn" | "currency">)[]) {
  const sites = new Map((await reader.whmcsSite.findMany({ where: { id: { in: [...new Set(payments.map(p => p.siteId))] } }, select: { id: true, feeItem: true } })).map(s => [s.id, s.feeItem]));
  const invoices = new Map((await reader.whmcsInvoice.findMany({ where: { siteId: { in: [...sites.keys()] }, remoteId: { in: [...new Set(payments.map(p => p.invoiceId))] } }, select: { siteId: true, remoteId: true, total: true, items: true, stamp: true, itemStamp: true, gone: true } })).map(i => [i.siteId + " " + i.remoteId, i]));
  return new Map(payments.map(p => { const i = invoices.get(p.siteId + " " + p.invoiceId); return [p.id, { charged: i && Number(p.amountIn) ? chargedFee(i.items, sites.get(p.siteId)!, p.amountIn, i.total, p.currency) : "0", missing: Boolean(i && !i.gone && i.stamp !== i.itemStamp) }]; }));
}
/** Where each payment would go, and what speaks against booking it. */
export async function suggestPayments(reader: Tx, payments: Pending[]): Promise<Map<string, Suggested>> {
  const result = new Map<string, Suggested>();
  if (!payments.length) return result;
  const sites = [...new Set(payments.map(p => p.siteId))], days = payments.map(p => p.date).sort();
  const gateways = new Map((await reader.whmcsGateway.findMany({ where: { siteId: { in: sites } } })).map(g => [g.siteId + " " + g.module, g])), usable = new Set((await receivingAccounts(reader)).map(c => c.id));
  const sources = new Map((await reader.whmcsPayment.findMany({ where: { siteId: { in: sites }, remoteId: { in: payments.map(p => p.refundOf).filter(Boolean) } }, include: { expense: { include: { refunds: { where: { deleted: false, whmcsPayment: null }, orderBy: { date: "asc" } } } } } })).map(p => [p.siteId + " " + p.remoteId, p]));
  const entries = await reader.expense.findMany({ where: { kind: "收入", deleted: false, refundOfId: null, whmcsPayment: null, OR: [{ date: { gte: addDays(days[0], -3), lte: addDays(days.at(-1)!, 5) } }, { orderNumber: { not: "" } }] }, orderBy: { date: "asc" } });
  // An entry that carries the number of one of these payments is not offered to another of the same amount.
  const spent = new Set<string>(), numbers = new Set(payments.map(p => p.transid).filter(Boolean));
  const charges = await chargedFees(reader, payments);
  for (const given of payments) {
    const gateway = gateways.get(given.siteId + " " + methodOf(given)), p = countedAs(given, gateway?.feeFrom), feeFrom = gateway?.feeFrom ?? "账单", { charged, missing } = charges.get(p.id)!, mapped = gateway?.cardId ?? "", cardId = usable.has(mapped) ? mapped : "", refund = Number(p.amountOut) > 0;
    const fee = p.feeAs || (feeFrom === "WHMCS" || feeFrom === "Stripe" ? p.fee : refund ? "0" : feeFrom === "费率" ? ratedFee(gateway!, p.amountIn, p.currency) : charged);
    let problem = "", doubt = "";
    if (feeFrom === "Stripe" && !p.actualAmount) problem = "还没有从 Stripe 取到这笔的实收金额，请点「立即同步」。同步后仍然这样，请核对交易号";
    else if (feeFrom === "Stripe" && !refund && Number(p.amountIn) <= 0) problem = "这笔收款已在 Stripe 全部退回，请忽略";
    else if (!isCurrency(p.currency)) problem = p.currency ? `暂不支持币种 ${p.currency}，请手动登记后忽略` : "WHMCS 没有给出币种，请手动登记后忽略";
    else if (refund && Number(p.amountIn) > 0) problem = "同一笔里既有收款又有退款，请手动登记后忽略";
    else if (refund && !sources.has(p.siteId + " " + p.refundOf)) problem = "找不到原来的收款，请在收支明细手动登记后忽略";
    else if (refund && sources.get(p.siteId + " " + p.refundOf)!.state === IGNORED) problem = "原来的收款已被忽略，请一并忽略，或先恢复那笔";
    else if (refund && feeFrom === "Stripe" && settledOtherwise(sources.get(p.siteId + " " + p.refundOf)!)) problem = "原来的收款入账后，Stripe 的实收有变动，入账时可能已经扣掉这笔退款。如已扣掉，请忽略这笔；否则请先撤销原收款，再一起重新入账";
    else if (refund && feeFrom === "Stripe" && linkedOtherwise(sources.get(p.siteId + " " + p.refundOf)!)) problem = "原来的收款对应到您自己登记的收入，金额和 Stripe 实收不同，可能已经扣掉这笔退款。如已扣掉，请忽略这笔；否则请在收支明细给那笔收入登记退款，再忽略这笔";
    else if (!refund && missing && feeFrom === "账单" && !p.feeAs) problem = "账单明细还没有取到，请再点一次「立即同步」";
    else if (!refund && Number(fee) < 0) doubt = "手续费是负数，请改成实际扣除的金额";
    else if (!refund && new MoneyDecimal(p.amountIn).lte(fee)) doubt = "手续费不低于收款金额，请改成实际扣除的金额";
    // WHMCS keeps some fees in the currency of the platform's account, though it says nothing of it.
    else if (p.feeAs) doubt = "";
    else if (refund && Number(fee) < 0) doubt = `WHMCS 记录平台退回手续费 ${showAmount(String(-Number(fee)), p.currency)}，请核对`;
    else if (oddFee(fee, refund ? p.amountOut : p.amountIn)) doubt = `手续费占${refund ? "退款" : "收款"}的 ${Math.round(Number(fee) / Number(refund ? p.amountOut : p.amountIn) * 100)}%，可能是其他币种的金额，请核对`;
    let match: typeof entries[number] | undefined;
    if (!refund && !problem) {
      const amount = minor(p.amountIn, p.currency), nets = amount === null ? [] : [fee, p === given ? charged : "0", p.fee].map(f => amount - (minor(f, p.currency) ?? 0n)), distance = (e: { date: string }) => Date.parse(e.date) - Date.parse(p.date);
      match = entries.find(e => !spent.has(e.id) && p.transid && e.orderNumber === p.transid) ?? entries.filter(e => !spent.has(e.id) && !numbers.has(e.orderNumber) && distance(e) >= -3 * 864e5 && distance(e) <= 5 * 864e5 && (!cardId || e.cardId === cardId) && ((e.originalCurrency === p.currency && (e.originalAmount === amount || nets.includes(e.originalAmount))) || (e.bookedCurrency === p.currency && nets.includes(e.bookedAmount - e.fee))))
        .sort((a, b) => Math.abs(distance(a)) - Math.abs(distance(b)))[0];
      if (match) spent.add(match.id);
    }
    result.set(p.id, { cardId, categoryId: p.site.categoryId, problem, matchId: match?.id ?? "", duplicate: match ? `${match.date} 已有同一笔收入${match.counterparty && "：" + match.counterparty}` : "", removed: p.state === BOOKED, fee, charged, doubt });
  }
  // A refund may already stand under the income of its payment. The surest matches choose first.
  const refunds = payments.filter(p => Number(p.amountOut) > 0 && !result.get(p.id)!.problem).map(p => { const mode = gateways.get(p.siteId + " " + methodOf(p))?.feeFrom; return { p: countedAs(p, mode), source: countedAs(sources.get(p.siteId + " " + p.refundOf)!, mode) }; });
  for (const sure of [2, 1, 0]) for (const { p, source } of refunds) {
    const entry = source.expense, found = result.get(p.id)!;
    if (found.matchId || !entry || entry.deleted) continue;
    const amount = minor(p.amountOut, p.currency), usual = Number(source.amountIn) > 0 ? -partOf(entry.bookedAmount, p.amountOut, source.amountIn) : null, distance = (e: { date: string }) => Math.abs(Date.parse(e.date) - Date.parse(p.date));
    const match = entry.refunds.filter(e => {
      const numbered = Boolean(p.transid) && e.orderNumber === p.transid, same = e.bookedAmount === usual || (amount !== null && ((e.originalCurrency === p.currency && e.originalAmount === -amount) || (e.bookedCurrency === p.currency && e.bookedAmount === -amount)));
      return !spent.has(e.id) && (sure === 2 ? numbered && same : sure === 1 ? numbered : same && !numbers.has(e.orderNumber));
    }).sort((a, b) => distance(a) - distance(b))[0];
    if (match) { spent.add(match.id); result.set(p.id, { ...found, matchId: match.id, duplicate: `${match.date} 原收入下已有同一笔退款` }); }
  }
  for (const { p, source } of refunds) if (result.get(source.id)?.duplicate) result.set(p.id, { ...result.get(p.id)!, matchId: "", duplicate: "原来的收款可能已经登记，请先核对那一笔" });
  return result;
}
/** Booked from Stripe at an amount that no longer holds, so that a share of it would be wrong. */
const settledOtherwise = (paid: WhmcsPayment & { expense: Expense | null }) => Boolean(paid.actualAmount) && paid.expense?.originalCurrency === paid.actualCurrency && !entryFits(paid, paid);
/** The same for income that was there before, which may hold what arrived with or without the fee. */
function linkedOtherwise(paid: WhmcsPayment & { expense: Expense | null }) {
  if (!paid.linked || !paid.expense || !paid.actualAmount) return false;
  const gross = minor(paid.actualAmount, paid.actualCurrency), fee = minor(paid.actualFee, paid.actualCurrency), held = paid.expense.originalAmount, near = (amount: bigint) => held - amount <= 1n && amount - held <= 1n;
  return paid.expense.originalCurrency !== paid.actualCurrency || gross === null || fee === null || !(near(gross) || near(gross - fee));
}
/** The share of an entry that a refund takes back. */
const partOf = (amount: bigint, refunded: string, paid: string) => BigInt(new MoneyDecimal(amount.toString()).mul(new MoneyDecimal(refunded).div(paid)).toDecimalPlaces(0).toFixed());
const minor = (amount: string, currency: string) => { try { return toMinor(amount, currency); } catch { return null; } };

/** Still to be booked: new ones, and those whose entry was removed from the ledger since. */
export const waitingPayments = { OR: [{ state: PENDING }, { state: BOOKED, OR: [{ expenseId: null }, { expense: { deleted: true } }] }] } satisfies Prisma.WhmcsPaymentWhereInput;
export const bookedPayments = { state: BOOKED, expense: { deleted: false } } satisfies Prisma.WhmcsPaymentWhereInput;
/** `fee` is what someone typed over the suggested one, in the currency of the payment. */
export type Choice = { id: string; cardId: string; categoryId: string; fee?: string };

/** Writes payments into the ledger as income of the site's subject. Money that arrived with someone else becomes 代收 by itself. */
export async function bookPayments(choices: Choice[]) {
  if (!choices.length) throw new InvalidRecord("请先勾选要入账的记录");
  const chosen = new Map(choices.map(c => [c.id, c])), read = await db.whmcsPayment.findMany({ where: { id: { in: [...chosen.keys()] } } }), kinds = await modesOf(db, read), found = read.map(p => countedAs(p, kinds.get(p.id)));
  const cards = new Map((await receivingAccounts()).map(c => [c.id, c])), incoming = found.filter(p => Number(p.amountIn) > 0 && isCurrency(p.currency));
  const rates = await ratesFor(incoming.flatMap(p => { const card = cards.get(chosen.get(p.id)!.cardId); return card ? [{ date: p.date, from: p.currency, to: accountCurrency(card, p.currency) }] : []; }));
  return db.$transaction(async tx => {
    const rows = await tx.whmcsPayment.findMany({ where: { id: { in: [...chosen.keys()] }, ...waitingPayments }, include: { site: true, expense: true }, orderBy: [{ date: "asc" }, { remoteId: "asc" }] });
    if (rows.length !== chosen.size) throw new InvalidRecord("部分记录刚刚处理过，请刷新核对");
    const suggested = await suggestPayments(tx, rows), modes = await modesOf(tx, rows), categories = new Set((await tx.category.findMany({ where: { kind: "收入" } })).map(c => c.id));
    const clients = new Map((await tx.whmcsClient.findMany({ where: { siteId: { in: rows.map(r => r.siteId) }, remoteId: { in: rows.map(r => r.clientId) } } })).map(c => [c.siteId + " " + c.remoteId, c]));
    const invoices = new Map((await tx.whmcsInvoice.findMany({ where: { siteId: { in: rows.map(r => r.siteId) }, remoteId: { in: rows.map(r => r.invoiceId) } }, select: { siteId: true, remoteId: true, number: true } })).map(i => [i.siteId + " " + i.remoteId, i]));
    // A refund is written against the entry of its payment, so payments go first.
    for (const given of [...rows].sort((a, b) => Number(Number(a.amountOut) > 0) - Number(Number(b.amountOut) > 0))) {
      const p = countedAs(given, modes.get(given.id));
      const client = clients.get(p.siteId + " " + p.clientId), who = client ? client.company || client.name : "", named = `${p.date} ${who || p.transid || "#" + p.remoteId}`.slice(0, 60), pick = chosen.get(p.id)!, { problem, fee, charged } = suggested.get(p.id)!;
      if (problem) throw new InvalidRecord(`「${named}」不能入账：${problem}`);
      const invoice = invoices.get(p.siteId + " " + p.invoiceId), about = [`WHMCS ${p.site.name}`, p.invoiceId ? `账单 ${invoice?.number || "#" + p.invoiceId}` : "", p.description, p !== given ? `WHMCS 金额 ${showAmount(Number(given.amountOut) > 0 ? given.amountOut : given.amountIn, given.currency)}` : "", Number(charged) ? `向客户收取手续费 ${showAmount(charged, given.currency)}` : ""].filter(Boolean).join("，");
      const kept = pick.fee === undefined ? fee : pick.fee.trim() || "0";
      const data = Number(p.amountOut) > 0 ? await refundEntry(tx, p, modes.get(p.id), kept, named, about) : incomeEntry(p, kept, named, who, about, cards.get(pick.cardId), pick.categoryId, categories, rates);
      await tx.expense.create({ data });
      if ("refundOfId" in data) await settleLinked(tx, data.refundOfId);
      await tx.whmcsPayment.update({ where: { id: p.id }, data: { state: BOOKED, linked: false, alert: "", expenseId: data.id } });
    }
    return rows.length;
  }, { timeout: 60000, maxWait: 20000 });
}
/** How the fee and amount of each payment are found. */
export async function modesOf(reader: Tx, payments: Pick<WhmcsPayment, "id" | "siteId" | "gateway" | "gatewayAs">[]) {
  const from = new Map((await reader.whmcsGateway.findMany({ where: { siteId: { in: [...new Set(payments.map(p => p.siteId))] } } })).map(g => [g.siteId + " " + g.module, g.feeFrom]));
  return new Map(payments.map(p => [p.id, from.get(p.siteId + " " + methodOf(p))]));
}
type Rates = Map<string, string | null>;
const rateKey = (r: { date: string; from: string; to: string }) => [r.date, r.from, r.to].join(" ");
/** Looked up before the entries are written. Days without a quote are fetched once, in one request. */
async function ratesFor(wanted: { date: string; from: string; to: string }[]): Promise<Rates> {
  const result: Rates = new Map(), needed = wanted.filter(w => w.from !== w.to), read = async () => { for (const w of needed) if (!result.get(rateKey(w))) result.set(rateKey(w), await lookupRate(w.date, w.from, w.to)); };
  await read();
  const missing = needed.filter(w => !result.get(rateKey(w))), days = missing.map(w => w.date).sort();
  // What still has no rate is said below for the payments it concerns.
  if (days.length) { await Promise.allSettled([syncRates, ...(missing.every(w => isFiat(w.from) && isFiat(w.to)) ? [] : [syncCoins])].map(sync => sync(days.at(-1)!, addDays(days[0], -7)))); await read(); }
  return result;
}
type Source = Pick<Card, "id" | "type" | "entityId" | "currency" | "extraCurrencies">;
function incomeEntry(p: Pending, feeText: string, named: string, who: string, about: string, card: Source | undefined, categoryId: string, categories: Set<string>, rates: Rates) {
  if (!card) throw new InvalidRecord(`请为「${named}」选择收款账户`);
  if (!categories.has(categoryId)) throw new InvalidRecord(`请为「${named}」选择收入分类`);
  const bookedCurrency = accountCurrency(card, p.currency), rate = p.currency === bookedCurrency ? "1" : rates.get(rateKey({ date: p.date, from: p.currency, to: bookedCurrency }));
  if (!rate) throw new InvalidRecord(`「${named}」缺少 ${p.date} ${p.currency} 兑 ${bookedCurrency} 的汇率，请在「汇率」补录后再入账`);
  const read = (amount: string) => { try { return toMinor(amount, p.currency); } catch (error) { throw new InvalidRecord(`「${named}」：${error instanceof Error ? error.message : "金额无效"}`); } };
  const originalAmount = read(p.amountIn), bookedAmount = convertMinor(originalAmount, p.currency, bookedCurrency, rate), fee = convertMinor(read(feeText), p.currency, bookedCurrency, rate);
  if (fee < 0n) throw new InvalidRecord(`「${named}」的手续费不能是负数`);
  if (bookedAmount - fee <= 0n) throw new InvalidRecord(`「${named}」扣除手续费后没有到账金额`);
  return { id: randomUUID(), kind: "收入", date: p.date, cardId: card.id, walletId: isWallet(card.type) ? card.id : null, payerId: card.entityId, ownerId: p.site.entityId, websiteId: p.site.websiteId, categoryId,
    originalAmount, originalCurrency: p.currency, bookedAmount, bookedCurrency, fee, counterparty: who, orderNumber: p.transid, status: "已入账", invoiceStatus: "未开票", notes: about };
}
async function refundEntry(tx: Tx, p: Pending, mode: string | undefined, feeText: string, named: string, about: string) {
  const read = await tx.whmcsPayment.findUnique({ where: { siteId_remoteId: { siteId: p.siteId, remoteId: p.refundOf } }, include: { expense: { include: { refunds: { where: { deleted: false } } } } } }), source = read?.expense;
  // Both sides as the same source counts them: the refund is a share of what was paid.
  const paid = read && countedAs(read, mode);
  if (!paid || !source || source.deleted) throw new InvalidRecord(`「${named}」是退款，请先把原来的收款入账`);
  if (paid.currency !== p.currency) throw new InvalidRecord(`「${named}」和原来的收款币种不同，请在收支明细手动退款后忽略这笔`);
  // At the rate of the payment, so that a full refund leaves nothing behind.
  const part = (amount: bigint) => partOf(amount, p.amountOut, paid.amountIn);
  const before = source.refunds.reduce((sum, r) => sum - r.bookedAmount, 0n), bookedAmount = part(source.bookedAmount);
  if (before + bookedAmount > source.bookedAmount) throw new InvalidRecord(`「${named}」的退款超过原收款尚未退回的金额。可能已在收支明细里退过款，核对后请忽略这笔`);
  try { toMinor(feeText, p.currency); } catch (error) { throw new InvalidRecord(`「${named}」的手续费：${error instanceof Error ? error.message : "金额无效"}`); }
  // Below zero when the platform gives some of its fee back, which cannot be more than it took.
  const fee = BigInt(new MoneyDecimal(feeText).div(paid.amountIn).mul(source.bookedAmount.toString()).toDecimalPlaces(0).toFixed()), taken = source.refunds.reduce((sum, r) => r.fee < 0n ? sum + r.fee : sum, source.fee);
  if (fee < 0n && -fee > taken) throw new InvalidRecord(`「${named}」退回的手续费超过原来扣除的金额，请改成实际金额`);
  return { id: randomUUID(), kind: source.kind, date: p.date, cardId: source.cardId, walletId: source.walletId, payerId: source.payerId, ownerId: source.ownerId, websiteId: source.websiteId, accountId: source.accountId, categoryId: source.categoryId, refundOfId: source.id,
    originalAmount: -part(source.originalAmount), originalCurrency: source.originalCurrency, bookedAmount: -bookedAmount, bookedCurrency: source.bookedCurrency, fee, counterparty: source.counterparty, orderNumber: p.transid, status: "已退款", invoiceStatus: source.invoiceStatus, settled: source.settled, rateOverride: source.rateOverride, notes: "退款，" + about };
}
/** Books on its own what leaves nothing to decide. One payment that cannot be booked does not hold up the rest. */
async function bookReady(siteId: string) {
  const rows = await db.whmcsPayment.findMany({ where: { siteId, state: PENDING }, include: { site: true, expense: true }, orderBy: [{ date: "asc" }, { remoteId: "asc" }] }), suggested = await suggestPayments(db, rows);
  const attempt = async (choices: Choice[]) => { try { return await bookPayments(choices); } catch (error) { if (error instanceof InvalidRecord) return 0; throw error; } };
  let done = 0;
  for (const refund of [false, true]) {
    const ready = rows.filter(r => Number(r.amountOut) > 0 === refund).flatMap(({ id }) => { const { cardId, categoryId, problem, duplicate, doubt } = suggested.get(id)!; return problem || duplicate || doubt || (!refund && !cardId) ? [] : [{ id, cardId, categoryId }]; });
    const all = ready.length ? await attempt(ready) : 0;
    if (all) done += all; else if (ready.length > 1) for (const choice of ready) done += await attempt([choice]);
  }
  return done;
}
/** The entry already in the ledger is this payment, for example from a bank statement. */
export async function linkPayment(tx: Tx, id: string, expenseId: string) {
  const payment = await tx.whmcsPayment.findFirst({ where: { id, ...waitingPayments } });
  const source = payment && Number(payment.amountOut) > 0 ? await tx.whmcsPayment.findUnique({ where: { siteId_remoteId: { siteId: payment.siteId, remoteId: payment.refundOf } } }) : null;
  // A refund can only be one that stands under the income of its own payment.
  const entry = payment && (Number(payment.amountOut) > 0 ? source?.expenseId : true) ? await tx.expense.findFirst({ where: { id: expenseId, kind: "收入", deleted: false, refundOfId: source?.expenseId ?? null, whmcsPayment: null } }) : null;
  if (!payment || !entry) throw new InvalidRecord("记录刚刚变化，请刷新核对");
  await tx.whmcsPayment.update({ where: { id }, data: { state: BOOKED, linked: true, alert: "", expenseId } });
}
export async function ignorePayments(tx: Tx, ids: string[]) {
  const { count } = await tx.whmcsPayment.updateMany({ where: { id: { in: ids }, ...waitingPayments }, data: { state: IGNORED, expenseId: null, linked: false, alert: "" } });
  if (!count) throw new InvalidRecord("请先勾选要忽略的记录");
  return count;
}
/** WHMCS keeps issued invoices as they are, so a wrong payment method is put right here. The fee follows the new method. */
export async function changeMethod(tx: Tx, ids: string[], choice: string) {
  const [siteId, module] = choice.split(" "), gateway = await tx.whmcsGateway.findFirst({ where: { siteId, module: module ?? "" } });
  if (!gateway) throw new InvalidRecord("请选择支付方式");
  const rows = await tx.whmcsPayment.findMany({ where: { id: { in: ids }, ...waitingPayments } });
  if (!rows.length || rows.length !== new Set(ids).size) throw new InvalidRecord(ids.length ? "部分记录刚刚处理过，请刷新核对" : "请先勾选要更改的记录");
  if (rows.some(p => p.siteId !== siteId)) throw new InvalidRecord("所选记录来自不同站点，请按站点分别更改");
  for (const p of rows) if (methodOf(p) !== module) await tx.whmcsPayment.update({ where: { id: p.id }, data: { gatewayAs: p.gateway === module ? "" : module, feeAs: "" } });
}
/** Kept until the payment is booked. Empty goes back to what the settings give. */
export async function keepFee(tx: Tx, id: string, text: string) {
  const given = await tx.whmcsPayment.findFirst({ where: { id, ...waitingPayments } });
  if (!given) throw new InvalidRecord("记录刚刚变化，请刷新核对");
  const mode = (await modesOf(tx, [given])).get(id), p = countedAs(given, mode);
  if (text && mode === "Stripe" && !given.actualAmount) throw new InvalidRecord("还没有从 Stripe 取到这笔的实收金额，请先同步");
  const refund = Number(p.amountOut) > 0;
  if (text) {
    try { toMinor(text, p.currency); } catch (error) { throw new InvalidRecord(error instanceof Error ? error.message : "金额无效"); }
    if (!refund && (Number(text) < 0 || new MoneyDecimal(p.amountIn).lte(text))) throw new InvalidRecord("手续费不能是负数，也不能达到收款金额");
  }
  await tx.whmcsPayment.update({ where: { id }, data: { feeAs: text } });
}
export async function restorePayment(tx: Tx, id: string) {
  const { count } = await tx.whmcsPayment.updateMany({ where: { id, state: IGNORED }, data: { state: PENDING } });
  if (!count) throw new InvalidRecord("记录刚刚变化，请刷新核对");
}
/** Takes the entry back out of the ledger, or only lets go of one that was there before. */
export async function undoPayment(tx: Tx, id: string) {
  const payment = await tx.whmcsPayment.findFirst({ where: { id, ...bookedPayments }, include: { expense: { include: { refunds: { where: { deleted: false }, take: 1 }, files: { take: 1 } } } } });
  if (!payment?.expense) throw new InvalidRecord("记录刚刚变化，请刷新核对");
  if (!payment.linked) {
    if (payment.expense.refunds.length) throw new InvalidRecord("这笔收入已有退款，请先撤销退款的入账");
    if (payment.expense.files.length) throw new InvalidRecord("这笔收入已有附件，请到收支明细处理");
    await tx.expense.update({ where: { id: payment.expense.id }, data: { deleted: true } });
    await releaseEntries(tx, [payment.expense.id]);
  }
  await tx.whmcsPayment.update({ where: { id }, data: { state: PENDING, expenseId: null, linked: false, alert: "" } });
}
export async function linkClient(tx: Tx, id: string, choice: string) {
  const client = await tx.whmcsClient.findUniqueOrThrow({ where: { id } });
  if (choice === "new") {
    const customer = await tx.customer.create({ data: { name: client.name, company: client.company, email: client.email } });
    await tx.whmcsClient.update({ where: { id }, data: { customerId: customer.id } });
    return "已新建用户「" + customer.name + "」并关联";
  }
  if (choice && !await tx.customer.count({ where: { id: choice } })) throw new InvalidRecord("请选择用户");
  await tx.whmcsClient.update({ where: { id }, data: { customerId: choice || null } });
  return choice ? "已关联用户" : "已取消关联";
}
export async function deleteSite(tx: Tx, id: string) {
  const site = await tx.whmcsSite.delete({ where: { id } });
  await settleNotices(tx, WHMCS_NOTICE, id);
  return site.name;
}

/** Runs every hour and takes the sites whose turn has come. A few minutes' grace keeps a daily one from slipping by an hour each day. */
export async function syncDue(now = Date.now()) {
  for (const site of await db.whmcsSite.findMany({ where: { everyHours: { gt: 0 } } })) {
    if (site.lastTriedAt && now - site.lastTriedAt.getTime() < site.everyHours * 3600000 - 600000) continue;
    try { await syncSite(site.id, 600000, "自动同步"); } catch (error) { console.error("WHMCS 同步失败", error instanceof Error ? error.message : "未知错误"); }
  }
}
/** What the daily reminder says about sites that are meant to sync by themselves. */
export const siteProblem = (site: Pick<WhmcsSite, "everyHours" | "lastError" | "name">) => site.everyHours && site.lastError ? `WHMCS「${site.name}」同步失败：${site.lastError}` : "";
export const firstDay = () => todayLocal().slice(0, 4) + "-01-01";
