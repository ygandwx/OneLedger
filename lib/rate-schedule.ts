import { addDays, todayLocal } from "./calendar";
import { db } from "./db";
import { InvalidRecord } from "./invalid-record";
import { CRYPTO_CURRENCIES } from "./money";
import { syncQuotes } from "./rates";

export const RATE_STEPS = { 24: "每天一次", 12: "每 12 小时", 6: "每 6 小时", 1: "每小时" } as const;
const RETRY = 30 * 60000;

export async function readRateSettings() {
  const saved = await db.preference.findUnique({ where: { id: 1 } });
  return { on: saved?.ratesOn ?? true, time: saved?.ratesTime ?? "09:15", every: saved?.ratesEvery ?? 24, coins: saved?.ratesCoins ?? true,
    lastAt: saved?.lastAt ?? null, lastTriedAt: saved?.lastTriedAt ?? null, lastError: saved?.lastError ?? "" };
}
export type RateSettings = Awaited<ReturnType<typeof readRateSettings>>;

export async function saveRateSettings(form: FormData) {
  const time = String(form.get("time") ?? ""), every = Number(form.get("every"));
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new InvalidRecord("请填写更新时间");
  if (!Object.hasOwn(RATE_STEPS, every)) throw new InvalidRecord("请选择更新频率");
  const data = { ratesOn: form.get("on") === "on", ratesTime: time, ratesEvery: every, ratesCoins: form.get("coins") === "on" };
  await db.preference.upsert({ where: { id: 1 }, create: { id: 1, ...data }, update: data });
}

/** In words, such as 每天 09:15 or 每 6 小时（从 09:15 起）. */
export const rateSchedule = ({ on, time, every }: Pick<RateSettings, "on" | "time" | "every">) =>
  !on ? "已关闭" : every === 24 ? "每天 " + time : `${RATE_STEPS[every as keyof typeof RATE_STEPS]}（从 ${time} 起）`;

/** The latest planned time that is not in the future. */
export function lastSlot(now: Date, time: string, every: number) {
  const [hour, minute] = time.split(":").map(Number), slot = new Date(now), step = every * 3600000;
  slot.setHours(hour, minute, 0, 0);
  return new Date(slot.getTime() + Math.floor((now.getTime() - slot.getTime()) / step) * step);
}

/** Runs every few minutes. A time that was missed while the server was off is made up for, and a failed one is tried again after half an hour. */
export async function updateRatesIfDue(now = new Date(), today = todayLocal()) {
  const { on, time, every, coins, lastAt, lastTriedAt } = await readRateSettings();
  if (!on) return false;
  const slot = lastSlot(now, time, every);
  if (lastAt && lastAt >= slot) return false;
  if (lastTriedAt && lastTriedAt >= slot && now.getTime() - lastTriedAt.getTime() < RETRY) return false;
  await db.preference.upsert({ where: { id: 1 }, create: { id: 1, lastTriedAt: now }, update: { lastTriedAt: now } });
  // The last week again, so that a day missed while the server was off, or published late, leaves no gap. Coins go back a year until there is a price that old: one fetched by hand covers only its own week.
  const known = !coins || await db.exchangeRate.count({ where: { base: { in: [...CRYPTO_CURRENCIES] }, source: "自动", date: { lte: addDays(today, -350) } } });
  const { failed } = await syncQuotes(today, addDays(today, -7), coins, known ? undefined : addDays(today, -365));
  await db.preference.update({ where: { id: 1 }, data: failed.length ? { lastError: failed.join("、") + "报价暂时无法获取" } : { lastAt: now, lastError: "" } });
  return true;
}
