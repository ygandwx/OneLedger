/** What someone needs to pay into a bank account, besides its number. */
export type AccountDetails = { accountHolder: string; bankName: string; swift: string; routingNumber: string; bankAddress: string; fpsId: string };
export const noDetails: AccountDetails = { accountHolder: "", bankName: "", swift: "", routingNumber: "", bankAddress: "", fpsId: "" };
export const pickDetails = ({ accountHolder, bankName, swift, routingNumber, bankAddress, fpsId }: AccountDetails): AccountDetails => ({ accountHolder, bankName, swift, routingNumber, bankAddress, fpsId });

/** The nine digits of an American bank, the last of which checks the others. */
const validRouting = (value: string) => /^\d{9}$/.test(value) && [...value].reduce((sum, digit, i) => sum + Number(digit) * [3, 7, 1][i % 3], 0) % 10 === 0;

export function readAccountDetails(field: (name: string) => string): AccountDetails {
  const limited = (name: keyof AccountDetails, label: string, most: number) => { const value = field(name).trim(); if (value.length > most) throw new Error(`${label}最多 ${most} 个字符`); return value; };
  const swift = field("swift").replace(/\s+/g, "").toUpperCase();
  if (swift && !/^[A-Z0-9]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(swift)) throw new Error("SWIFT/BIC 须为 8 或 11 位字母和数字，例如 ABCDHKHH");
  const routingNumber = field("routingNumber").replace(/[\s-]+/g, "");
  if (routingNumber && !validRouting(routingNumber)) throw new Error("路由号码须为 9 位数字，请核对是否有误");
  return { accountHolder: limited("accountHolder", "户名", 200), bankName: limited("bankName", "银行名称", 200), swift, routingNumber, bankAddress: limited("bankAddress", "银行地址", 500).replace(/\r\n?/g, "\n"), fpsId: limited("fpsId", "FPS ID", 100) };
}
/** A new account at a bank starts from what was filled in for an earlier one there. The first in the list counts. */
export function bankDefaults(accounts: (AccountDetails & { bankId: string | null })[]) {
  const found: Record<string, Pick<AccountDetails, "bankName" | "swift" | "routingNumber" | "bankAddress">> = {};
  for (const { bankId, bankName, swift, routingNumber, bankAddress } of accounts) if (bankId && (bankName || swift || routingNumber || bankAddress)) found[bankId] ??= { bankName, swift, routingNumber, bankAddress };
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
/** Only accounts at American banks have a routing number. */
export const usesRouting = ({ region, swift }: { region: string; swift: string }) => region ? region === "美国" : /^\s*[A-Z0-9]{4}US/i.test(swift);
