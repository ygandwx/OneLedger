/** What someone needs to pay into a bank account, besides its number. */
export type AccountDetails = { accountHolder: string; bankName: string; swift: string; bankAddress: string; fpsId: string };
export const noDetails: AccountDetails = { accountHolder: "", bankName: "", swift: "", bankAddress: "", fpsId: "" };
export const pickDetails = ({ accountHolder, bankName, swift, bankAddress, fpsId }: AccountDetails): AccountDetails => ({ accountHolder, bankName, swift, bankAddress, fpsId });

export function readAccountDetails(field: (name: string) => string): AccountDetails {
  const limited = (name: keyof AccountDetails, label: string, most: number) => { const value = field(name).trim(); if (value.length > most) throw new Error(`${label}最多 ${most} 个字符`); return value; };
  const swift = field("swift").replace(/\s+/g, "").toUpperCase();
  if (swift && !/^[A-Z0-9]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(swift)) throw new Error("SWIFT/BIC 须为 8 或 11 位字母和数字，例如 ABCDHKHH");
  return { accountHolder: limited("accountHolder", "户名", 200), bankName: limited("bankName", "银行名称", 200), swift, bankAddress: limited("bankAddress", "银行地址", 500).replace(/\r\n?/g, "\n"), fpsId: limited("fpsId", "FPS ID", 100) };
}
/** A new account at a bank starts from what was filled in for an earlier one there. The first in the list counts. */
export function bankDefaults(accounts: (AccountDetails & { bankId: string | null })[]) {
  const found: Record<string, Pick<AccountDetails, "bankName" | "swift" | "bankAddress">> = {};
  for (const { bankId, bankName, swift, bankAddress } of accounts) if (bankId && (bankName || swift || bankAddress)) found[bankId] ??= { bankName, swift, bankAddress };
  return found;
}

/**
 * FPS is Hong Kong's own transfer system. Companies tell where they are registered, people do not.
 * For them the place of the bank decides or, while that is not filled in, Hong Kong dollars or a Hong Kong SWIFT code.
 */
export function usesFps(subject: { type: string; jurisdiction: string } | undefined, { region, swift, currencies }: { region: string; swift: string; currencies: string[] }) {
  if (subject?.type !== "个人") return subject?.jurisdiction === "中国香港";
  return region ? region === "中国香港" : currencies.includes("HKD") || /^\s*[A-Z0-9]{4}HK/i.test(swift);
}
