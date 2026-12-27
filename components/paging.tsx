"use client";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { createContext, type ReactNode, useContext, useRef, useState, useTransition } from "react";
import { DEFAULT_SIZE, listKey, PAGE_SIZES, pageWindow, SIZE_COOKIE, writeSizes } from "@/lib/page-size";

const Sizes = createContext<{ sizes: Record<string, number>; choose: (key: string, size: number) => void }>({ sizes: {}, choose: () => {} });
/** Holds the chosen sizes for every list, starting from the cookie so the first page is drawn at the right length. */
export function SizesProvider({ initial, children }: { initial: Record<string, number>; children: ReactNode }) {
  const [sizes, setSizes] = useState(initial);
  const choose = (key: string, size: number) => {
    const next = { ...sizes, [key]: size };
    setSizes(next);
    document.cookie = `${SIZE_COOKIE}=${writeSizes(next)}; path=/; max-age=31536000; samesite=lax`;
  };
  return <Sizes value={{ sizes, choose }}>{children}</Sizes>;
}
/** Short lists inside a side panel do without the count and size, which would only take up room. */
const Compact = createContext(false);
export function CompactLists({ children }: { children: ReactNode }) { return <Compact value={true}>{children}</Compact>; }

function Foot({ total, start, end, page, pages, size, unit = "项", busy, onSize, previous, next }: { total: number; start: number; end: number; page: number; pages: number; size: number; unit?: string; busy?: boolean; onSize: (size: number) => void; previous?: ReactNode; next?: ReactNode }) {
  return <div className="pager" aria-busy={busy || undefined}><span>本页 {end - start} {unit}，共 {total} {unit}</span>
    <label>每页显示<select value={size} onChange={e => onSize(Number(e.target.value))}>{PAGE_SIZES.map(s => <option key={s} value={s}>{s || "全部"}</option>)}</select></label>
    {pages > 1 && <div className="actions">{previous}<span>{page} / {pages}</span>{next}</div>}</div>;
}

/** Addresses change when a panel over the list opens or closes; only other changes, such as a filter, start again from page one. */
const PANELS = ["open", "edit", "new", "preview", "manage", "together", "handle", "remove", "files", "notice", "error", "resource", "draft", "lease", "copy", "kind", "into", "site"];

/** Splits a list that is already in the browser. `foot` goes under it, and `top` on the element to return to when the page changes. */
export function usePaged(total: number, { fallback = DEFAULT_SIZE, compact, unit }: { fallback?: number; compact?: boolean; unit?: string } = {}) {
  const key = listKey(usePathname()), query = useSearchParams(), { sizes, choose } = useContext(Sizes), inPanel = useContext(Compact), top = useRef<HTMLDivElement>(null);
  const filters = [...query].filter(([name]) => !PANELS.includes(name)).join("&"), size = sizes[key] ?? fallback;
  const [at, setAt] = useState({ filters, page: 1 }), { page, pages, start, end } = pageWindow(total, size, at.filters === filters ? at.page : 1);
  const go = (to: number) => { setAt({ filters, page: to }); if (top.current && top.current.getBoundingClientRect().top < 0) top.current.scrollIntoView(); };
  const foot = total > ((compact ?? inPanel) ? PAGE_SIZES[0] : 0) && <Foot {...{ total, start, end, page, pages, size, unit }} onSize={next => { choose(key, next); go(1); }}
    previous={<button type="button" className="secondary" disabled={page === 1} onClick={() => go(page - 1)}>上一页</button>} next={<button type="button" className="secondary" disabled={page === pages} onClick={() => go(page + 1)}>下一页</button>}/>;
  return { start, end, foot, top };
}

/** Under a list the server has already cut to one page. The page number is part of the address. */
export function PageFoot({ total, fallback = DEFAULT_SIZE, unit, scroll = true }: { total: number; fallback?: number; unit?: string; scroll?: boolean }) {
  const pathname = usePathname(), query = useSearchParams(), router = useRouter(), { sizes, choose } = useContext(Sizes), [busy, start] = useTransition();
  const key = listKey(pathname), size = sizes[key] ?? fallback, at = pageWindow(total, size, Number(query.get("page")));
  const to = (page: number) => { const next = new URLSearchParams(query); for (const name of ["notice", "files", "edit", "new"]) next.delete(name); if (page > 1) next.set("page", String(page)); else next.delete("page"); return pathname + (next.size ? "?" + next : ""); };
  const link = (text: string, page: number) => page < 1 || page > at.pages ? <button type="button" className="secondary" disabled>{text}</button> : <Link className="btn secondary" href={to(page)} scroll={scroll}>{text}</Link>;
  if (!total) return null;
  return <Foot {...at} total={total} size={size} unit={unit} busy={busy} onSize={next => { choose(key, next); start(() => { router.replace(to(1), { scroll: false }); router.refresh(); }); }} previous={link("上一页", at.page - 1)} next={link("下一页", at.page + 1)}/>;
}

/** A list of panels rather than table rows. `children` come after them on every page, above the count. */
export function PagedItems({ items, unit, compact, children }: { items: ReactNode[]; unit?: string; compact?: boolean; children?: ReactNode }) {
  const { start, end, foot, top } = usePaged(items.length, { unit, compact });
  return <><div ref={top}/>{items.slice(start, end)}{children}{foot && <div className="panel flush foot-only">{foot}</div>}</>;
}
