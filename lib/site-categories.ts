export const AGENTS = "注册代理机构";
/** Offered when a website is filed. Any other can be typed. */
export const SITE_CATEGORIES = ["生活消费", "通讯运营商", "AI网站", "服务器与机房", "IP资源机构", AGENTS, "域名注册商", "支付平台", "广告平台", "软件服务"];
export const UNFILED = "未分类";

/** Websites by category, those without one last. */
export function siteGroups<T extends { category: string }>(sites: T[], first = "") {
  const names = [...new Set(sites.map(s => s.category))].sort((a, b) => (first ? Number(b === first) - Number(a === first) : 0) || Number(!a) - Number(!b) || a.localeCompare(b, "zh"));
  return names.map(name => ({ name: name || UNFILED, category: name, sites: sites.filter(s => s.category === name) }));
}
