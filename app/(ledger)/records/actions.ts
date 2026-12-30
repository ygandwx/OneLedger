"use server";

import { Prisma, type Card } from "@prisma/client";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { existingTermsCurrency, hasCreditTerms, creditFields, cardStatuses, closedCardStatuses, cardTypes, accountStatuses, currencies, recordType, recordTypes, underBank, PETTY_TYPE, type RecordType } from "@/lib/records";
import { toMinor } from "@/lib/money";
import { noDetails, readAccountDetails, usesFps } from "@/lib/account-details";
import { readAccountNumber, readCardNumber, storeExtraCurrencies } from "@/lib/account-currencies";
import { isCoinAccount, isWallet } from "@/lib/payment";
import { saveCheck } from "@/lib/balances";
import { closeBinding, destroyCard, finalRepayment, moveCharges, renewCard, replaceCard } from "@/lib/card-lifecycle";
import { isBareProfile, isMainland, readState } from "@/lib/jurisdictions";
import { InvalidRecord } from "@/lib/invalid-record";
import { settleNotices } from "@/lib/notices";
import { describeReferences, recordReferences, wouldLoseBindingHistory } from "@/lib/record-references";

type Tx = Prisma.TransactionClient;

function field(data: FormData, name: string) {
  return String(data.get(name) ?? "").trim();
}
function required(value: string, label: string) {
  if (!value) throw new InvalidRecord("请填写" + label);
  return value;
}
function choice(value: string, options: readonly string[]) {
  if (!options.includes(value)) throw new InvalidRecord("请选择有效的选项");
  return value;
}
function date(value: string) {
  if (!value) return null;
  const parsed = new Date(value + "T12:00:00Z");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(+parsed) || parsed.toISOString().slice(0,10) !== value) {
    throw new InvalidRecord("请输入有效日期");
  }
  return value;
}
function day(value: string) {
  if (!value) return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 31) throw new InvalidRecord("账单日和还款日须为 1 至 31");
  return n;
}
function amount(value: string, currency: string) {
  if (!value) return null;
  try {
    const n = toMinor(value, currency);
    if (n >= 0n) return n;
  } catch {}
  throw new InvalidRecord("额度和年费须为本币精度内的非负金额");
}

function webAddress(url: string) {
  if (url) {
    try {
      if (!["http:","https:"].includes(new URL(url).protocol)) throw new Error();
    } catch { throw new InvalidRecord("网址须为完整的 HTTP 或 HTTPS 地址"); }
  }
  return url;
}

/** Adds the website typed along with an account, or reuses the one already listed under that name. */
async function namedWebsite(tx: Tx, input: string, address: string) {
  const name = required(input, "网站名称"), url = webAddress(address);
  const existing = await tx.website.findFirst({where:{name,archived:false}});
  return (existing ?? await tx.website.create({data:{name,url}})).id;
}

function bankRegion(place: string) {
  if (required(place, "银行所在地区").length > 100) throw new InvalidRecord("地区名称过长，请核对");
  return place;
}

/** Adds the bank typed along with a card or account, or reuses the one already listed under that name. */
async function namedBank(tx: Tx, input: string, place: string) {
  const name = required(input, "银行名称");
  const existing = await tx.bank.findUnique({where:{name}});
  if (existing?.archived) throw new InvalidRecord("「" + name + "」已归档，请先恢复使用");
  return (existing ?? await tx.bank.create({data:{name,region:bankRegion(place)}})).id;
}

/** Changing the paying card ends the current binding today and starts a new one, so earlier spending keeps its history. */
async function setDefaultCard(tx: Tx, accountId: string, cardId: string) {
  const current = await tx.binding.findFirst({where:{accountId,endDate:null}});
  if ((current?.cardId ?? "") === cardId) return;
  if (cardId && !await tx.card.count({where:{id:cardId,status:"正常",archived:false}})) throw new InvalidRecord("请选择状态正常的支付账户");
  if (current) await closeBinding(tx, current, today());
  if (cardId) await tx.binding.create({data:{accountId,cardId,startDate:today()}});
}

function accountInput<T>(read: () => T): T {
  try { return read(); } catch (e) { throw new InvalidRecord(e instanceof Error ? e.message : "请核对账户信息"); }
}

