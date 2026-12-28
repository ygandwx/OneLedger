/** How many rows a list shows at once. 0 stands for all of them. */
export const PAGE_SIZES = [10, 20, 50, 100, 500, 0] as const;
export const DEFAULT_SIZE = 10;
export const SIZE_COOKIE = "rows";
/** The name a page's choice is kept under, so each page remembers its own. */
export const listKey = (pathname: string) => pathname.split("/").filter(Boolean).join(".") || "home";

/** Written as "leases.50~expenses.0". Anything else in the cookie is ignored. */
export function readSizes(text = ""): Record<string, number> {
  return Object.fromEntries(text.split("~").flatMap(part => {
    const [, key, size] = /^([a-z.]{1,40})\.(\d{1,3})$/.exec(part) ?? [];
    return key && PAGE_SIZES.some(s => s === Number(size)) ? [[key, Number(size)]] : [];
  }));
}
export const writeSizes = (sizes: Record<string, number>) => Object.entries(sizes).map(([key, size]) => `${key}.${size}`).join("~");

/** Which rows page number `page`, counted from 1, holds. A page past the end becomes the last one. */
export function pageWindow(total: number, size: number, page: number) {
  const pages = size ? Math.max(1, Math.ceil(total / size)) : 1, at = Math.min(pages, Math.max(1, Math.trunc(page) || 1)), start = (at - 1) * size;
  return { page: at, pages, start, end: size ? Math.min(total, start + size) : total };
}
