import { siteGroups } from "@/lib/site-categories";

/** The choices of a website field, under their categories once there are any. */
export function SiteOptions({ sites, first }: { sites: { id: string; name: string; category: string }[]; first?: string }) {
  const option = (s: typeof sites[number]) => <option key={s.id} value={s.id}>{s.name}</option>;
  return sites.some(s => s.category) ? siteGroups(sites, first).map(g => <optgroup key={g.name} label={g.name}>{g.sites.map(option)}</optgroup>) : sites.map(option);
}
