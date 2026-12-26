import { formatMoney } from "@/lib/money";
import { columnUnits, digitCells, fitsColumns, type DigitAmount } from "@/lib/digit-columns";

/** Marks where 万 and 亿 begin, and where the decimals do. */
function ruling(index: number, whole: number) {
  if (index === whole) return "decimal";
  return index > 0 && index < whole && (whole - index) % 4 === 0 ? "group" : undefined;
}

export function DigitUnits({ whole }: { whole: number }) {
  return <span className="digits units" aria-hidden="true">{columnUnits(whole).map((unit, i) => <i key={i} className={ruling(i, whole)}>{unit}</i>)}</span>;
}

/** An amount written one digit to a column, as on a printed ledger page. */
export function Digits({ amount, currency, whole }: DigitAmount & { whole: number }) {
  const text = formatMoney(amount, currency);
  if (!fitsColumns(currency)) return <strong className={amount < 0n ? "red-ink" : undefined}>{text}</strong>;
  return <><span className="sr-only">{text}</span>
    <span className={"digits" + (amount < 0n ? " red-ink" : "")} aria-hidden="true">{digitCells({ amount, currency }, whole).map((digit, i) => <i key={i} className={ruling(i, whole)}>{digit}</i>)}</span></>;
}
