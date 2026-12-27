import { cycleName } from "./business-terms";

export const SIGN_HERE = "{签字栏}";
/** What a template can refer to. The names are the same in every language. */
export const CONTRACT_FIELDS = ["合同编号", "签订日期", "我方名称", "我方编号", "我方地址", "我方联系", "对方名称", "对方编号", "对方地址", "对方联系", "资源清单", "开始日期", "到期日期", "付款周期", "每期金额", "押金", "首期合计", "收款账户", "保留天数"] as const;
const BLANK = "________";
const englishCycles: Record<number, string> = { 1: "monthly", 3: "quarterly", 6: "every six months", 12: "annually" };
export const cycleText = (months: number, language: string) => language === "en" ? englishCycles[months] ?? `every ${months} months` : cycleName(months);

/** Fills a template in one pass, so braces inside a name stay as they are. What is not known is left as a line to write on. */
export function fillContract(body: string, values: Partial<Record<string, string>>) {
  return body.replace(/\{([^{}\n]+)\}/g, (whole, name: string) => (CONTRACT_FIELDS as readonly string[]).includes(name) ? values[name]?.trim() || BLANK : whole);
}
export function templateProblem(name: string, body: string) {
  if (!name) return "请填写模板名称";
  if (!body.trim()) return "请填写合同正文";
  const unknown = [...body.matchAll(/\{([^{}\n]+)\}/g)].find(m => m[0] !== SIGN_HERE && !(CONTRACT_FIELDS as readonly string[]).includes(m[1]));
  return unknown ? `不能使用 ${unknown[0]}，请从可用项目里选择` : "";
}

export type Paragraph = { kind: "title" | "heading" | "item" | "text" | "sign"; text: string };
/** The few marks a contract uses: # title, ## heading, - item, and the place to sign. */
export function contractParagraphs(body: string): Paragraph[] {
  return body.split(/\r?\n/).map(line => line.trim()).filter(Boolean).map((line): Paragraph => {
    const plain = (text: string) => text.replace(/\*\*(.+?)\*\*/g, "$1");
    if (line === SIGN_HERE) return { kind: "sign", text: "" };
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) return { kind: heading[1].length === 1 ? "title" : "heading", text: plain(heading[2]) };
    return line.startsWith("- ") ? { kind: "item", text: plain(line.slice(2)) } : { kind: "text", text: plain(line) };
  });
}

export const builtInTemplates = [{ id: "builtin-zh", name: "服务器和 IP 租用合同（中文）", language: "zh", body: `# 服务器及网络资源租用合同

合同编号：{合同编号}

签订日期：{签订日期}

## 一、合同双方

甲方（出租方）：{我方名称}

注册编号：{我方编号}

地址：{我方地址}

联系方式：{我方联系}

乙方（承租方）：{对方名称}

证件或注册编号：{对方编号}

地址：{对方地址}

联系方式：{对方联系}

## 二、租用资源

{资源清单}

## 三、租期

自 {开始日期} 起至 {到期日期} 止。乙方在到期前付清下一期费用的，租期按付款周期顺延。

## 四、费用与付款

- 费用为每期 {每期金额}，付款周期为{付款周期}，先付后用。
- 乙方应在每期开始前付款。逾期 {保留天数} 天仍未付清的，甲方可以停止服务并收回资源。
- 费用不包含乙方所在地可能产生的税费和银行手续费，双方另有约定的除外。

## 五、使用要求

- 乙方应遵守资源所在地和使用地的法律，不得用于发送垃圾邮件、网络攻击、传播恶意软件、侵犯知识产权或其他违法用途。
- 收到投诉时，甲方会通知乙方。乙方应在 24 小时内答复并处理；情况严重的，甲方可以先暂停相关资源。
- 未经甲方书面同意，乙方不得将资源转租给他人。

## 六、数据与维护

- 乙方自行负责数据备份。退租或服务终止后，甲方可以清除设备上的数据，不再保留。
- 甲方进行计划内维护时，应提前通知乙方。

## 七、提前终止

- 任何一方可提前 30 天书面通知对方终止合同。乙方提前退租的，已付的当期费用不退还，双方另有约定的除外。
- 一方严重违约且在收到通知后 7 天内未改正的，另一方可以立即终止合同。

## 八、责任限制

除故意或重大过失外，任何一方在本合同下的赔偿总额不超过乙方最近 3 个月支付的费用。因不可抗力导致无法履行的，不承担责任。

## 九、保密

双方对因履行本合同知悉的对方商业和技术信息保密，法律要求披露的除外。

## 十、适用法律与争议解决

本合同适用 ________ 法律。双方协商不成的争议，提交 ________ 解决。

## 十一、其他

本合同自双方签字或盖章之日起生效，一式两份，双方各执一份。对合同的修改须以书面形式作出。

${SIGN_HERE}
` }, { id: "builtin-en", name: "Server and IP Lease Agreement (English)", language: "en", body: `# Server and Network Resource Lease Agreement

Agreement No.: {合同编号}

Date: {签订日期}

## 1. Parties

Provider: {我方名称}

Registration No.: {我方编号}

Address: {我方地址}

Contact: {我方联系}

Customer: {对方名称}

Registration or ID No.: {对方编号}

Address: {对方地址}

Contact: {对方联系}

## 2. Leased Resources

{资源清单}

## 3. Term

The term runs from {开始日期} to {到期日期}. It extends by one billing cycle each time the Customer pays the next fee before the term ends.

## 4. Fees and Payment

- The fee is {每期金额} per cycle, billed {付款周期} in advance.
- Payment is due before each cycle begins. If a fee remains unpaid for {保留天数} days after it is due, the Provider may suspend the service and take back the resources.
- Fees exclude taxes and bank charges that may apply where the Customer is located, unless agreed otherwise.

## 5. Acceptable Use

- The Customer shall comply with the laws of the places where the resources are located and used, and shall not use them for spam, network attacks, malware, infringement of intellectual property or any other unlawful purpose.
- The Provider will forward complaints to the Customer, who shall respond and act within 24 hours. In serious cases the Provider may suspend the affected resources first.
- The Customer shall not sublet the resources without the Provider's written consent.

## 6. Data and Maintenance

- The Customer is responsible for its own backups. After the lease ends the Provider may erase all data on the equipment.
- The Provider shall give notice before planned maintenance.

## 7. Termination

- Either party may terminate this Agreement with 30 days' written notice. Fees already paid for the current cycle are not refunded if the Customer ends the lease early, unless agreed otherwise.
- If a party commits a material breach and does not remedy it within 7 days of notice, the other party may terminate immediately.

## 8. Limitation of Liability

Except for wilful misconduct or gross negligence, each party's total liability under this Agreement is limited to the fees paid by the Customer in the preceding three months. Neither party is liable for failure caused by events beyond its reasonable control.

## 9. Confidentiality

Each party shall keep confidential the business and technical information it learns from the other under this Agreement, except where disclosure is required by law.

## 10. Governing Law and Disputes

This Agreement is governed by the laws of ________. Disputes that cannot be settled amicably shall be submitted to ________.

## 11. General

This Agreement takes effect when signed by both parties. Changes must be made in writing.

${SIGN_HERE}
` }];
