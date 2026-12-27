import { cookies } from "next/headers";
import { DEFAULT_SIZE, listKey, pageWindow, readSizes, SIZE_COOKIE } from "./page-size";

/** The part of a list to read from the database, by the size this browser chose for the page. */
export async function listWindow(pathname: string, total: number, page: string, fallback = DEFAULT_SIZE) {
  const size = readSizes((await cookies()).get(SIZE_COOKIE)?.value)[listKey(pathname)] ?? fallback, at = pageWindow(total, size, Number(page));
  return { ...at, skip: at.start, take: size || undefined, fallback };
}
