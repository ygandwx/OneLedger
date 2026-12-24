import { accountCurrencies } from "@/lib/account-currencies";
import { CURRENCIES } from "@/lib/money";

/** Lists the currencies the chosen account or subject uses ahead of the others. */
export function CurrencyOptions({ account, label = "该账户的币种" }: { account?: { currency: string; extraCurrencies: string }; label?: string }) {
  if (!account) return CURRENCIES.map(c => <option key={c}>{c}</option>);
  const held = accountCurrencies(account);
  return <><optgroup label={label}>{held.map(c => <option key={c}>{c}</option>)}</optgroup>
    <optgroup label="其他币种">{CURRENCIES.filter(c => !held.includes(c)).map(c => <option key={c}>{c}</option>)}</optgroup></>;
}
