export const recordTypes = {
  entities: "主体",
  websites: "网站",
  accounts: "账号",
  banks: "银行",
  cards: "支付账户",
  bindings: "扣款绑定",
} as const;

export type RecordType = keyof typeof recordTypes;
export { CURRENCIES as currencies } from "@/lib/money";
/** Money of a company in the hands of a person, kept as an account of its own. */
export const PETTY_TYPE = "备用金";
export const cardGroups = [
  { name: "银行卡", types: ["信用卡", "借记卡", "虚拟卡"], example: "例如 招行信用卡" },
  { name: "银行账户", types: ["银行账户"], example: "例如 公司基本户" },
  { name: "移动支付", types: ["微信", "支付宝", "PayPal"], example: "例如 我的微信" },
  { name: "虚拟货币", types: ["交易所账户", "链上钱包"], example: "例如 冷钱包" },
  { name: "备用金与借款", types: [PETTY_TYPE], example: "例如 备用金 · 张三" },
  { name: "其他", types: ["其他"], example: "例如 现金" },
];
/** These are kept under a bank; the other groups stand on their own. */
export const bankGroups = ["银行卡", "银行账户"];
export const underBank = (type: string) => cardGroups.some(group => bankGroups.includes(group.name) && group.types.includes(type));
export const cardTypes = cardGroups.flatMap(group => group.types);
/** What the form offers. 已更换 and 已销毁 are set when handling a card; 已过期 only remains on older records. */
export const cardStatuses = ["正常", "冻结", "挂失", "停用", "已注销"];
/** No further charges, so expiry and annual fee reminders stop. */
export const closedCardStatuses = ["停用", "已注销", "已更换", "已销毁"];
export function cardExpired(card: { status: string; expiresOn: string | null }, today: string) {
  return Boolean(card.expiresOn && card.expiresOn < today && !closedCardStatuses.includes(card.status));
}
export const accountStatuses = ["正常", "暂停", "停用"];

export function recordType(value: string): RecordType {
  return Object.hasOwn(recordTypes, value) ? value as RecordType : "entities";
}

export const creditFields = ["creditLimit", "statementDay", "paymentDay", "annualFee", "annualFeeDate"] as const;

type Terms = {
  creditLimit: bigint | null;
  statementDay: number | null;
  paymentDay: number | null;
  annualFee: bigint | null;
  annualFeeDate: string | null;
  termsCurrency: string | null;
  currency: string;
};

export function hasCreditTerms(card: Terms) {
  return creditFields.some(field => card[field] !== null);
}

// The old schema denominated both amounts in the payment tool's currency.
export function existingTermsCurrency(card: Terms) {
  if (card.creditLimit === null && card.annualFee === null) return null;
  return card.termsCurrency ?? card.currency;
}
