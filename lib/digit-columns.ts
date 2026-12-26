import { fromMinor, isCrypto } from "./money";

const UNITS = ["元", "十", "百", "千", "万", "十", "百", "千", "亿", "十", "百", "千", "万", "十", "百", "千"];

export type DigitAmount = { amount: bigint; currency: string };

function parts({ amount, currency }: DigitAmount) {
  const [whole, fraction = ""] = fromMinor(amount < 0n ? -amount : amount, currency).split(".");
  return { whole, fraction };
}

/** Coins carry more decimals than the ruled columns have, so they are written out instead. */
export const fitsColumns = (currency: string) => !isCrypto(currency);

/** How many whole-number columns a page needs so that every amount, and a minus sign before it, fits. */
export function wholeColumns(amounts: DigitAmount[], least = 8) {
  return Math.max(least, ...amounts.filter(a => fitsColumns(a.currency)).map(a => parts(a).whole.length + (a.amount < 0n ? 1 : 0)));
}

/** The heading over the columns, from the highest place down to 分. */
export function columnUnits(whole: number) {
  return [...Array.from({ length: whole }, (_, i) => UNITS[whole - 1 - i] ?? ""), "角", "分"];
}

/** One character per column, empty before the first digit. Currencies without decimals leave 角 and 分 empty. */
export function digitCells(value: DigitAmount, whole: number) {
  const { whole: digits, fraction } = parts(value);
  return [...((value.amount < 0n ? "−" : "") + digits).padStart(whole), ...fraction.padEnd(2)].map(c => c.trim());
}
