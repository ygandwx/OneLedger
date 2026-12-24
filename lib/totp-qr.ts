import { TOTP } from "otpauth";
import { toString } from "qrcode";

export function enrollmentUri(secret: string) {
  return new TOTP({ issuer: "OneLedger", label: "ledger", secret, algorithm: "SHA1", digits: 6, period: 30 }).toString();
}

// Rendered on the server and inlined, so the secret never reaches a third party.
export async function enrollmentQr(secret: string) {
  const svg = await toString(enrollmentUri(secret), { type: "svg", margin: 4, errorCorrectionLevel: "M" });
  return "data:image/svg+xml;base64," + Buffer.from(svg).toString("base64");
}
