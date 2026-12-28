import cron from "node-cron";
import { runDaily } from "./reminders";
import { backupDatabase } from "./backup";
import { syncRates } from "./rates";
import { addDays, todayLocal } from "./calendar";

/** The last week again, so that a day missed while the server was off, or published late, leaves no gap. */
const updateRates = () => syncRates(todayLocal(), addDays(todayLocal(), -7));

const state = globalThis as typeof globalThis & { ledgerJobsStarted?: boolean };
export function startJobs() {
  if (state.ledgerJobsStarted) return;
  const timezone = process.env.TZ || "Asia/Shanghai";
  const jobs: [string, string, () => Promise<unknown>][] = [
    ["检查到期", process.env.REMINDER_CRON || "0 9 * * *", () => runDaily()],
    ["备份账本", process.env.BACKUP_CRON || "30 3 * * *", backupDatabase],
    ["更新汇率", process.env.FX_CRON || "15 9 * * *", updateRates],
  ];
  for (const [name, expression] of jobs) {
    if (!cron.validate(expression)) throw new Error(name + "的 cron 表达式无效");
  }
  new Intl.DateTimeFormat("zh-CN", { timeZone: timezone });
  for (const [name, expression, job] of jobs) {
    cron.schedule(expression, async () => {
      try { await job(); }
      catch (error) { console.error(name + "失败", error instanceof Error ? error.message : "未知错误"); }
    }, { name, timezone, noOverlap: true });
  }
  state.ledgerJobsStarted = true;
}
