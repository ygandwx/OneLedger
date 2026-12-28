import Link from "next/link";
import type { ReactNode } from "react";

export function PageHead({ title, description, children }: { title: string; description?: ReactNode; children?: ReactNode }) {
  return <header className="page-head"><div><h1>{title}</h1>{description && <p>{description}</p>}</div>
    {children && <div className="actions">{children}</div>}</header>;
}

export function Tabs({ label, links }: { label: string; links: { href: string; text: string; active: boolean }[] }) {
  return <nav aria-label={label} className="tabs">{links.map(l =>
    <Link key={l.href} href={l.href} aria-current={l.active ? "page" : undefined}>{l.text}</Link>)}</nav>;
}

const tones: Record<string, string> = {
  正常: "good", 成功: "good", 失败: "bad", 租用中: "good", 空闲: "", 待续费: "bad", 即将到期: "warn", 当前: "good", 有效: "good", 已入账: "good", 已处理: "good", 待处理: "warn", 待入账: "warn", 付款处理中: "warn", 催收中: "bad", 已付: "good", 未付: "warn", 已逾期: "bad", 待签字: "warn", 已签: "good", 未签: "warn", 预留: "warn", 新增: "good", 删除: "bad", 已退款: "", 待确认: "warn", 待报销: "warn", 已报销: "good", 已退回: "", 冻结: "bad", 挂失: "bad", 已过期: "bad", 暂停: "warn",
  进行中: "good", 已收款: "good", 已付款: "good", 部分收款: "warn", 部分退款: "warn", 部分退还: "warn", 部分付款: "warn", 未收款: "bad", 未登记: "warn", 已完成: "good", 今天到期: "warn", "已完成，未登记收支": "warn",
};
export function Badge({ children }: { children: string }) {
  return <span className={["badge", tones[children]].filter(Boolean).join(" ")}>{children}</span>;
}

/** A name in a table column, broken only between words, or after the @ of an e-mail address. */
export function Words({ children }: { children: string }) {
  return <span className="words">{children.split("@").map((part, i, all) => <span key={i}>{part}{i < all.length - 1 && <>@<wbr/></>}</span>)}</span>;
}