async function save(tx: Tx, tab: RecordType, id: string, data: FormData) {
  const val = (k: string) => field(data, k);
  const name = val("name"), notes = val("notes");
  if (tab === "entities") {
    const type = choice(val("type"), ["个人", "公司"]);
    const old = id ? await tx.entity.findUniqueOrThrow({where:{id},include:{profile:true}}) : null;
    if (type === "个人" && old?.profile) {
      if (!isBareProfile(old.profile, old.name)) throw new InvalidRecord("已有公司档案，请保留公司类型");
      await tx.companyProfile.delete({where:{entityId:id}});
    }
    const row = { name: required(name, "主体名称"), type, currency: choice(val("currency"), currencies), extraCurrencies: "", notes };
    row.extraCurrencies = accountInput(() => storeExtraCurrencies(type, row.currency, data.getAll("extraCurrencies").map(String)));
    const entity = id ? await tx.entity.update({where:{id},data:row}) : await tx.entity.create({data:row});
    const jurisdiction = val("jurisdiction");
    if (jurisdiction.length > 100) throw new InvalidRecord("注册地过长，请核对");
    const state = readState(jurisdiction, val("state"));
    if (type === "公司" && old?.profile) {
      // The full name follows the subject's until it is filled in on its own.
      await tx.companyProfile.update({where:{entityId:id},data:{jurisdiction,state,...(old.profile.fullName === old.name && {fullName:row.name})}});
    } else if (type === "公司" && jurisdiction) await tx.companyProfile.create({data:{entityId:entity.id,fullName:row.name,jurisdiction,state}});
    return entity;
  }
  if (tab === "websites") {
    const url = webAddress(val("url"));
    const row = {name:required(name, "网站名称"), url, category:val("category").slice(0,40), notes};
    return id ? tx.website.update({where:{id},data:row}) : tx.website.create({data:row});
  }
  if (tab === "banks") {
    const row = {name:required(name, "银行名称"), region:bankRegion(val("region")), notes};
    if (await tx.bank.count({where:{name,id:{not:id}}})) throw new InvalidRecord("已有名为「" + name + "」的银行，归档的银行也会占用名称");
    const chosen = data.getAll("entityIds").map(String);
    if (!chosen.length) throw new InvalidRecord("请至少选择一个使用这家银行的主体");
    if (await tx.entity.count({where:{id:{in:chosen}}}) !== new Set(chosen).size) throw new InvalidRecord("请选择有效的主体");
    // Whoever still holds a card or account here stays listed.
    const holders = id ? await tx.card.findMany({where:{bankId:id},select:{entityId:true}}) : [];
    const subjects = [...new Set([...chosen, ...holders.map(x => x.entityId)])].map(entityId => ({id:entityId}));
    return id ? tx.bank.update({where:{id},data:{...row,entities:{set:subjects}}}) : tx.bank.create({data:{...row,entities:{connect:subjects}}});
  }
  if (tab === "accounts") {
    const entityId = val("entityId");
    const websiteId = val("websiteId") === "new" ? await namedWebsite(tx, val("newWebsite"), val("newWebsiteUrl")) : required(val("websiteId"), "网站");
    const old = id ? await tx.account.findUniqueOrThrow({where:{id}}) : null;
    if (old?.entityId !== entityId) await tx.entity.findFirstOrThrow({where:{id:entityId,archived:false}});
    if (old?.websiteId !== websiteId) {
      await tx.website.findFirstOrThrow({where:{id:websiteId,archived:false}});
      if (old && (await tx.expense.count({where:{accountId:id}}) || await tx.recurringItem.count({where:{accountId:id}}))) {
        throw new InvalidRecord("该账号已有支出或周期事项。请在新网站下另建账号，以保留原网站记录");
      }
    }
    const row = {identifier:required(val("identifier"),"账号标识"),entityId,websiteId,status:choice(val("status"), accountStatuses),notes};
    const account = id ? await tx.account.update({where:{id},data:row}) : await tx.account.create({data:row});
    if (data.has("cardId")) await setDefaultCard(tx, account.id, val("cardId"));
    return account;
  }
  if (tab === "cards") {
    const old = id ? await tx.card.findUniqueOrThrow({where:{id}}) : null;
    const currency = choice(val("currency"), currencies), fullNumber = underBank(val("type")) && val("numberMode") === "full";
    const { accountNumber, last4 } = fullNumber ? accountInput(() => (val("type") === "银行账户" ? readAccountNumber : readCardNumber)(val("accountNumber"))) : { accountNumber:null, last4:val("last4") || null };
    if (last4 && !/^\d{4}$/.test(last4)) throw new InvalidRecord("卡号后四位须为四位数字");
    const entityId = val("entityId");
    if (old?.entityId !== entityId) await tx.entity.findFirstOrThrow({where:{id:entityId,archived:false}});
    const type = choice(val("type"), cardTypes);
    const bankId = !underBank(type) ? null : val("bankId") === "new" ? await namedBank(tx, val("newBank"), val("newBankRegion")) : required(val("bankId"), "所属银行");
    if (bankId && old?.bankId !== bankId && !await tx.bank.count({where:{id:bankId,archived:false}})) throw new InvalidRecord("请选择使用中的银行");
    if (old && isWallet(old.type) !== isWallet(type) && await tx.expense.count({where:{walletId:{not:null},OR:[{cardId:id},{walletId:id}]}})) {
      throw new InvalidRecord("已有支出按此类型区分了钱包和扣款卡，请保留原类型或另建支付账户");
    }
    const unit = (old && existingTermsCurrency(old)) || currency;
    let terms: Partial<Pick<Card, typeof creditFields[number] | "termsCurrency">> = {};
    if (type === "信用卡") {
      if (old && old.type !== "信用卡" && hasCreditTerms(old) && val("reviewTerms") !== "on") {
        throw new InvalidRecord("请核对原有额度、费用及提醒日期，再启用信用卡条款");
      }
      if (val("termsUnit") && val("termsUnit") !== unit) throw new InvalidRecord("额度和年费的计价币种已变更，请重新核对金额");
      const creditLimit = amount(val("creditLimit"), unit);
      const annualFee = amount(val("annualFee"), unit);
      terms = { creditLimit, annualFee, termsCurrency: creditLimit === null && annualFee === null ? null : unit,
        statementDay: day(val("statementDay")), paymentDay: day(val("paymentDay")), annualFeeDate: date(val("annualFeeDate")) };
    } else if (creditFields.some(field => val(field) !== "")) {
      throw new InvalidRecord("信用额度、账单日、还款日和年费仅适用于信用卡");
    }
    const subject = await tx.entity.findUniqueOrThrow({where:{id:entityId},include:{profile:true}});
    if (type === PETTY_TYPE && (old?.type !== type || old.entityId !== entityId) && !isMainland({type:subject.type,jurisdiction:subject.profile?.jurisdiction})) throw new InvalidRecord("备用金与借款只用于注册地为中国大陆的公司");
    if (val("holder").length > 50) throw new InvalidRecord("姓名最多 50 个字");
    const details = type === "银行账户" ? accountInput(() => readAccountDetails(val)) : type === PETTY_TYPE ? {...noDetails,accountHolder:required(val("holder"),"姓名")} : noDetails;
    // The form leaves the field out as well. For people the choice made there stands.
    const fpsId = subject.type === "个人" || usesFps({type:subject.type,jurisdiction:subject.profile?.jurisdiction ?? ""},{region:"",swift:"",currencies:[]}) ? details.fpsId : "";
    const onChain = type === "链上钱包";
    if (val("network").length > 40 || val("address").length > 200) throw new InvalidRecord("网络或地址过长，请核对");
    if (isCoinAccount(type) && old && !isCoinAccount(old.type) && await tx.expense.count({where:{cardId:id,walletId:{not:null}}})) {
      throw new InvalidRecord("该支付账户已作为钱包的扣款卡使用，请另建交易所账户或链上钱包");
    }
    // 已更换 and 已销毁 come from handling the card; the form may only keep them.
    const drawsOnId = type === "借记卡" && val("drawsOnId") || null;
    if (drawsOnId && !await tx.card.count({where:{id:drawsOnId,type:"银行账户",bankId,entityId}})) throw new InvalidRecord("扣款账户须是同一银行、同一主体的银行账户");
    const status = choice(val("status"), old ? [...cardStatuses, old.status] : cardStatuses);
    const row = {
      network: onChain ? val("network") : "", address: onChain ? val("address") : "",
      name:required(name, "支付账户昵称"), type, entityId, bankId, issuer:bankId ? "" : val("issuer"),
      extraCurrencies:accountInput(() => storeExtraCurrencies(type, currency, data.getAll("extraCurrencies").map(String))), accountNumber,
      drawsOnId, currency, last4, expiresOn:date(val("expiresOn")), status,
      ...details, fpsId, ...terms, notes,
    };
    if (bankId) await tx.bank.update({where:{id:bankId},data:{entities:{connect:{id:entityId}}}});
    let finalPaymentDue = old?.finalPaymentDue ?? null;
    if (old && old.status !== status) {
      const closed = closedCardStatuses.includes(status);
      finalPaymentDue = closed && val("outstanding") === "on" ? finalRepayment({type,statementDay:terms.statementDay ?? null,paymentDay:terms.paymentDay ?? null},today()) : null;
      await tx.cardStatusLog.create({data:{cardId:id,oldStatus:old.status,newStatus:status,reason:val("reason")}});
      if (closed) await settleNotices(tx,"卡片到期",id);
    }
    if (old && old.expiresOn !== row.expiresOn) await settleNotices(tx,"卡片到期",id);
    return id ? tx.card.update({where:{id},data:{...row,finalPaymentDue}}) : tx.card.create({data:row});
  }
  const accountId = val("accountId"), cardId = val("cardId");
  const startDate = required(date(val("startDate")) ?? "", "开始日期");
  const endDate = date(val("endDate"));
  if (endDate && endDate < startDate) throw new InvalidRecord("结束日期不能早于开始日期");
  if (!endDate && startDate > today()) throw new InvalidRecord("当前扣款绑定的开始日期不能晚于今天");
  if (endDate && endDate > today()) throw new InvalidRecord("结束日期不能晚于今天");
  const old = id ? await tx.binding.findUniqueOrThrow({where:{id}}) : null;
  if (old?.accountId !== accountId || (old?.endDate && !endDate)) await tx.account.findFirstOrThrow({where:{id:accountId,archived:false}});
  if (old?.cardId !== cardId || (old?.endDate && !endDate)) {
    await tx.card.findFirstOrThrow({where:{id:cardId,...(!endDate ? {status:"正常",archived:false} : {})}});
  }
  // Half-open intervals allow a replacement on the day the old binding ends.
  if (startDate !== endDate && await tx.binding.count({where:{accountId,id:{not:id}, ...(endDate ? {startDate:{lt:endDate}} : {}),
    OR:[{endDate:null},{endDate:{gt:startDate},NOT:{endDate:{equals:tx.binding.fields.startDate}}}]}})) {
    throw new InvalidRecord("此账号在该期间已有扣款绑定。请先结束旧绑定或调整日期");
  }
  const row = {accountId,cardId,startDate,endDate};
  if (old && await wouldLoseBindingHistory(tx,old,row)) throw new InvalidRecord("变更会移除已有支出的绑卡历史，请保留原账号、支付账户和使用日期");
  return id ? tx.binding.update({where:{id},data:row}) : tx.binding.create({data:row});
}

