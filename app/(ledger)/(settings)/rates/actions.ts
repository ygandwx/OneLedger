"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { isLedgerDate } from "@/lib/expense-date";
import { isCurrency, normalizeRate } from "@/lib/money";
import { syncQuotes } from "@/lib/rates";
import { RANGES, isRange, saveBaseCurrency } from "@/lib/rate-series";
import { addDays, todayLocal } from "@/lib/calendar";

export async function saveRate(_: string, form: FormData) {
  await requireUser();
  const date = String(form.get("date") ?? "");
  const base = String(form.get("base") ?? "");
  const quote = String(form.get("quote") ?? "");
  if (!isLedgerDate(date) || !isCurrency(base) || !isCurrency(quote) || base === quote) return "请检查日期，选择两种不同的币种";
  let rate: string;
  try { rate = normalizeRate(String(form.get("rate") ?? "").trim()); }
  catch { return "请输入大于零的有效汇率"; }
  await db.exchangeRate.upsert({
    where: { date_base_quote: { date, base, quote } },
    create: { date, base, quote, rate, source: "手动" }, update: { rate, source: "手动" },
  });
  revalidatePath("/rates");
  revalidatePath("/reports");
  return "已保存手动汇率";
}

export async function fetchRates(_: string, form: FormData) {
  await requireUser();
  const date = String(form.get("date") ?? "");
  if (date && !isLedgerDate(date)) return "请检查报价日期";
  const until = date || todayLocal(), { count, failed } = await syncQuotes(until, addDays(until, -7));
  if (!count) return "暂时无法获取该日期的汇率，请重试或手动录入。";
  revalidatePath("/rates");
  revalidatePath("/reports");
  return `已获取 ${count} 条报价，同日手动汇率优先。${failed.length ? failed.join("、") + "报价暂时无法获取，请稍后重试。" : ""}`;
}

export async function changeBaseCurrency(value: string): Promise<string> {
  await requireUser();
  try { await saveBaseCurrency(String(value)); }
  catch (error) { return error instanceof Error ? error.message : "保存失败，请重试"; }
  revalidatePath("/rates");
  return "";
}

/** Fetches every day of the period on screen. Manual quotes are kept. */
export async function fillHistory(range: string): Promise<string> {
  await requireUser();
  const days = isRange(range) && RANGES[range].days;
  if (!days) return "请选择要补齐的时间范围";
  const { failed } = await syncQuotes(todayLocal(), addDays(todayLocal(), -days));
  revalidatePath("/rates");
  revalidatePath("/reports");
  return failed.length ? `暂时无法获取${failed.join("、")}的历史汇率，请稍后重试。` : "";
}
