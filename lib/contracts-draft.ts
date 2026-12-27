import type { Prisma } from "@prisma/client";
import { accountCurrencies } from "./account-currencies";
import { payToText } from "./bills";
import { readField } from "./business";
import { InvalidRecord } from "./invalid-record";
import { validDate } from "./calendar";
import { builtInTemplates, cycleText, fillContract, templateProblem } from "./contract-text";
import { formatMoney } from "./money";
import { readBlock } from "./network";

type Tx = Prisma.TransactionClient;

export async function saveTemplate(tx: Tx, id: string, form: FormData) {
  const name = readField(form, "name", 100), language = readField(form, "language"), body = readField(form, "body", 60000).replace(/\r\n/g, "\n");
  if (language !== "zh" && language !== "en") throw new InvalidRecord("请选择语言");
  const problem = templateProblem(name, body);
  if (problem) throw new InvalidRecord(problem);
  return id ? tx.contractTemplate.update({ where: { id }, data: { name, language, body } }) : tx.contractTemplate.create({ data: { name, language, body } });
}

/** Makes an unsigned contract from a template and a lease. Both the record and its text can still be changed. `concerns` is what to look at in how to pay. */
export async function draftContract(tx: Tx, form: FormData) {
  const templateId = readField(form, "templateId"), template = builtInTemplates.find(t => t.id === templateId) ?? await tx.contractTemplate.findUnique({ where: { id: templateId } });
  if (!template) throw new InvalidRecord("请选择合同模板");
  const lease = await tx.lease.findUnique({ where: { id: readField(form, "leaseId") }, include: { entity: { include: { profile: true } }, customer: true, uses: { where: { releasedOn: null }, include: { resource: true } } } });
  if (!lease || lease.status !== "租用中") throw new InvalidRecord("请选择租用中的服务");
  const { entity, customer, uses } = lease, en = template.language === "en", number = readField(form, "number", 100);
  const ours = { ourName: entity.profile?.fullName || entity.name, ourNumber: entity.profile?.registrationNumber ?? "", ourAddress: entity.profile?.registeredAddress ?? "", ourContact: readField(form, "ourContact") };
  const other = { otherName: customer.company || customer.name, otherNumber: readField(form, "otherNumber", 100), otherAddress: readField(form, "otherAddress", 500), otherContact: [customer.company && customer.name, customer.email || customer.phone || customer.telegram || customer.wechat].filter(Boolean).join(en ? ", " : "，") };
  const accountId = readField(form, "accountId"), account = accountId ? await tx.card.findFirst({ where: { id: accountId, entityId: entity.id, archived: false }, include: { bank: true } }) : null;
  if (accountId && !account) throw new InvalidRecord("收款账户须属于这份租用的主体，请重新选择");
  const concerns: string[] = [];
  if (account && template.body.includes("{收款账户}")) {
    if (!(account.type === "链上钱包" ? account.address : account.accountNumber)) concerns.push(`收款账户「${account.name}」没有填写完整${account.type === "链上钱包" ? "地址" : "账号"}，合同里留了横线，请补全`);
    if (!accountCurrencies(account).includes(lease.currency)) concerns.push(`收款账户「${account.name}」没有选择 ${lease.currency}，与租金币种不一致，请核对`);
  }
  const holds = (address: string) => { const block = readBlock(address), count = block?.version === 4 ? Number(block.last - block.first) + 1 : 0; return count > 1 && (en ? `${count.toLocaleString("en")} IPv4 addresses` : `${count.toLocaleString("en")} 个 IPv4 地址`); };
  const types: Record<string, string> = { 服务器: "Server", "IP 地址": "IP addresses", 机柜: "Rack", 带宽: "Bandwidth", 其他: "Other" };
  const items = uses.map(({ resource: r }) => "- " + [en ? types[r.type] ?? r.type : r.type, r.name, r.address !== r.name && r.type === "IP 地址" && r.address, r.type === "IP 地址" && holds(r.address), r.spec, r.location].filter(Boolean).join(en ? ", " : "，")).join("\n");
  const body = fillContract(template.body, { 合同编号: number, 签订日期: "", 我方名称: ours.ourName, 我方编号: ours.ourNumber, 我方地址: ours.ourAddress, 我方联系: ours.ourContact,
    对方名称: other.otherName, 对方编号: other.otherNumber, 对方地址: other.otherAddress, 对方联系: other.otherContact, 资源清单: items, 开始日期: lease.startsOn, 到期日期: lease.expiresOn,
    付款周期: cycleText(lease.cycleMonths, template.language), 每期金额: lease.amount === null ? "" : formatMoney(lease.amount, lease.currency) + " " + lease.currency, 押金: lease.deposit === null ? "" : formatMoney(lease.deposit, lease.currency) + " " + lease.currency, 收款账户: account ? payToText(account, ours.ourName, template.language) : "",
    首期合计: lease.amount === null ? "" : formatMoney(lease.amount + (lease.deposit ?? 0n), lease.currency) + " " + lease.currency, 保留天数: lease.graceDays === null ? "" : String(lease.graceDays) });
  const contract = await tx.contract.create({ data: { title: readField(form, "title") || (en ? "Lease Agreement" : "租用合同") + " · " + other.otherName.slice(0, 150), number, entityId: entity.id, customerId: customer.id, ...ours, ...other, body, language: template.language,
    startsOn: lease.startsOn, expiresOn: lease.expiresOn, amount: lease.amount, currency: lease.amount === null ? null : lease.currency, resources: { connect: uses.map(u => ({ id: u.resourceId })) } } });
  return { ...contract, concerns };
}

export async function saveContractBody(tx: Tx, id: string, form: FormData) {
  const body = readField(form, "body", 60000).replace(/\r\n/g, "\n");
  if (!body) throw new InvalidRecord("请填写合同正文");
  if (!(await tx.contract.updateMany({ where: { id, signedOn: null, body: { not: "" } }, data: { body } })).count) throw new InvalidRecord("合同已签订，正文不能再修改");
}
export async function signContract(tx: Tx, id: string, on: string, today: string) {
  if (!validDate(on) || on > today) throw new InvalidRecord("签订日期无效，且不能晚于今天");
  await tx.contract.update({ where: { id }, data: { signedOn: on } });
}
