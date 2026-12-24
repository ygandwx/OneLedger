"use client";

import { useState } from "react";
import { CurrencyPicker, type CurrencyChoice } from "@/components/currency-picker";

export function EntityCurrencies({ initial }: { initial: CurrencyChoice }) {
  const [value, setValue] = useState(initial);
  return <CurrencyPicker value={value} onChange={setValue} hint="记账和新建周期事项时，这些币种会排在前面。"/>;
}
