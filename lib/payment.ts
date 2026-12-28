import type { Prisma } from "@prisma/client";
import { PETTY_TYPE } from "./records";

/** Tools that hold their own balance and can also charge a linked card. */
export const WALLET_TYPES = ["微信", "支付宝", "PayPal"];
export const isWallet = (type?: string | null) => Boolean(type && WALLET_TYPES.includes(type));

/** Exchange accounts and self-custody wallets hold coins and cannot be bound to a payment app. */
export const isCoinAccount = (type?: string | null) => type === "交易所账户" || type === "链上钱包";
export const canFundWallet = (type?: string | null) => Boolean(type) && !isWallet(type) && !isCoinAccount(type) && type !== PETTY_TYPE;

export const FUNDING_FILTERS = { balance: "钱包余额", card: "钱包绑定卡", unspecified: "钱包（未区分）" } as const;

type Tool = { id: string; type: string; name: string; last4?: string | null; bank?: { name: string } | null };

/** Within its bank an account may just be called 港币户, so everywhere else the bank comes first. */
export function accountName({ name, bank }: Pick<Tool, "name" | "bank">) {
  return bank && !name.includes(bank.name) ? bank.name + " · " + name : name;
}

/**
 * cardId is always the tool the money left. walletId is the wallet it went through:
 * equal to cardId for a balance payment, empty for a direct payment or an older undistinguished wallet record.
 */
export function paymentError(card: Tool | null, wallet: Tool | null, keepsUnspecified: boolean) {
  if (wallet) {
    if (!isWallet(wallet.type)) return "支付渠道须为微信、支付宝或 PayPal";
    if (!card) return "请选择钱包的资金来源：余额或绑定的卡";
    if (card.id !== wallet.id && !canFundWallet(card.type)) return "钱包的资金来源须为该钱包余额或一张银行卡";
  } else if (card && isWallet(card.type) && !keepsUnspecified) return "请选择钱包的资金来源：余额或绑定的卡";
  return null;
}

const toolName = (tool: Tool) => accountName(tool) + (tool.last4 ? " · " + tool.last4 : "");
export function describePayment(card: Tool | null, wallet: Tool | null) {
  if (!card) return { tool: "—", source: "" };
  if (wallet) return { tool: toolName(wallet), source: wallet.id === card.id ? "余额" : "绑定卡 " + toolName(card) };
  return { tool: toolName(card), source: isWallet(card.type) ? "未区分余额或绑定卡" : "" };
}

/** A wallet filter also finds older records that only name the wallet itself. */
export function walletFilter(id: string): Prisma.ExpenseWhereInput {
  return { OR: [{ walletId: id }, { cardId: id }] };
}

export function fundingFilter(kind: string): Prisma.ExpenseWhereInput {
  switch (kind) {
    case "balance": return { walletId: { not: null }, card: { type: { in: WALLET_TYPES } } };
    case "card": return { walletId: { not: null }, card: { type: { notIn: WALLET_TYPES } } };
    case "unspecified": return { walletId: null, card: { type: { in: WALLET_TYPES } } };
    default: return {};
  }
}
