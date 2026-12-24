import { CURRENCIES } from "@/lib/money";

export type CurrencyChoice = { currency: string; extras: string[] };

/**
 * Ticks every currency a subject or account uses. One of them stays the default, which prefills new records.
 * The form sends the default as "currency" and the ticked ones as "extraCurrencies".
 */
export function CurrencyPicker({ value, onChange, hint }: { value: CurrencyChoice; onChange: (value: CurrencyChoice) => void; hint: string }) {
  const chosen = CURRENCIES.filter(c => c === value.currency || value.extras.includes(c));
  function pick(currency: string, next: string[]) {
    onChange({ currency, extras: next.filter(c => c !== currency) });
  }
  function toggle(currency: string, checked: boolean) {
    const next = CURRENCIES.filter(c => c === currency ? checked : chosen.includes(c));
    if (next.length) pick(next.find(c => c === value.currency) ?? next[0], next);
  }
  return <fieldset className="wide"><legend className="required">币种（可多选）</legend>
    <div className="actions currency-choices">{CURRENCIES.map(c => {
      const checked = chosen.includes(c);
      return <label key={c}><input type="checkbox" name="extraCurrencies" value={c} checked={checked} onChange={e => toggle(c, e.target.checked)}/>{c}</label>;
    })}</div>
    {chosen.length > 1 ? <label>记账时默认使用<select name="currency" value={value.currency} onChange={e => pick(e.target.value, chosen)}>
      {chosen.map(c => <option key={c}>{c}</option>)}</select></label> : <input type="hidden" name="currency" value={value.currency}/>}
    <small>{hint}</small>
  </fieldset>;
}
