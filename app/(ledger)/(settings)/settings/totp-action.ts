"use server";

import { redirect } from "next/navigation";
import { currentSessionId, requireUser } from "@/lib/auth";
import { beginTotpChange, cancelTotpChange, confirmTotpChange } from "@/lib/totp-change";

const finish = (result: string): never => redirect("/settings/totp?result=" + result);
async function session() {
  const userId = await requireUser(), sessionId = await currentSessionId();
  return sessionId ? { userId, sessionId } : redirect("/login");
}
export async function startTotp(form: FormData) {
  const { userId, sessionId } = await session();
  finish(await beginTotpChange(userId, sessionId, String(form.get("currentPassword") ?? ""), String(form.get("code") ?? "")));
}
export async function confirmTotp(form: FormData) {
  const { userId, sessionId } = await session();
  finish(await confirmTotpChange(userId, sessionId, String(form.get("code") ?? "")));
}
export async function cancelTotp() {
  await cancelTotpChange((await session()).sessionId);
  finish("cancelled");
}
