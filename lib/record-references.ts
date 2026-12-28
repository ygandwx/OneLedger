import type { Binding, Prisma } from "@prisma/client";
import { isBareProfile } from "./jurisdictions";
import type { RecordType } from "./records";

type Counts = Record<string, number>;
type BindingPeriod = Pick<Binding, "accountId" | "cardId" | "startDate" | "endDate">;

// Expenses have a calendar date, so those on a handover day could precede the change. Income does not use the bound card.
export function bindingHistory(period: BindingPeriod): Prisma.ExpenseWhereInput {
  return { kind:"支出", accountId:period.accountId,
    // The null check keeps this usable under NOT for direct payments.
    OR:[{cardId:period.cardId},{walletId:{not:null,equals:period.cardId}}],
    date:{gte:period.startDate, ...(period.endDate ? {lte:period.endDate} : {})} };
}

export async function wouldLoseBindingHistory(db: Prisma.TransactionClient, current: BindingPeriod, next: BindingPeriod) {
  if (current.accountId === next.accountId && current.cardId === next.cardId &&
      current.startDate === next.startDate && current.endDate === next.endDate) return false;
  const lost = await db.expense.findFirst({
    where: { AND: [bindingHistory(current), { NOT: bindingHistory(next) }] }, select: { id:true },
  });
  return Boolean(lost);
}

// Historical links (including archived records and removed expenses) are retained.
export async function recordReferences(db: Prisma.TransactionClient, tab: RecordType, id: string): Promise<Counts> {
  const where = { id };
  switch (tab) {
    case "entities": {
      const { name, profile, _count } = await db.entity.findUniqueOrThrow({
        where, select: { name: true, profile: true, _count: true },
      });
      return { 公司档案: Number(Boolean(profile && !isBareProfile(profile, name))), 支付账户: _count.cards, 账号: _count.accounts,
        收付款记录: _count.paidExpenses, 归属记录: _count.ownedExpenses, 周期事项: _count.recurringItems, 文件: _count.files,
        资源: _count.resources, 租用服务: _count.leases, 合同: _count.contracts, 域名: _count.domains, 账单: _count.bills, 往来记录: _count.loansGiven + _count.loansTaken, "WHMCS 站点": _count.whmcsSites };
    }
    case "websites": {
      const { _count } = await db.website.findUniqueOrThrow({ where, select: { _count: true } });
      return { 账号: _count.accounts, 收支: _count.expenses, 周期事项: _count.recurringItems, "WHMCS 站点": _count.whmcsSites, 注册代理的公司: _count.agentFor };
    }
    case "accounts": {
      const { _count } = await db.account.findUniqueOrThrow({ where, select: { _count: true } });
      return { 扣款绑定: _count.bindings, 收支: _count.expenses, 周期事项: _count.recurringItems };
    }
    case "banks": {
      const { _count } = await db.bank.findUniqueOrThrow({ where, select: { _count: true } });
      return { 银行卡和账户: _count.cards };
    }
    case "cards": {
      const { _count, replacementId } = await db.card.findUniqueOrThrow({ where, select: { _count: true, replacementId: true } });
      const notices = await db.notification.count({
        where: { itemId: id, itemType: { in: ["信用卡还款","年费","卡片到期"] } },
      });
      const expenses = await db.expense.count({ where: { OR: [{ cardId: id }, { walletId: id }] } });
      return { 扣款绑定: _count.bindings, 收支: expenses, 转账: _count.transfersOut + _count.transfersIn, 周期事项: _count.recurringItems, 导入的流水: _count.imports, "WHMCS 支付方式": _count.whmcsGateways,
        余额核对: _count.balanceChecks, 状态记录: _count.logs, 关联的借记卡: _count.debitCards, 替换关系: _count.replacedCards + Number(Boolean(replacementId)), 提醒: notices };
    }
    case "bindings": {
      const binding = await db.binding.findUniqueOrThrow({ where });
      const count = await db.expense.count({ where: bindingHistory(binding) });
      return { 绑定期间的支出: count };
    }
  }
}

export function describeReferences(counts: Counts) {
  return Object.entries(counts).filter(([,value]) => value > 0)
    .map(([label, value]) => label + " " + value + " 条").join("、");
}
