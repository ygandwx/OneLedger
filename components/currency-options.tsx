import { accountCurrencies } from "@/lib/account-currencies";
import { CURRENCIES } from "@/lib/money";

/** Lists the currencies the chosen account holds ahead of the others. */
export function CurrencyOptions({ account }: { account?: { currency: string; extraCurrencies: string } }) {
  if (!account) return CURRENCIES.map(c => <option key={c}>{c}</option>);
  const held = accountCurrencies(account);
  return <><optgroup label="该账户的币种">{held.map(c => <option key={c}>{c}</option>)}</optgroup>
    <optgroup label="其他币种">{CURRENCIES.filter(c => !held.includes(c)).map(c => <option key={c}>{c}</option>)}</optgroup></>;
}
