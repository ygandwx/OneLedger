import { verify } from "@node-rs/argon2";
import { Secret } from "otpauth";
import { reserveAttempt, verifyStep } from "./auth";
import { db } from "./db";

const LIFETIME = 30 * 60000;
const live = (sessionId: string) => ({ id: sessionId, expiresAt: { gt: new Date() } });

/** The new key of this session that waits for its first code. */
export async function pendingTotp(sessionId: string) {
  const session = await db.session.findFirst({ where: { ...live(sessionId), pendingUntil: { gt: new Date() } } });
  return session?.pendingTotp ?? null;
}
/** Makes a new key once the password and a code of the current one are right. The current one goes on working. */
export async function beginTotpChange(userId: number, sessionId: string, password: string, code: string) {
  if (!await reserveAttempt()) return "limit";
  const user = await db.user.findUnique({ where: { id: userId } });
  if (!user || !password || password.length > 200 || !await verify(user.passwordHash, password)) return "invalid";
  const step = verifyStep(user.totpSecret, code);
  if (step === null) return "invalid";
  if (step <= user.lastTotpStep) return "used";
  return db.$transaction(async tx => {
    const claimed = await tx.user.updateMany({ where: { id: userId, passwordHash: user.passwordHash, totpSecret: user.totpSecret, lastTotpStep: { lt: step }, sessions: { some: live(sessionId) } }, data: { lastTotpStep: step } });
    if (!claimed.count) return "stale";
    await tx.session.update({ where: { id: sessionId }, data: { pendingTotp: new Secret({ size: 20 }).base32, pendingUntil: new Date(Date.now() + LIFETIME) } });
    await tx.loginLimit.deleteMany({ where: { id: "login" } });
    return "scan";
  });
}
/** Puts the new key in force after a code from it. Every other session ends, as with a new password. */
export async function confirmTotpChange(userId: number, sessionId: string, code: string) {
  const secret = await pendingTotp(sessionId);
  if (!secret) return "expired";
  const step = verifyStep(secret, code);
  if (step === null) return "code";
  return db.$transaction(async tx => {
    const taken = await tx.session.updateMany({ where: { ...live(sessionId), userId, pendingTotp: secret }, data: { pendingTotp: null, pendingUntil: null } });
    if (!taken.count) return "expired";
    await tx.user.update({ where: { id: userId }, data: { totpSecret: secret, lastTotpStep: step } });
    await tx.session.deleteMany({ where: { userId, id: { not: sessionId } } });
    return "changed";
  });
}
export const cancelTotpChange = (sessionId: string) => db.session.updateMany({ where: { id: sessionId }, data: { pendingTotp: null, pendingUntil: null } });
