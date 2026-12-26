"use client";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useState } from "react";

const groups: { title: string; links: [string, string][] }[] = [
  { title: "记账", links: [["/", "总览"], ["/expenses", "收支明细"], ["/transfers", "转账记录"], ["/reports", "收支报表"]] },
  { title: "资料", links: [["/records?tab=cards", "银行与账户"], ["/records?tab=accounts", "网站与账号"], ["/records?tab=entities", "个人与公司"]] },
  { title: "管理", links: [["/recurring", "周期事项"], ["/files", "文件与发票"], ["/rates", "汇率"], ["/settings", "设置与通知"]] },
];

function activeLink(pathname: string, tab: string | null) {
  if (pathname.startsWith("/companies")) return "/records?tab=entities";
  if (pathname === "/records") return "/records?tab=" + (tab === "cards" || tab === "banks" ? "cards" : tab === "accounts" || tab === "websites" || tab === "bindings" ? "accounts" : "entities");
  return groups.flatMap(g => g.links).find(([url]) => pathname === url || pathname.startsWith(url + "/"))?.[0];
}
export function LedgerNav() {
  const active = activeLink(usePathname(), useSearchParams().get("tab"));
  // Only phones show the button; wider screens always show the list.
  const [open, setOpen] = useState(false);
  return <><button type="button" className="nav-toggle" aria-expanded={open} aria-controls="ledger-nav" onClick={() => setOpen(!open)}>{open ? "收起" : "菜单"}</button>
  <nav id="ledger-nav" aria-label="账本导航" className="nav">{groups.map(group => <div className="nav-group" key={group.title}>
    <span>{group.title}</span>
    {group.links.map(([url, label]) => <Link href={url} key={url} onClick={() => setOpen(false)} aria-current={active === url ? "page" : undefined}>{label}</Link>)}
  </div>)}</nav></>;
}
