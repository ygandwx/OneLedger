import { TOTP } from "otpauth";
import { toString } from "qrcode";

/** A later key gets a name of its own, because some authenticators replace an entry of the same name, and the old one is needed until the new one works. */
export function enrollmentUri(secret: string, label = "ledger") {
  return new TOTP({ issuer: "OneLedger", label, secret, algorithm: "SHA1", digits: 6, period: 30 }).toString();
}

// Rendered on the server and inlined, so the secret never reaches a third party.
export async function enrollmentQr(secret: string, label?: string) {
  const svg = await toString(enrollmentUri(secret, label), { type: "svg", margin: 4, errorCorrectionLevel: "M" });
  return "data:image/svg+xml;base64," + Buffer.from(svg).toString("base64");
}
