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
