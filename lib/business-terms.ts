import { addDays, dateInMonth } from "./calendar";

export const RESOURCE_TYPES = ["服务器", "IP 地址", "机柜", "带宽", "其他"] as const;
/** What a resource that is not for letting is kept for. An empty purpose means it can be let. */
export const PURPOSES = ["自用", "预留"] as const;
export const CONTRACT_STATES = ["已签", "未签"] as const;
/** The separate VLAN numbers a field names, since a trunk port carries several. */
export const vlansOf = (text: string) => text.split(/[\s,，、/;；]+/).filter(Boolean);
export const CYCLES = [[1, "月付"], [3, "季付"], [6, "半年付"], [12, "年付"]] as const;
export const cycleName = (months: number) => CYCLES.find(([n]) => n === months)?.[1] ?? `每 ${months} 个月`;
export const WARN_DAYS = 7;

/** What to call a lease today. Only 租用中 and 已退租 are stored; the rest follows from the date. */
export function leaseState(lease: { status: string; expiresOn: string }, today: string) {
  if (lease.status !== "租用中") return lease.status;
  return lease.expiresOn < today ? "待续费" : lease.expiresOn <= addDays(today, WARN_DAYS) ? "即将到期" : "租用中";
}

/** The last day of the first whole number of cycles, counted from the start, that ends after `after`. Counting from the start keeps a lease begun on the 31st from drifting. */
export function periodEnd(startsOn: string, cycleMonths: number, after?: string) {
  const [year, month, day] = startsOn.split("-").map(Number);
  for (let months = cycleMonths; ; months += cycleMonths) {
    const end = addDays(dateInMonth(year, month + months, day), -1);
    if (!after || end > after) return end;
  }
}

/** What to call a contract today. A generated one waits for signatures until its signing date is filled in. */
export function contractStatus(contract: { status: string; expiresOn: string | null; body: string; signedOn: string | null }, today: string) {
  if (contract.status !== "有效") return contract.status;
  return contract.body && !contract.signedOn ? "待签字" : contract.expiresOn && contract.expiresOn < today ? "已过期" : contract.expiresOn && contract.expiresOn <= addDays(today, CONTRACT_WARN_DAYS) ? "即将到期" : contract.status;
}
export const CONTRACT_WARN_DAYS = 30;

export const CUSTOMER_SORTS = { name: "按名称", let: "有租用的在前", idle: "没有租用的在前", due: "最近到期的在前", contracts: "合同多的在前", newest: "最近添加的在前" } as const;
export type CustomerSort = keyof typeof CUSTOMER_SORTS;
/** Orders customers that already come by name, so equal ones stay in that order. */
export function sortCustomers<T extends { createdAt: Date; leases: { status: string; expiresOn: string }[]; contracts: unknown[] }>(customers: T[], by: CustomerSort): T[] {
  const running = (c: T) => c.leases.filter(l => l.status === "租用中"), due = (c: T) => running(c).map(l => l.expiresOn).sort()[0] ?? "9999";
  const order: Record<CustomerSort, (a: T, b: T) => number> = { name: () => 0, let: (a, b) => running(b).length - running(a).length, idle: (a, b) => running(a).length - running(b).length, due: (a, b) => due(a).localeCompare(due(b)),
    contracts: (a, b) => b.contracts.length - a.contracts.length, newest: (a, b) => b.createdAt.getTime() - a.createdAt.getTime() };
  return [...customers].sort(order[by]);
}
