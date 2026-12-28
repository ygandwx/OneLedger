"use client";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";

/** Only shown once there is a company in mainland China. */
const FUNDS = "/petty-cash";
const groups: { title: string; links: [string, string][] }[] = [
  { title: "记账", links: [["/", "总览"], ["/expenses", "收支明细"], ["/transfers", "转账记录"], ["/imports", "流水导入"], ["/intercompany", "公司间往来"], [FUNDS, "备用金与借款"], ["/reports", "收支报表"]] },
  { title: "资料", links: [["/records?tab=cards", "银行与账户"], ["/records?tab=websites", "网站与账号"], ["/domains", "域名与证书"], ["/records?tab=entities", "个人与公司"]] },
  { title: "商业", links: [["/customers", "用户管理"], ["/resources", "资源管理"], ["/leases", "租用服务"], ["/bills", "客户账单"], ["/whmcs", "WHMCS 账单"], ["/contracts", "合同管理"], ["/tables", "表格导入"]] },
  { title: "管理", links: [["/recurring", "周期事项"], ["/compliance", "合规日历"], ["/files", "文件与发票"], ["/audit", "操作日志"], ["/settings", "设置与通知"]] },
];

function activeLink(pathname: string, tab: string | null) {
  if (pathname.startsWith("/companies")) return "/records?tab=entities";
  if (pathname === "/rates") return "/settings";
  if (pathname === "/records") return "/records?tab=" + (tab === "cards" || tab === "banks" ? "cards" : tab === "accounts" || tab === "websites" || tab === "bindings" ? "websites" : "entities");
  return groups.flatMap(g => g.links).find(([url]) => pathname === url || pathname.startsWith(url + "/"))?.[0];
}
export function LedgerNav({ funds }: { funds: boolean }) {
  const active = activeLink(usePathname(), useSearchParams().get("tab"));
  return <nav aria-label="账本导航" className="nav">{groups.map(group => <div className="nav-group" key={group.title}>
    <span>{group.title}</span>
    {group.links.filter(([url]) => funds || url !== FUNDS).map(([url, label]) => <Link href={url} key={url} aria-current={active === url ? "page" : undefined}>{label}</Link>)}
  </div>)}</nav>;
}