function today() {
  return new Intl.DateTimeFormat("en-CA",{timeZone:process.env.TZ || "Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
}

async function replace(tx: Tx, id: string, newId: string) {
  const old = await tx.card.findUniqueOrThrow({where:{id}});
  if (old.status === "正常" && !old.archived) throw new InvalidRecord("请选择需要替换的停用支付账户");
  await moveCharges(tx,id,newId,today());
}

async function archive(tx: Tx, tab: RecordType, id: string, archived: boolean) {
  const args = {where:{id},data:{archived}};
  switch (tab) {
    case "entities": return tx.entity.update(args);
    case "websites": return tx.website.update(args);
    case "banks": {
      const active = archived ? await tx.card.count({where:{bankId:id,archived:false}}) : 0;
      if (active) throw new InvalidRecord(`该银行还有 ${active} 个使用中的银行卡或账户，请先归档它们`);
      return tx.bank.update(args);
    }
    case "accounts": return tx.account.update(args);
    case "cards": return tx.card.update(args);
    case "bindings": throw new InvalidRecord("请填写结束日期以结束绑定");
  }
}

async function remove(tx: Tx, tab: RecordType, id: string) {
  const references = describeReferences(await recordReferences(tx,tab,id));
  if (references) throw new InvalidRecord("已有" + references + "，请保留关联历史。");
  const where = { id };
  switch (tab) {
    case "entities":
      await tx.companyProfile.deleteMany({ where: { entityId: id } });
      return (await tx.entity.delete({ where })).name;
    case "websites": return (await tx.website.delete({ where })).name;
    case "banks": return (await tx.bank.delete({ where })).name;
    case "accounts": return (await tx.account.delete({ where })).identifier;
    case "bindings": {
      const row = await tx.binding.delete({ where, include: { account: true, card: true } });
      return row.account.identifier + " → " + row.card.name + "（" + row.startDate + "）";
    }
    case "cards": return (await tx.card.delete({ where })).name;
  }
}

function explain(e: unknown) {
  if (e instanceof InvalidRecord) return e.message;
  const code = e instanceof Prisma.PrismaClientKnownRequestError ? e.code : "";
  return code === "P2002" ? "该记录已存在，请核对账号标识或当前绑定" : code === "P2003" ? "该记录仍有关联资料，请使用归档"
    : "保存失败，请核对记录、金额及关联资料是否可用";
}

/** Returns the problem to show beside the form, or goes back to the list. */
export async function saveRecord(_previous: string, data: FormData): Promise<string> {
  await requireUser();
  const tab = recordType(field(data,"tab")), id = field(data,"id");
  const params = new URLSearchParams({tab});
  try {
    const saved = await db.$transaction(tx => save(tx,tab,id,data));
    params.set("notice", (id ? "已保存" : "已添加") + recordTypes[tab]);
    // A new bank opens on its own, ready for its cards and accounts.
    const bank = tab === "banks" && !id ? saved.id : field(data,"focusBank");
    if (bank) params.set("bank",bank);
    // A tool that just stopped working may still pay for accounts, so offer the replacement right away.
    if (tab === "cards" && "type" in saved && id && field(data,"status") !== "正常") params.set("edit",saved.id);
  } catch (e) { return explain(e); }
  if (field(data,"archived") === "1") params.set("archived","1");
  revalidatePath("/", "layout");
  redirect("/records?" + params);
}

export async function editRecord(data: FormData) {
  await requireUser();
  const tab = recordType(field(data,"tab")), id = field(data,"id"), op = field(data,"op");
  let edit = id, message = "已保存", error = false;
  try {
    await db.$transaction(async tx => {
      if (op === "replace" && tab === "cards") {
        await replace(tx,id,required(field(data,"newId"),"新支付账户")); message = "已完成换绑";
      } else if (op === "archive" || op === "restore") {
        await archive(tx,tab,id,op === "archive"); message = op === "archive" ? "已归档" : "已恢复"; edit = tab === "cards" && op === "archive" ? id : "";
      } else if (op === "end" && tab === "bindings") {
        const binding = await tx.binding.findUniqueOrThrow({where:{id,endDate:null}});
        await closeBinding(tx,binding,today()); message = "已结束绑定"; edit = "";
      } else if (op === "delete") {
        if (field(data,"confirm") !== "delete") throw new InvalidRecord("请先确认要删除的记录");
        const name = await remove(tx,tab,id); message = "已删除" + recordTypes[tab] + "「" + name + "」"; edit = "";
      } else throw new InvalidRecord("无效操作");
    });
  } catch (e) {
    error = true;
    message = explain(e);
  }
  revalidatePath("/", "layout");
  const params = new URLSearchParams({tab,[error ? "error" : "notice"]:message});
  if (edit || error) params.set(error && op === "delete" ? "remove" : "edit", edit || "new");
  if (field(data,"archived") === "1") params.set("archived","1");
  redirect("/records?" + params);
}

/** Says what became of a card that expired or is no longer used. */
export async function handleCard(_previous: string, data: FormData): Promise<string> {
  await requireUser();
  const id = field(data,"id"), op = field(data,"op");
  const closing = {on:field(data,"on"),reason:field(data,"reason"),outstanding:field(data,"outstanding") === "on"};
  const params = new URLSearchParams({tab:"cards"});
  try {
    await db.$transaction(async tx => {
      if (op === "renew") {
        await renewCard(tx,id,field(data,"expiresOn"),today());
        params.set("notice","已续期，今后按新有效期提醒");
      } else if (op === "replace") {
        const next = field(data,"newId") || {name:field(data,"newName"),number:field(data,"newNumber"),expiresOn:field(data,"newExpiresOn")};
        await replaceCard(tx,id,next,closing,today());
        params.set("notice","已更换新卡，旧卡的过往收支仍可查看");
      } else if (op === "destroy") {
        await destroyCard(tx,id,closing,today());
        params.set("notice","已标为已销毁，过往收支仍可查看");
        // Whatever is still charged to it needs another account.
        if (await tx.binding.count({where:{cardId:id,endDate:null}}) || await tx.recurringItem.count({where:{cardId:id,status:"有效"}})) params.set("edit",id);
      } else throw new InvalidRecord("请选择处理方式");
    });
  } catch (e) { return explain(e); }
  revalidatePath("/", "layout");
  redirect("/records?" + params);
}

/** Notes down what an account really holds, or takes such a note back. */
export async function saveBalance(_previous: string, data: FormData): Promise<string> {
  await requireUser();
  const id = field(data,"id"), op = field(data,"op"), bank = field(data,"bank");
  try {
    if (op === "delete") await db.balanceCheck.deleteMany({where:{id:field(data,"check"),cardId:id}});
    else await db.$transaction(tx => saveCheck(tx,data,today()));
  } catch (e) { return explain(e); }
  revalidatePath("/", "layout");
  redirect("/records?" + new URLSearchParams({tab:"cards",...(bank && {bank}),balance:id,currency:field(data,"currency"),notice:op === "delete" ? "已删除这次核对" : "已保存余额"}));
}
