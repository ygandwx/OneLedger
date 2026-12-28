"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";

const groups: { title: string; links: [string, string][] }[] = [
  { title: "通知", links: [["/settings/notify", "通知设置"], ["/settings", "站内通知"], ["/settings/telegram", "Telegram"], ["/settings/mail", "邮件"], ["/settings/template", "通知模板"]] },
  { title: "汇率", links: [["/rates", "汇率走势"], ["/settings/rates", "自动更新"]] },
  { title: "安全与备份", links: [["/settings/password", "修改密码"], ["/settings/totp", "二次验证"], ["/settings/offsite", "异地备份"]] },
];
const sections = ["notify", "telegram", "mail", "template", "rates", "offsite", "password", "totp"];

export function SettingsNav() {
  const pathname = usePathname(), router = useRouter();
  // Everything used to be one page, and older reminders still link to its parts.
  useEffect(() => {
    const part = window.location.hash.slice(1);
    if (pathname === "/settings" && sections.includes(part)) router.replace("/settings/" + part);
  }, [pathname, router]);
  return <nav aria-label="设置" className="nav subnav">{groups.map(group => <div className="nav-group" key={group.title}><span>{group.title}</span>
    {group.links.map(([url, label]) => <Link href={url} key={url} aria-current={pathname === url ? "page" : undefined}>{label}</Link>)}</div>)}</nav>;
}
